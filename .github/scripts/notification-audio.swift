import AVFoundation
import Foundation
import ScreenCaptureKit

// Measure the desktop's mono system-output stream. No microphone is opened.
final class Samples: NSObject, SCStreamOutput {
    let output: FileHandle
    let pcm: FileHandle
    init(_ url: URL) throws {
        FileManager.default.createFile(atPath: url.path, contents: nil)
        output = try FileHandle(forWritingTo: url)
        let audio = url.deletingLastPathComponent().appendingPathComponent("desktop.pcm")
        FileManager.default.createFile(atPath: audio.path, contents: nil)
        pcm = try FileHandle(forWritingTo: audio)
    }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, CMSampleBufferIsValid(sample),
              let format = sample.formatDescription?.audioStreamBasicDescription,
              format.mFormatFlags & kAudioFormatFlagIsFloat != 0, format.mBitsPerChannel == 32,
              let block = CMSampleBufferGetDataBuffer(sample) else { return }
        let length = CMBlockBufferGetDataLength(block)
        var values = [Float](repeating: 0, count: length / MemoryLayout<Float>.size)
        guard !values.isEmpty else { return }
        let result = values.withUnsafeMutableBytes {
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: $0.baseAddress!)
        }
        guard result == noErr else { return }
        let rms = sqrt(values.reduce(0.0) { $0 + Double($1)*Double($1) } / Double(values.count))
        let samples = values.map { Int16(max(-1, min(1, $0)) * 32767) }
        samples.withUnsafeBytes { pcm.write(Data($0)) }
        output.write(Data("\(Date().timeIntervalSince1970),\(rms),\(values.count)\n".utf8))
    }
}

@main struct Recorder {
    static func main() async throws {
        let path = URL(fileURLWithPath: CommandLine.arguments[1])
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays.first else { throw CocoaError(.fileNoSuchFile) }
        let filter = SCContentFilter(display: display, excludingWindows: [])
        let config = SCStreamConfiguration()
        config.width = 2
        config.height = 2
        config.capturesAudio = true
        config.sampleRate = 48000
        config.channelCount = 1
        let samples = try Samples(path)
        let stream = SCStream(filter: filter, configuration: config, delegate: nil)
        try stream.addStreamOutput(samples, type: .audio, sampleHandlerQueue: DispatchQueue(label: "notification.audio"))
        try await stream.startCapture()
        try await Task.sleep(nanoseconds: 90_000_000_000)
        try await stream.stopCapture()
    }
}
