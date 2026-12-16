// passbridge-code-host: Chrome native messaging host (dev.passbridge.code).
//
// Chrome only launches this for the extension ID listed in the host manifest. It reads one
// framed JSON request, forwards it to the agent's Unix socket, writes the reply and exits.
// It holds no permissions itself; the agent verifies that its peer is this exact binary
// and that this binary's parent is a signed browser.

import Foundation

func readMessage() -> Data? {
  let stdin = FileHandle.standardInput
  let header = stdin.readData(ofLength: 4)
  guard header.count == 4 else { return nil }
  let len = header.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self) } // native byte order (LE)
  guard len > 0, len < 64 * 1024 else { return nil }
  let body = stdin.readData(ofLength: Int(len))
  return body.count == Int(len) ? body : nil
}

func writeMessage(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  var len = UInt32(data.count)
  let out = FileHandle.standardOutput
  out.write(Data(bytes: &len, count: 4))
  out.write(data)
}

func socketPath() -> String {
  let base = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/Passbridge", isDirectory: true)
  return base.appendingPathComponent("agent.sock").path
}

func relay(_ request: Data) -> [String: Any] {
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  guard fd >= 0 else { return ["error": "socket failed"] }
  defer { close(fd) }

  var addr = sockaddr_un()
  addr.sun_family = sa_family_t(AF_UNIX)
  let path = socketPath()
  guard path.utf8.count < MemoryLayout.size(ofValue: addr.sun_path) else { return ["error": "socket path too long"] }
  withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
    ptr.withMemoryRebound(to: CChar.self, capacity: path.utf8.count + 1) { strcpy($0, path) }
  }
  let ok = withUnsafePointer(to: &addr) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
      connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
  }
  guard ok == 0 else { return ["error": "agent-not-running"] }

  var line = request
  line.append(0x0A)
  _ = line.withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }

  var reply = Data()
  var buf = [UInt8](repeating: 0, count: 4096)
  while true {
    let n = read(fd, &buf, buf.count)
    if n <= 0 { break }
    reply.append(contentsOf: buf[0..<n])
    if reply.contains(0x0A) || reply.count > 64 * 1024 { break }
  }
  if let nl = reply.firstIndex(of: 0x0A) { reply = reply.prefix(upTo: nl) }
  guard let obj = try? JSONSerialization.jsonObject(with: reply) as? [String: Any] else {
    return ["error": "bad reply from agent"]
  }
  return obj
}

guard let request = readMessage() else { exit(1) }
writeMessage(relay(request))
