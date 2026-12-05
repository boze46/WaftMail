import CoreGraphics
import Foundation
import Vision

guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
      CommandLine.arguments.count == 2 else { exit(2) }

let screenshot = URL(fileURLWithPath: CommandLine.arguments[1])
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
try VNImageRequestHandler(url: screenshot).perform([request])
let text = (request.results ?? []).compactMap { result in
    result.topCandidates(1).first.map { ($0.string, result.boundingBox) }
}
let labels = text.map { $0.0 }.joined(separator: " ").lowercased()
guard labels.contains("waft"), labels.contains("notifications") else { exit(1) }

let screen = CGDisplayBounds(CGMainDisplayID())
let point: CGPoint
if let button = text.first(where: { $0.0.trimmingCharacters(in: .whitespacesAndNewlines) == "Allow" }) {
    point = CGPoint(x: screen.minX + button.1.midX * screen.width,
                    y: screen.minY + (1 - button.1.midY) * screen.height)
} else {
    guard let row = text.first(where: { $0.0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "allow notifications" }),
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
          let settings = windows.first(where: {
              ($0[kCGWindowOwnerName as String] as? String) == "System Settings" &&
              ($0[kCGWindowLayer as String] as? Int) == 0
          }),
          let bounds = settings[kCGWindowBounds as String] as? [String: CGFloat],
          let x = bounds["X"], let width = bounds["Width"] else { exit(1) }
    point = CGPoint(x: x + width - 48, y: screen.minY + (1 - row.1.midY) * screen.height)
}
for type in [CGEventType.leftMouseDown, .leftMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)?
        .post(tap: .cghidEventTap)
}
