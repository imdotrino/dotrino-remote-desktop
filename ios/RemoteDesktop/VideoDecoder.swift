import CoreGraphics
import CoreMedia
import CoreVideo
import Foundation
import VideoToolbox

/// Decodes the H.264 of ONE hole with VideoToolbox (the port of `src/video.js`, which uses
/// WebCodecs). The stream is baseline Annex B: on each key frame the format description comes out
/// of its SPS/PPS, and each frame goes to the decoder in AVCC (H264.swift). Each decoded picture
/// comes out as a CGImage on the main thread.
final class VideoDecoder {
    struct DecodeError: Error, CustomStringConvertible { let description: String; let code: String }

    private var session: VTDecompressionSession?
    private var format: CMVideoFormatDescription?
    private var sps = Data(), pps = Data()
    /// Until the next key frame nothing can be decoded.
    private var waitingKey = true
    private let onImage: (CGImage) -> Void
    private let onError: (DecodeError) -> Void

    init(onImage: @escaping (CGImage) -> Void, onError: @escaping (DecodeError) -> Void) {
        self.onImage = onImage; self.onError = onError
    }

    deinit { close() }

    func close() {
        if let session { VTDecompressionSessionInvalidate(session) }
        session = nil; format = nil; waitingKey = true
    }

    func decode(_ data: Data, key: Bool) {
        let f = H264.split(data)
        if key, let s = f.sps, let p = f.pps {
            if s != sps || p != pps || session == nil {
                close()
                sps = s; pps = p
                do { try makeSession() } catch let e as DecodeError { onError(e); return } catch { return }
            }
            waitingKey = false
        }
        guard !waitingKey, let session, let format, !f.avcc.isEmpty else { return }
        do {
            let sample = try sampleBuffer(f.avcc, format)
            let st = VTDecompressionSessionDecodeFrame(session, sampleBuffer: sample, flags: [._EnableAsynchronousDecompression], infoFlagsOut: nil) { [weak self] status, _, image, _, _ in
                guard let self else { return }
                if status != noErr || image == nil {
                    // A broken picture: wait for the next whole one instead of painting garbage.
                    DispatchQueue.main.async { self.waitingKey = true }
                    return
                }
                var cg: CGImage?
                VTCreateCGImageFromCVPixelBuffer(image!, options: nil, imageOut: &cg)
                if let cg { DispatchQueue.main.async { self.onImage(cg) } }
            }
            if st != noErr {
                waitingKey = true
                // The session died (the app went to the background): it is rebuilt on the next key frame.
                if st == kVTInvalidSessionErr { close() }
            }
        } catch let e as DecodeError {
            waitingKey = true
            onError(e)
        } catch {}
    }

    private func makeSession() throws {
        var fmt: CMFormatDescription?
        let st = sps.withUnsafeBytes { s in
            pps.withUnsafeBytes { p in
                let ptrs: [UnsafePointer<UInt8>] = [s.bindMemory(to: UInt8.self).baseAddress!, p.bindMemory(to: UInt8.self).baseAddress!]
                let sizes = [sps.count, pps.count]
                return CMVideoFormatDescriptionCreateFromH264ParameterSets(allocator: kCFAllocatorDefault, parameterSetCount: 2,
                                                                           parameterSetPointers: ptrs, parameterSetSizes: sizes,
                                                                           nalUnitHeaderLength: 4, formatDescriptionOut: &fmt)
            }
        }
        guard st == noErr, let fmt else { throw DecodeError(description: "video: bad parameter sets (\(st))", code: "bad-video") }
        let attrs: [CFString: Any] = [kCVPixelBufferPixelFormatTypeKey: kCVPixelFormatType_32BGRA]
        var s: VTDecompressionSession?
        let made = VTDecompressionSessionCreate(allocator: kCFAllocatorDefault, formatDescription: fmt, decoderSpecification: nil,
                                                imageBufferAttributes: attrs as CFDictionary, outputCallback: nil, decompressionSessionOut: &s)
        guard made == noErr, let s else { throw DecodeError(description: "video: decoder could not start (\(made))", code: "bad-video") }
        format = fmt
        session = s
    }

    private func sampleBuffer(_ avcc: Data, _ format: CMVideoFormatDescription) throws -> CMSampleBuffer {
        var block: CMBlockBuffer?
        var st = CMBlockBufferCreateWithMemoryBlock(allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: avcc.count,
                                                    blockAllocator: kCFAllocatorDefault, customBlockSource: nil, offsetToData: 0,
                                                    dataLength: avcc.count, flags: 0, blockBufferOut: &block)
        guard st == kCMBlockBufferNoErr, let block else { throw DecodeError(description: "video: no memory (\(st))", code: "bad-video") }
        st = avcc.withUnsafeBytes { CMBlockBufferReplaceDataBytes(with: $0.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: avcc.count) }
        guard st == kCMBlockBufferNoErr else { throw DecodeError(description: "video: copy failed (\(st))", code: "bad-video") }
        var sample: CMSampleBuffer?
        var size = avcc.count
        let made = CMSampleBufferCreateReady(allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: format, sampleCount: 1,
                                             sampleTimingEntryCount: 0, sampleTimingArray: nil, sampleSizeEntryCount: 1,
                                             sampleSizeArray: &size, sampleBufferOut: &sample)
        guard made == noErr, let sample else { throw DecodeError(description: "video: bad sample (\(made))", code: "bad-video") }
        return sample
    }
}
