// The window people see when they open the downloaded app. Same look as the extension's
// welcome page: plain type, one accent colour, a short list that ticks itself off.

import AppKit
import SwiftUI

@MainActor
final class SetupModel: ObservableObject {
  enum Step: Int, CaseIterable { case connect, codeHelper, accessibility }
  enum State: Equatable { case waiting, working, done, failed(String), skipped(String) }

  @Published var states: [Step: State] = [.connect: .waiting, .codeHelper: .waiting, .accessibility: .waiting]
  @Published var browsers: [String] = []
  @Published var finished = false
  private var timer: Timer?

  func start() {
    states[.connect] = .working
    Task.detached(priority: .userInitiated) {
      let result = Result { try Setup.install() }
      try? await Task.sleep(nanoseconds: 450_000_000) // long enough to read, short enough not to wait
      await MainActor.run { self.apply(result) }
    }
  }

  private func apply(_ result: Result<Setup.Outcome, Error>) {
    switch result {
    case .failure(let e):
      states[.connect] = .failed(e.localizedDescription)
      states[.codeHelper] = .waiting
    case .success(let out):
      browsers = out.browsers
      states[.connect] = out.appleHelper == nil
        ? .failed("Apple's password helper wasn't found. It needs macOS 14 or later with iCloud Keychain on.")
        : .done
      step(after: 0.35) { self.states[.codeHelper] = .done }
      step(after: 0.7) { self.states[.accessibility] = CodeReader.trusted ? .done : .working; self.watchAccessibility() }
    }
  }

  private func step(after s: Double, _ f: @escaping () -> Void) {
    DispatchQueue.main.asyncAfter(deadline: .now() + s) { withAnimation(.spring(response: 0.45, dampingFraction: 0.85)) { f() } }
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
    withAnimation(.spring(response: 0.45, dampingFraction: 0.85)) {
      states[.accessibility] = .done
      finished = true
    }
  }

  @Published var removed = false

  func confirmUninstall() {
    let alert = NSAlert()
    alert.messageText = "Uninstall Passbridge Helper?"
    alert.informativeText = "This removes the Code Helper, its login item and Accessibility entry, and Passbridge's connection to Apple's password helper in every browser. Your passwords in iCloud Keychain aren't touched. To remove the Chrome extension, use its Settings › Uninstall."
    alert.addButton(withTitle: "Uninstall")
    alert.addButton(withTitle: "Cancel")
    alert.buttons.first?.hasDestructiveAction = true
    guard alert.runModal() == .alertFirstButtonReturn else { return }
    timer?.invalidate()
    Task.detached {
      Setup.uninstall()
      await MainActor.run { withAnimation(.spring(response: 0.45, dampingFraction: 0.85)) { self.removed = true } }
    }
  }

  func openAccessibility() {
    CodeReader.promptForAccess()
    NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
  }
}

struct SetupView: View {
  @StateObject var model = SetupModel()
  @Environment(\.accessibilityReduceMotion) var reduceMotion
  @State private var appeared = false

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      RoundedRectangle(cornerRadius: 11, style: .continuous)
        .fill(Color.accentColor)
        .frame(width: 44, height: 44)
        .overlay(Image(systemName: "key.horizontal.fill").font(.system(size: 20, weight: .semibold)).foregroundStyle(.white))
        .padding(.bottom, 22)

      Text(model.removed ? "Passbridge Helper is removed." : model.finished ? "You're set." : "Setting up Passbridge")
        .font(.system(size: 28, weight: .bold))
        .tracking(-0.6)
        .contentTransition(.opacity)
      Text(model.removed
           ? "Everything this app added is gone. You can move this app to the Bin. To remove the extension too, open Passbridge's Settings in Chrome and choose Uninstall."
           : model.finished
           ? "Go back to Chrome. Passbridge will fill the pairing code for you from now on."
           : "This connects Passbridge to the passwords on this Mac. Nothing leaves your Mac.")
        .font(.system(size: 14))
        .foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, 8)
        .padding(.bottom, 26)

      if !model.removed {
      VStack(spacing: 0) {
        row(.connect, title: "Connect to Apple's password helper",
            detail: model.browsers.isEmpty ? "So Passbridge can read your iCloud Keychain." : "Done for \(model.browsers.joined(separator: ", ")).")
        Divider()
        row(.codeHelper, title: "Install the Code Helper", detail: "Fills the 6-digit pairing code so you don't have to type it.")
        Divider()
        row(.accessibility, title: "Allow Accessibility",
            detail: "Lets the Code Helper read the code off Apple's dialog. Turn on Passbridge Code Helper in the list.") {
          if model.states[.accessibility] == .working {
            Button("Open Settings") { model.openAccessibility() }.controlSize(.large)
          }
        }
      }
      .padding(.horizontal, 16)
      .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(.quaternary))
      .transition(.opacity)
      }

      Spacer(minLength: 24)
      HStack {
        if model.removed {
          Text("Unofficial. Not affiliated with Apple.").font(.system(size: 11.5)).foregroundStyle(.tertiary)
        } else {
          Button("Uninstall…") { model.confirmUninstall() }
            .buttonStyle(.link)
            .foregroundStyle(.secondary)
            .font(.system(size: 12.5))
        }
        Spacer()
        Button(model.finished || model.removed ? "Done" : "Close") { NSApp.terminate(nil) }
          .keyboardShortcut(model.finished || model.removed ? .defaultAction : .cancelAction)
          .controlSize(.large)
      }
    }
    .padding(36)
    .frame(width: 520, height: 520, alignment: .topLeading)
    .opacity(appeared ? 1 : 0)
    .offset(y: appeared || reduceMotion ? 0 : 10)
    .onAppear {
      withAnimation(reduceMotion ? nil : .easeOut(duration: 0.5)) { appeared = true }
      model.start()
    }
  }

  @ViewBuilder
  func row<Accessory: View>(_ step: SetupModel.Step, title: String, detail: String,
                            @ViewBuilder accessory: () -> Accessory = { EmptyView() }) -> some View {
    let state = model.states[step] ?? .waiting
    HStack(alignment: .top, spacing: 12) {
      StepMark(state: state).padding(.top, 1)
      VStack(alignment: .leading, spacing: 3) {
        Text(title).font(.system(size: 14, weight: .medium))
        Text(failure(state) ?? detail)
          .font(.system(size: 12.5))
          .foregroundStyle(failure(state) == nil ? Color.secondary : Color.red)
          .fixedSize(horizontal: false, vertical: true)
      }
      Spacer(minLength: 8)
      accessory()
    }
    .padding(.vertical, 14)
    .opacity(state == .waiting ? 0.45 : 1)
  }

  func failure(_ s: SetupModel.State) -> String? {
    if case .failed(let m) = s { return m }
    return nil
  }
}

struct StepMark: View {
  let state: SetupModel.State
  var body: some View {
    ZStack {
      switch state {
      case .done:
        Circle().fill(Color.green.opacity(0.15))
        Image(systemName: "checkmark").font(.system(size: 10, weight: .bold)).foregroundStyle(.green)
          .transition(.scale(scale: 0.4).combined(with: .opacity))
      case .working:
        ProgressView().controlSize(.small).scaleEffect(0.8)
      case .failed:
        Circle().fill(Color.red.opacity(0.14))
        Image(systemName: "exclamationmark").font(.system(size: 10, weight: .bold)).foregroundStyle(.red)
      default:
        Circle().strokeBorder(.tertiary, lineWidth: 1.5)
      }
    }
    .frame(width: 22, height: 22)
  }
}

enum SetupWindow {
  @MainActor static func run() -> Never {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 520, height: 520),
                          styleMask: [.titled, .closable, .fullSizeContentView], backing: .buffered, defer: false)
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    window.isMovableByWindowBackground = true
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
