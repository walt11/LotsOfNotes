// A separate, signed AppKit process keeps the status visible while Electron exits.
import AppKit

let args = CommandLine.arguments
guard args.count == 5, let oldPID = Int32(args[1]) else { exit(1) }
let marker = args[2]
let version = args[3]
let files = FileManager.default
guard files.fileExists(atPath: marker) else { exit(0) }
let bundle = URL(fileURLWithPath: args[4]).resolvingSymlinksInPath().path
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 356, height: 104),
                    styleMask: [.titled, .nonactivatingPanel, .fullSizeContentView],
                    backing: .buffered, defer: false)
panel.title = "Lots of Notes update"
panel.titleVisibility = .hidden
panel.titlebarAppearsTransparent = true
panel.isMovableByWindowBackground = true
panel.hidesOnDeactivate = false
panel.level = .floating
panel.collectionBehavior = [.moveToActiveSpace, .fullScreenAuxiliary]
let spinner = NSProgressIndicator()
spinner.style = .spinning
spinner.controlSize = .regular
spinner.sizeToFit()
spinner.startAnimation(nil)
let title = NSTextField(labelWithString: "Updating Lots of Notes to " + version)
title.font = .systemFont(ofSize: 14, weight: .semibold)
let status = NSTextField(wrappingLabelWithString: "The app will reopen automatically.")
status.textColor = .secondaryLabelColor
status.font = .systemFont(ofSize: 13)
let labels = NSStackView(views: [title, status])
labels.orientation = .vertical
labels.alignment = .leading
labels.spacing = 5
let row = NSStackView(views: [spinner, labels])
row.spacing = 16
row.translatesAutoresizingMaskIntoConstraints = false
let view = panel.contentView!
view.addSubview(row)
NSLayoutConstraint.activate([
    row.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 22),
    row.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -20),
    row.centerYAnchor.constraint(equalTo: view.centerYAnchor)
])
panel.center()
panel.orderFrontRegardless()
let start = ProcessInfo.processInfo.systemUptime
var reopening = false
let timer = Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { _ in
    let elapsed = ProcessInfo.processInfo.systemUptime - start
    if !files.fileExists(atPath: marker) || elapsed >= 100 {
        app.terminate(nil)
        return
    }
    if elapsed >= 90 {
        spinner.stopAnimation(nil)
        title.stringValue = "Waiting for Lots of Notes"
        status.stringValue = "If it hasn’t reopened, open it from Applications and check for updates."
    } else if !reopening && NSWorkspace.shared.runningApplications.contains(where: {
        $0.processIdentifier != oldPID && $0.processIdentifier != getpid() &&
        $0.bundleURL?.resolvingSymlinksInPath().path == bundle && $0.activationPolicy == .regular
    }) {
        reopening = true
        title.stringValue = "Reopening Lots of Notes…"
        status.stringValue = "Waiting for your workspace."
    }
}
app.run()
