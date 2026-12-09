import Foundation

/// The H.264 of a hole's video (`agent/video.js`: baseline, Annex B, with access unit delimiters)
/// turned into what VideoToolbox takes: the parameter sets (SPS/PPS) apart, and the picture NAL
/// units in AVCC (a 4-byte big-endian length before each one instead of a start code).
/// Pure bytes, no VideoToolbox: tested on its own (`H264Tests`).
enum H264 {
    static let sps: UInt8 = 7
    static let pps: UInt8 = 8
    static let aud: UInt8 = 9
    static let sei: UInt8 = 6

    /// The NAL units of an Annex B stream, without their start codes (3 or 4 bytes).
    static func nalUnits(_ data: Data) -> [Data] {
        let b = [UInt8](data)
        var units: [Data] = []
        var start: Int? = nil
        var i = 0
        while i + 2 < b.count {
            if b[i] == 0 && b[i + 1] == 0 && b[i + 2] == 1 {
                if let s = start { units.append(trimmed(b, s, i)) }
                i += 3
                start = i
                continue
            }
            i += 1
        }
        if let s = start, s < b.count { units.append(Data(b[s..<b.count])) }
        return units.filter { !$0.isEmpty }
    }

    /// A unit ends where the next start code begins; a 4-byte start code leaves a 0 behind.
    private static func trimmed(_ b: [UInt8], _ s: Int, _ e: Int) -> Data {
        var end = e
        while end > s && b[end - 1] == 0 { end -= 1 }
        return Data(b[s..<end])
    }

    static func type(_ nal: Data) -> UInt8 { nal.first.map { $0 & 0x1F } ?? 0 }

    /// What one frame holds: its parameter sets (when it is a key frame) and its picture units in AVCC.
    struct Frame {
        var sps: Data?
        var pps: Data?
        var avcc: Data
    }

    static func split(_ data: Data) -> Frame {
        var f = Frame(sps: nil, pps: nil, avcc: Data())
        for nal in nalUnits(data) {
            switch type(nal) {
            case sps: f.sps = nal
            case pps: f.pps = nal
            // Delimiters and SEI carry nothing to draw.
            case aud, sei: continue
            default:
                var len = UInt32(nal.count).bigEndian
                f.avcc.append(Data(bytes: &len, count: 4))
                f.avcc.append(nal)
            }
        }
        return f
    }
}
