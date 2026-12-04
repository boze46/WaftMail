import AppKit
import ApplicationServices
import Vision

guard CommandLine.arguments.count == 3, let pid = Int32(CommandLine.arguments[1]),
      let app = NSRunningApplication(processIdentifier: pid) else {
    fatalError("Supply the installed Waft process and the screenshot directory.")
}
let output = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
let snapshot = output.appendingPathComponent("failure.png")
let sink = FileHandle.standardError

func fail(_ message: String) -> Never {
    sink.write(Data((message + "\n").utf8))
    exit(1)
}

struct VisibleText {
    let candidate: VNRecognizedText
    let box: CGRect
    var name: String { candidate.string }
    var point: CGPoint { CGPoint(x: box.midX, y: box.midY) }
}

func capture(_ name: String = "failure", desktop: Bool = false) -> [VisibleText] {
    let path = output.appendingPathComponent(name + ".png")
    var args = ["-x", "-o"]
    var frame = CGDisplayBounds(CGMainDisplayID())
    if !desktop {
        guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]],
            let window = windows.first(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == pid
                && ($0[kCGWindowLayer as String] as? Int) == 0 }),
            let id = window[kCGWindowNumber as String] as? Int,
            let box = window[kCGWindowBounds as String] as? [String: CGFloat],
            let x = box["X"], let y = box["Y"], let width = box["Width"], let height = box["Height"],
            width >= 600, height >= 400 else { return [] }
        frame = CGRect(x: x, y: y, width: width, height: height)
        args += ["-l", String(id)]
    }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    process.arguments = args + [path.path]
    guard (try? process.run()) != nil else { fail("Could not run screencapture.") }
    process.waitUntilExit()
    guard process.terminationStatus == 0 else { fail("Could not capture the installed Waft window.") }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["en-US", "zh-Hans"]
    do {
        try VNImageRequestHandler(url: path).perform([request])
    } catch {
        fail("Could not read the installed window capture: \(error)")
    }
    return (request.results ?? []).compactMap { item in
        guard let candidate = item.topCandidates(1).first else { return nil }
        let rect = item.boundingBox
        return VisibleText(candidate: candidate, box: CGRect(
            x: frame.minX + frame.width * rect.minX,
            y: frame.minY + frame.height * (1 - rect.maxY),
            width: frame.width * rect.width,
            height: frame.height * rect.height
        ))
    }
}

func mouse(_ type: CGEventType, _ point: CGPoint, _ button: CGMouseButton = .left, control: Bool = false) {
    guard let event = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button)
        else { fail("Could not create a pointer event.") }
    if control { event.flags.insert(.maskControl) }
    event.setIntegerValueField(.mouseEventClickState, value: 1)
    event.post(tap: .cghidEventTap)
    Thread.sleep(forTimeInterval: 0.07)
}

func click(_ point: CGPoint, right: Bool = false, control: Bool = false) {
    mouse(.mouseMoved, point)
    let button: CGMouseButton = right ? .right : .left
    mouse(right ? .rightMouseDown : .leftMouseDown, point, button, control: control)
    mouse(right ? .rightMouseUp : .leftMouseUp, point, button, control: control)
}

func escape() {
    CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: true)?.postToPid(pid)
    CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: false)?.postToPid(pid)
    Thread.sleep(forTimeInterval: 0.25)
}

func hasLabel(_ line: VisibleText, _ labels: Set<String>) -> Bool {
    let text = line.name.lowercased()
    return labels.contains { text == $0 || text.hasSuffix(" " + $0) }
}

func menuRow(_ line: VisibleText, above anchor: VisibleText, labels: Set<String>) -> Bool {
    let rise = anchor.point.y - line.point.y
    return hasLabel(line, labels) && rise > 0 && rise < 104
        && abs(line.box.minX - anchor.box.minX) < 24
}

func menu(_ lines: [VisibleText]) -> VisibleText? {
    guard let ai = lines.first(where: { hasLabel($0, ["ask ai", "问 ai"]) }),
          lines.contains(where: { menuRow($0, above: ai, labels: ["copy", "复制"]) }),
          lines.contains(where: { menuRow($0, above: ai, labels: ["translation", "translate", "翻译"]) }) else { return nil }
    return ai
}

func settled(_ description: String, desktop: Bool = false, find: ([VisibleText]) -> VisibleText?) -> VisibleText {
    for _ in 0..<15 {
        let lines = capture(desktop: desktop)
        if let found = find(lines) { return found }
        Thread.sleep(forTimeInterval: 0.4)
    }
    fail(description + ": " + capture(desktop: desktop).map(\.name).joined(separator: " | "))
}

_ = app.activate(options: [.activateAllWindows])
let otp = settled("Could not open the synthetic inbox") { lines in
    if let onboarding = lines.first(where: {
        ["get started", "skip tour", "开始使用", "跳过引导"].contains($0.name.lowercased())
    }) {
        click(onboarding.point)
        return nil
    }
    if lines.contains(where: { ["add email account", "添加邮箱账号"].contains($0.name.lowercased()) }) {
        escape()
        return nil
    }
    return lines.first(where: { $0.name.contains("849201") && $0.name.contains("Linear") })
}
click(otp.point)
let greeting = settled("Could not find the selectable greeting") { lines in
    lines.last { $0.name.lowercased().contains("alex") && $0.name.count < 19 && $0.point.x > otp.point.x }
}
let start = CGPoint(x: greeting.box.minX + 0.5, y: greeting.point.y)
let end = CGPoint(x: greeting.box.maxX + 0.5, y: greeting.point.y)
mouse(.mouseMoved, start)
mouse(.leftMouseDown, start)
mouse(.leftMouseDragged, greeting.point)
mouse(.leftMouseDragged, end)
mouse(.leftMouseUp, end)
Thread.sleep(forTimeInterval: 0.45)
let selected = capture("macos-text-highlight")
guard !selected.isEmpty, menu(selected) == nil else { fail("Dragging text opened the context menu before a click.") }

click(greeting.point, right: true)
let ai = settled("The secondary click did not open the Waft menu", find: menu)
_ = capture("macos-right-click")
let nativeEntries = ["look up", "search with", "reload", "查找", "重新加载"]
let nativeMenu = { (lines: [VisibleText]) in
    lines.contains { line in
        nativeEntries.contains(where: { line.name.lowercased().hasPrefix($0) })
    }
}
guard !nativeMenu(capture(desktop: true)) else { fail("A WebKit menu covered the Waft menu.") }
click(ai.point)
_ = settled("Ask AI did not open its compact card") {
    $0.first { hasLabel($0, ["configure ai", "配置 ai"]) }
}
_ = capture("macos-ask-ai")
escape()

// Repeat the drag so the check stays independent of selection focus after closing AI.
mouse(.mouseMoved, start)
mouse(.leftMouseDown, start)
mouse(.leftMouseDragged, end)
mouse(.leftMouseUp, end)
click(greeting.point, control: true)
let controlMenu = settled("Control-click did not open the Waft menu", find: menu)
let menuLines = capture("macos-control-click")
guard let copy = menuLines.first(where: { menuRow($0, above: controlMenu, labels: ["copy", "复制"]) }) else {
    fail("The Copy menu item is not visible.")
}
click(copy.point)
Thread.sleep(forTimeInterval: 0.35)
guard NSPasteboard.general.string(forType: .string)?.lowercased().contains("alex") == true else {
    fail("Copy did not put the selected greeting on the clipboard.")
}

let starred = settled("Could not find the ordinary sidebar entry") {
    $0.first { hasLabel($0, ["starred", "星标邮件"]) }
}
click(starred.point, right: true)
Thread.sleep(forTimeInterval: 0.4)
guard !nativeMenu(capture("macos-sidebar-right-click", desktop: true)) else {
    fail("The ordinary sidebar entry opened WebKit's fallback context menu.")
}
try? FileManager.default.removeItem(at: snapshot)
print("Installed macOS reader passed native drag, right-click, Control-click, Copy, Ask AI, and the sidebar check.")
