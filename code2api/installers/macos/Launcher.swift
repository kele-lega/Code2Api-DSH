import AppKit

// Only read the upstream startup announcement from the private child pipe. Never log it.
func workbenchURL(_ line: String) -> URL? {
    let prefix = "dsh web: "
    guard line.hasPrefix(prefix) else { return nil }
    let value = String(line.dropFirst(prefix.count))
    guard value.range(of: #"^http://127\.0\.0\.1:[0-9]{1,5}/\?token=[A-Za-z0-9_-]+$"#,
                      options: .regularExpression) != nil,
          let url = URL(string: value), let port = url.port, (1...65535).contains(port) else { return nil }
    return url
}

final class Workbench: NSObject, NSApplicationDelegate {
    private let process = Process()
    private let input = Pipe()
    private let output = Pipe()
    private let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 462, height: 212),
                                  styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
    private let status = NSTextField(wrappingLabelWithString: "正在启动本机服务，稍后将在浏览器中打开工作台。")
    private let show = NSButton(title: "打开工作台", target: nil, action: #selector(openWorkbench))
    private var pending = Data()
    private var entry: URL?
    private var stopping = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let app = menu.addItem(withTitle: "Code2Api DSH", action: nil, keyEquivalent: "")
        let actions = NSMenu()
        actions.addItem(withTitle: "隐藏 Code2Api DSH", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        actions.addItem(withTitle: "退出 Code2Api DSH", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.setSubmenu(actions, for: app)
        NSApp.mainMenu = menu
        window.title = "Code2Api DSH"
        window.isReleasedWhenClosed = false
        window.center()
        let parent = window.contentView!
        let icon = NSImageView(image: NSApp.applicationIconImage)
        icon.frame = NSRect(x: 22, y: 106, width: 78, height: 78)
        parent.addSubview(icon)
        let header = NSTextField(labelWithString: "Code2Api DSH")
        header.font = .systemFont(ofSize: 21, weight: .semibold)
        header.frame = NSRect(x: 116, y: 146, width: 320, height: 31)
        parent.addSubview(header)
        status.frame = NSRect(x: 116, y: 68, width: 320, height: 72)
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize: 14)
        parent.addSubview(status)
        let quit = NSButton(title: "退出", target: NSApp, action: #selector(NSApplication.terminate(_:)))
        quit.frame = NSRect(x: 212, y: 20, width: 90, height: 36)
        parent.addSubview(quit)
        show.target = self
        show.frame = NSRect(x: 312, y: 20, width: 130, height: 36)
        show.isEnabled = false
        show.keyEquivalent = "\r"
        parent.addSubview(show)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        launch()
    }

    private func launch() {
        let payload = Bundle.main.resourceURL!.appendingPathComponent("runtime")
        process.executableURL = payload.appendingPathComponent("node/bin/node")
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        process.arguments = [payload.appendingPathComponent("app/desktop.mjs").path, "--managed"]
        process.standardInput = input
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let chunk = handle.availableData
            if chunk.isEmpty { handle.readabilityHandler = nil; return }
            DispatchQueue.main.async { self?.consume(chunk) }
        }
        process.terminationHandler = { [weak self] child in
            let code = child.terminationStatus
            // AppKit can run a nested modal loop while waiting for a delayed termination reply.
            RunLoop.main.perform(inModes: [.common, .modalPanel]) { self?.finished(code) }
        }
        do { try process.run() } catch { finished() }
    }

    private func consume(_ bytes: Data) {
        guard entry == nil, !stopping else { return }
        pending.append(bytes)
        while let newline = pending.firstIndex(of: 10) {
            let line = String(decoding: pending[..<newline], as: UTF8.self)
            pending.removeSubrange(...newline)
            if let url = workbenchURL(line) {
                entry = url
                show.isEnabled = true
                openWorkbench()
                return
            }
        }
        if pending.count > 8192 { pending.removeAll() }
    }

    @objc private func openWorkbench() {
        guard let entry, process.isRunning else { return }
        status.stringValue = NSWorkspace.shared.open(entry)
            ? "工作台已在默认浏览器中打开。可最小化此窗口，退出应用会停止本机服务。"
            : "无法打开浏览器。请先在系统设置中选择默认浏览器，然后重新打开工作台。"
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        openWorkbench()
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard process.isRunning else { return .terminateNow }
        if !stopping {
            stopping = true
            status.stringValue = "正在停止本机服务…"
            show.isEnabled = false
            try? input.fileHandleForWriting.close()
            let timer = Timer(timeInterval: 7, repeats: false) { [weak self] _ in
                guard let self, self.process.isRunning else { return }
                self.process.terminate()
            }
            RunLoop.main.add(timer, forMode: .common)
        }
        return .terminateLater
    }

    private func finished(_ code: Int32 = -1) {
        output.fileHandleForReading.readabilityHandler = nil
        entry = nil
        show.isEnabled = false
        if stopping { NSApp.reply(toApplicationShouldTerminate: true); return }
        switch code {
        case 72: status.stringValue = "应用文件不完整。请退出并重新安装 Code2Api DSH。"
        case 73: status.stringValue = "无法写入用户目录。请检查目录权限和可用磁盘空间，然后重启应用。"
        case 77: status.stringValue = "无法打开安全存储。请解锁登录钥匙串并检查本机配置文件，保留加密数据后重试。"
        case 78: status.stringValue = "本机端口无效或被占用。请退出其他工作台实例，检查端口后重试。"
        default: status.stringValue = "本机服务已停止。请检查登录钥匙串、磁盘空间和端口，然后重启应用。"
        }
        window.makeKeyAndOrderFront(nil)
    }
}

let app = NSApplication.shared
let workbench = Workbench()
app.setActivationPolicy(.regular)
app.delegate = workbench
app.run()
