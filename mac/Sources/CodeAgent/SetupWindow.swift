// The window people see when they open the downloaded app. Same "Circuit" design as the extension's
// setup page (docs/DESIGN.md): a connection chain at the top, only the current task below it,
// ink and paper with one signal colour. Motion is opacity and transform only, no springs.

import AppKit
import SwiftUI

@MainActor
final class SetupModel: ObservableObject {
  enum Step: Int, CaseIterable { case connect, codeHelper, accessibility }
  enum State: Equatable { case waiting, working, done, failed(String), skipped }

  @Published var states: [Step: State] = [.connect: .waiting, .codeHelper: .waiting, .accessibility: .waiting]
  @Published var browsers: [String] = []
  @Published var finished = false
  @Published var removed = false
  /// Opened again with this build already set up: show status, don't reinstall.
  @Published var alreadyInstalled = false
  /// "Check for updates" on the Installed screen (Updater.swift).
  enum UpdateState: Equatable { case idle, checking, upToDate, available(String), installing(String), done(String), failed(String) }
  @Published var update: UpdateState = .idle
  private var release: Updater.Release?
  private var timer: Timer?

  /// The one task the window shows right now.
  var current: Step? {
    Step.allCases.first { step in
      let s = states[step] ?? .waiting
      return s != .done && s != .skipped
    }
  }

  func start() {
    if Setup.isCurrentInstall {
      alreadyInstalled = true
      browsers = []
      states[.connect] = .done
      states[.codeHelper] = .done
      if CodeReader.trusted {
        states[.accessibility] = .done
        finished = true
      } else {
        states[.accessibility] = .working
        watchAccessibility()
      }
      return
    }
    install()
  }

  /// Runs setup again on purpose, for example after a browser was added. Same as a first run.
  func repair() {
    timer?.invalidate()
    withAnimation(.easeOut(duration: 0.25)) {
      alreadyInstalled = false
      finished = false
      states = [.connect: .waiting, .codeHelper: .waiting, .accessibility: .waiting]
    }
    install()
  }

  private func install() {
    states[.connect] = .working
    Task.detached(priority: .userInitiated) {
      let result = Result { try Setup.install() }
      try? await Task.sleep(nanoseconds: 450_000_000) // long enough to see, short enough not to wait
      await MainActor.run { self.apply(result) }
    }
  }

  private func apply(_ result: Result<Setup.Outcome, Error>) {
    switch result {
    case .failure(let e):
      states[.connect] = .failed(e.localizedDescription)
    case .success(let out):
      browsers = out.browsers
      guard out.appleHelper != nil else {
        states[.connect] = .failed("It needs macOS 14 or later, with iCloud Keychain turned on in System Settings › Apple Account › iCloud.")
        return
      }
      move { self.states[.connect] = .done; self.states[.codeHelper] = .working }
      move(after: 0.4) { self.states[.codeHelper] = .done; self.states[.accessibility] = .working }
      move(after: 0.6) { self.watchAccessibility() }
    }
  }

  private func move(after s: Double = 0, _ f: @escaping () -> Void) {
    DispatchQueue.main.asyncAfter(deadline: .now() + s) { withAnimation(.easeOut(duration: 0.25)) { f() } }
  }

  /// The grant belongs to this app's identity, so this process can see when it's switched on.
  private func watchAccessibility() {
    if CodeReader.trusted { complete(); return }
    timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] t in
      Task { @MainActor in
        guard let self, CodeReader.trusted else { return }
        t.invalidate()
        self.complete()
      }
    }
  }

  private func complete() {
    // Restart the agent so it picks up the new permission.
    Setup.run("/bin/launchctl", ["kickstart", "-k", "gui/\(getuid())/\(Setup.label)"])
    withAnimation(.easeOut(duration: 0.25)) {
      states[.accessibility] = .done
      finished = true
    }
  }

  func skipAccessibility() {
    timer?.invalidate()
    withAnimation(.easeOut(duration: 0.25)) {
      states[.accessibility] = .skipped
      finished = true
    }
  }

  func confirmUninstall() {
    let alert = NSAlert()
    alert.messageText = "Uninstall Keyhitch Helper?"
    alert.informativeText = "This removes the Code Helper, its login item and its Accessibility entry, and Keyhitch's connection to Apple's password helper in every browser. Your passwords in Apple Passwords aren't touched. To remove the Chrome extension, use its Settings › Uninstall."
    alert.addButton(withTitle: "Uninstall")
    alert.addButton(withTitle: "Cancel")
    alert.buttons.first?.hasDestructiveAction = true
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    timer?.invalidate()
    Task.detached {
      Setup.uninstall()
      await MainActor.run { withAnimation(.easeOut(duration: 0.25)) { self.removed = true } }
    }
  }

  func checkForUpdate() {
    withAnimation(.easeOut(duration: 0.2)) { update = .checking }
    Task.detached(priority: .userInitiated) {
      let result = Result { try Updater.latest() }
      await MainActor.run {
        withAnimation(.easeOut(duration: 0.2)) {
          switch result {
          case .success(let r?): self.release = r; self.update = .available(r.version)
          case .success(nil): self.update = .upToDate
          case .failure(let e): self.update = .failed(e.localizedDescription)
          }
        }
      }
    }
  }

  /// Installs the update, restarts the agent, then reopens the new build of this window, which
  /// picks up at the Accessibility step if the update needs the switch turned on again.
  func installUpdate() {
    guard let release else { return }
    withAnimation(.easeOut(duration: 0.2)) { update = .installing(release.version) }
    Task.detached(priority: .userInitiated) {
      let result = Result { try Updater.install(release) }
      if case .success = result { Updater.restartAgent() }
      await MainActor.run {
        withAnimation(.easeOut(duration: 0.2)) {
          switch result {
          case .success(let done): self.update = .done(done.version)
          case .failure(let e): self.update = .failed(e.localizedDescription)
          }
        }
        guard case .success = result else { return }
        let reopen = Process()
        reopen.executableURL = URL(fileURLWithPath: "/bin/sh")
        reopen.arguments = ["-c", "sleep 1.5; /usr/bin/open -n \"$0\"", Setup.installedApp.path]
        try? reopen.run()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { NSApp.terminate(nil) }
      }
    }
  }

  func openAccessibility() {
    CodeReader.promptForAccess()
    NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
  }
}

// MARK: - Tokens (mirror src/ui/base.css)

private extension Color {
  init(light: UInt32, dark: UInt32, alpha: CGFloat = 1) {
    self.init(nsColor: NSColor(name: nil) { appearance in
      let hex = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light
      return NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                     blue: CGFloat(hex & 0xFF) / 255, alpha: alpha)
    })
  }
}

private enum PB {
  static let bg = Color(light: 0xF4F3EE, dark: 0x0D0E0B)
  static let surface = Color(light: 0xFBFAF7, dark: 0x161713)
  static let fg = Color(light: 0x12130F, dark: 0xECEDE6)
  static let fg2 = Color(light: 0x585B51, dark: 0xA3A69B)
  static let line = Color(light: 0x12130F, dark: 0xECEDE6, alpha: 0.12)
  static let line2 = Color(light: 0x12130F, dark: 0xECEDE6, alpha: 0.22)
  static let accent = Color(light: 0xD7F55B, dark: 0xD7F55B)
  static let onAccent = Color(light: 0x12130F, dark: 0x0D0E0B)
  static let accentInk = Color(light: 0x4A5A00, dark: 0xD7F55B)
  static let ok = Color(light: 0x18784B, dark: 0x45C68A)
  static let warn = Color(light: 0x99600A, dark: 0xE8A33D)
  static let danger = Color(light: 0xBF2D2D, dark: 0xF0605D)

  static func display(_ size: CGFloat) -> Font { .system(size: size, weight: .bold).width(.expanded) }
  static func mono(_ size: CGFloat) -> Font { .system(size: size, weight: .medium, design: .monospaced) }
}

/// The Keyhitch mark: a block with a bridge arch cut out (24-unit grid, same path as the extension).
private struct ArchMark: Shape {
  func path(in r: CGRect) -> Path {
    let s = min(r.width, r.height) / 24
    var p = Path()
    p.move(to: CGPoint(x: 2 * s, y: 5 * s))
    p.addLine(to: CGPoint(x: 22 * s, y: 5 * s))
    p.addLine(to: CGPoint(x: 22 * s, y: 20 * s))
    p.addLine(to: CGPoint(x: 16.5 * s, y: 20 * s))
    p.addLine(to: CGPoint(x: 16.5 * s, y: 16.5 * s))
    p.addArc(center: CGPoint(x: 12 * s, y: 16.5 * s), radius: 4.5 * s, startAngle: .degrees(0), endAngle: .degrees(180), clockwise: true)
    p.addLine(to: CGPoint(x: 7.5 * s, y: 20 * s))
    p.addLine(to: CGPoint(x: 2 * s, y: 20 * s))
    p.closeSubpath()
    return p
  }
}

// MARK: - View

struct SetupView: View {
  @StateObject var model = SetupModel()
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  @State private var appeared = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      header
      chain.padding(.top, 28)
      task
        .padding(.top, 36)
        .id(taskKey) // a new task fades in rather than morphing
        .transition(.opacity.combined(with: .offset(y: reduceMotion ? 0 : 6)))
      Spacer(minLength: 20)
      footer
    }
    .padding(.horizontal, 36)
    .padding(.top, 30)
    .padding(.bottom, 24)
    .frame(width: 600, height: 470, alignment: .topLeading)
    .background(PB.bg)
    .foregroundStyle(PB.fg)
    .opacity(appeared ? 1 : 0)
    .onAppear {
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) { appeared = true }
      model.start()
    }
  }

  private var header: some View {
    HStack(spacing: 10) {
      ArchMark().fill(PB.accentInk).frame(width: 20, height: 20)
      Text("Keyhitch Helper").font(.system(size: 14, weight: .bold).width(.expanded))
      Spacer()
      Text("v\(Updater.currentVersion)").font(PB.mono(10.5)).foregroundStyle(PB.fg2)
      Text(model.removed ? "REMOVED" : model.alreadyInstalled && model.finished ? "INSTALLED" : model.finished ? "DONE" : "SETUP").font(PB.mono(10.5)).tracking(1.2).foregroundStyle(PB.fg2)
    }
  }

  // Apple helper — Code Helper — Accessibility, lit as each one finishes.
  private var chain: some View {
    HStack(spacing: 0) {
      node(.connect, "Apple helper")
      wire(lit: isDone(.connect))
      node(.codeHelper, "Code Helper")
      wire(lit: isDone(.codeHelper))
      node(.accessibility, "Accessibility")
    }
    .opacity(model.removed ? 0.35 : 1)
  }

  private func node(_ step: SetupModel.Step, _ name: String) -> some View {
    let state = model.states[step] ?? .waiting
    let isCurrent = model.current == step && !model.removed
    return VStack(alignment: .leading, spacing: 6) {
      Text(name)
        .font(.system(size: 12.5, weight: .medium))
        .padding(.horizontal, 12).frame(height: 32)
        .foregroundStyle(isCurrent ? PB.bg : PB.fg)
        .background(RoundedRectangle(cornerRadius: 4).fill(isCurrent ? PB.fg : Color.clear))
        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(isCurrent ? Color.clear : (state == .waiting ? PB.line2 : PB.fg), lineWidth: 1))
      Text(status(state))
        .font(PB.mono(10.5))
        .foregroundStyle(statusColor(state))
    }
    .fixedSize()
  }

  private func wire(lit: Bool) -> some View {
    ZStack(alignment: .leading) {
      Rectangle().fill(PB.line2).frame(height: 1)
      Rectangle().fill(PB.accentInk).frame(height: 1.5)
        .scaleEffect(x: lit ? 1 : 0, anchor: .leading)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.45), value: lit)
    }
    .frame(minWidth: 24, maxWidth: .infinity)
    .padding(.horizontal, 8)
    .offset(y: -10) // line up with the node boxes, not their captions
  }

  private var taskKey: String {
    model.removed ? "removed" : model.finished ? (model.alreadyInstalled ? "installed" : "finished") : "\(model.current?.rawValue ?? -1)-\(failure(model.states[.connect]) ?? "")"
  }

  @ViewBuilder private var task: some View {
    if model.removed {
      taskText(eyebrow: "Uninstalled", title: "Keyhitch Helper is removed.",
               lead: "Everything this app added is gone. You can move it to the Bin. To remove the extension too, open Keyhitch's Settings in Chrome.")
    } else if model.finished && model.alreadyInstalled {
      VStack(alignment: .leading, spacing: 0) {
        taskText(eyebrow: "Installed", title: "All set up.",
                 lead: "Keyhitch Helper is already installed and running, so there's nothing to do. Chrome can reach your Mac's passwords, and the pairing code fills itself in.")
        updateRow.padding(.top, 22)
        Button("Run setup again") { model.repair() }.buttonStyle(.plain)
          .font(.system(size: 13)).foregroundStyle(PB.fg2)
          .padding(.top, 18)
          .help("Use this if you've added a browser or something stopped working.")
      }
    } else if model.finished {
      taskText(eyebrow: model.states[.accessibility] == .skipped ? "Connected" : "Connected and ready",
               title: "You're set.",
               lead: model.states[.accessibility] == .skipped
                 ? "Go back to Chrome. You'll type the pairing code yourself. Open this app again any time to turn on Accessibility."
                 : "Go back to Chrome. Keyhitch enters the pairing code for you from now on.")
    } else if let msg = failure(model.states[.connect]) {
      taskText(eyebrow: "Problem", title: "Apple's password helper wasn't found.", lead: msg, tone: PB.danger)
    } else if model.current == .accessibility {
      VStack(alignment: .leading, spacing: 0) {
        taskText(eyebrow: "Optional", title: "Allow Accessibility.",
                 lead: "Turn on Keyhitch Code Helper in the list. It only reads Apple's pairing window, then types the code for you.")
        HStack(spacing: 14) {
          Button("Open Settings") { model.openAccessibility() }.buttonStyle(PrimaryButton())
          Button("Skip for now") { model.skipAccessibility() }.buttonStyle(.plain)
            .font(.system(size: 13)).foregroundStyle(PB.fg2)
        }
        .padding(.top, 22)
        HStack(spacing: 8) {
          Circle().fill(PB.warn).frame(width: 6, height: 6)
          Text("Waiting for the switch. This window moves on by itself.").font(PB.mono(11)).foregroundStyle(PB.fg2)
        }
        .padding(.top, 18)
      }
    } else {
      taskText(eyebrow: "Now", title: "Connecting to your Mac.",
               lead: model.browsers.isEmpty
                 ? "Keyhitch Helper lets Chrome reach the password helper that's already on your Mac. It doesn't read or store your passwords."
                 : "Connected for \(model.browsers.joined(separator: ", ")).")
    }
  }

  /// Version line with Check for updates / Update, on the Installed screen.
  @ViewBuilder private var updateRow: some View {
    HStack(spacing: 14) {
      switch model.update {
      case .idle:
        Button("Check for updates") { model.checkForUpdate() }.buttonStyle(QuietButton())
      case .checking:
        updateNote("Checking GitHub…", PB.warn)
      case .upToDate:
        updateNote("Up to date.", PB.ok)
      case .available(let v):
        Button("Update to \(v)") { model.installUpdate() }.buttonStyle(PrimaryButton())
        Text(Updater.keepsAccess ? "Restarts the helper." : "Restarts the helper. macOS asks for Accessibility again.").font(.system(size: 12.5)).foregroundStyle(PB.fg2)
      case .installing(let v):
        updateNote("Downloading and checking \(v)…", PB.warn)
      case .done(let v):
        updateNote("Updated to \(v). Reopening…", PB.ok)
      case .failed(let m):
        updateNote(m, PB.danger)
        Button("Try again") { model.checkForUpdate() }.buttonStyle(.plain).font(.system(size: 13)).foregroundStyle(PB.fg2)
      }
    }
  }

  private func updateNote(_ text: String, _ color: Color) -> some View {
    HStack(spacing: 8) {
      Circle().fill(color).frame(width: 6, height: 6)
      Text(text).font(PB.mono(11)).foregroundStyle(PB.fg2).fixedSize(horizontal: false, vertical: true)
    }
  }

  private func taskText(eyebrow: String, title: String, lead: String, tone: Color? = nil) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(eyebrow.uppercased()).font(PB.mono(10.5)).tracking(1.2).foregroundStyle(tone ?? PB.fg2)
      Text(title).font(PB.display(30)).tracking(-0.8).padding(.top, 10)
        .fixedSize(horizontal: false, vertical: true)
      Text(lead).font(.system(size: 14)).foregroundStyle(PB.fg2).lineSpacing(3)
        .frame(maxWidth: 430, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 12)
    }
  }

  private var footer: some View {
    HStack(spacing: 16) {
      if model.removed {
        Text("Not made by Apple.").font(.system(size: 11.5)).foregroundStyle(PB.fg2)
      } else {
        Button("Uninstall…") { model.confirmUninstall() }.buttonStyle(.plain)
          .font(.system(size: 12.5)).foregroundStyle(PB.fg2)
      }
      Spacer()
      if model.finished || model.removed {
        Button("Done") { NSApp.terminate(nil) }.buttonStyle(PrimaryButton()).keyboardShortcut(.defaultAction)
      } else {
        Button("Close") { NSApp.terminate(nil) }.buttonStyle(QuietButton()).keyboardShortcut(.cancelAction)
      }
    }
    .padding(.top, 16)
    .overlay(alignment: .top) { Rectangle().fill(PB.line).frame(height: 1) }
  }

  // MARK: helpers

  private func isDone(_ s: SetupModel.Step) -> Bool { model.states[s] == .done }

  private func status(_ s: SetupModel.State) -> String {
    switch s {
    case .waiting: return "waiting"
    case .working: return "working…"
    case .done: return "✓ done"
    case .failed: return "not found"
    case .skipped: return "skipped"
    }
  }

  private func statusColor(_ s: SetupModel.State) -> Color {
    switch s {
    case .done: return PB.ok
    case .failed: return PB.danger
    case .working: return PB.fg
    default: return PB.fg2
    }
  }

  private func failure(_ s: SetupModel.State?) -> String? {
    if case .failed(let m)? = s { return m }
    return nil
  }
}

private struct PrimaryButton: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 13.5, weight: .semibold))
      .foregroundStyle(PB.onAccent)
      .padding(.horizontal, 16).frame(height: 36)
      .background(RoundedRectangle(cornerRadius: 6).fill(PB.accent))
      .scaleEffect(configuration.isPressed ? 0.97 : 1)
      .animation(.easeOut(duration: 0.1), value: configuration.isPressed)
  }
}

private struct QuietButton: ButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 13.5, weight: .medium))
      .foregroundStyle(PB.fg)
      .padding(.horizontal, 16).frame(height: 36)
      .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(PB.line2, lineWidth: 1))
      .contentShape(Rectangle())
      .scaleEffect(configuration.isPressed ? 0.97 : 1)
      .animation(.easeOut(duration: 0.1), value: configuration.isPressed)
  }
}

enum SetupWindow {
  @MainActor static func run() -> Never {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 600, height: 470),
                          styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.isMovableByWindowBackground = true
    window.backgroundColor = NSColor(name: nil) { a in
      a.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        ? NSColor(srgbRed: 0x0D / 255, green: 0x0E / 255, blue: 0x0B / 255, alpha: 1)
        : NSColor(srgbRed: 0xF4 / 255, green: 0xF3 / 255, blue: 0xEE / 255, alpha: 1)
    }
    window.contentView = NSHostingView(rootView: SetupView())
    window.center()
    NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { _ in
      NSApp.terminate(nil)
    }
    window.makeKeyAndOrderFront(nil)
    app.activate(ignoringOtherApps: true)
    app.run()
    exit(0)
  }
}
