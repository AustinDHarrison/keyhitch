// swift-tools-version:5.9
import PackageDescription

let package = Package(
  name: "PassbridgeCodeHelper",
  platforms: [.macOS(.v14)],
  targets: [
    // Background agent (LSUIElement app). Holds the Accessibility permission.
    .executableTarget(name: "CodeAgent", path: "Sources/CodeAgent"),
    // Chrome native messaging host. No permissions; just relays one request to the agent.
    .executableTarget(name: "CodeHost", path: "Sources/CodeHost"),
  ]
)
