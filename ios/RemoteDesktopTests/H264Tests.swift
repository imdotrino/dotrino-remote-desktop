import XCTest
@testable import RemoteDesktop

/// Annex B → AVCC (H264.swift): what VideoToolbox gets has to be exactly the picture units with
/// their lengths, and the parameter sets apart.
final class H264Tests: XCTestCase {
    func testSplitsAKeyFrame() {
        // AUD (4-byte start code), SPS, PPS, IDR slice (3-byte start code).
        let bytes: [UInt8] = [0, 0, 0, 1, 0x09, 0xF0,
                              0, 0, 0, 1, 0x67, 0x42, 0xC0, 0x1E,
                              0, 0, 0, 1, 0x68, 0xCE, 0x3C, 0x80,
                              0, 0, 1, 0x65, 0x88, 0x84, 0x00, 0x33]
        let units = H264.nalUnits(Data(bytes))
        XCTAssertEqual(units.map(H264.type), [9, 7, 8, 5])
        let f = H264.split(Data(bytes))
        XCTAssertEqual(f.sps, Data([0x67, 0x42, 0xC0, 0x1E]))
        XCTAssertEqual(f.pps, Data([0x68, 0xCE, 0x3C, 0x80]))
        XCTAssertEqual(f.avcc, Data([0, 0, 0, 5, 0x65, 0x88, 0x84, 0x00, 0x33]))
    }

    func testDeltaFrameHasNoParameterSets() {
        let f = H264.split(Data([0, 0, 0, 1, 0x09, 0xF0, 0, 0, 0, 1, 0x41, 0x9A, 0x02]))
        XCTAssertNil(f.sps)
        XCTAssertNil(f.pps)
        XCTAssertEqual(f.avcc, Data([0, 0, 0, 3, 0x41, 0x9A, 0x02]))
    }
}
