// Native messaging host for the browser tests: MockHelper behind Chrome's stdio framing.
// argv[2] is a folder: the pairing code and every saved login are written there.
import { appendFileSync, writeFileSync } from "node:fs";
import { MockHelper } from "../mock-helper.mjs";

const dir = process.argv[2];
const send = (m) => {
  const b = Buffer.from(JSON.stringify(m)), len = Buffer.alloc(4);
  len.writeUInt32LE(b.length);
  process.stdout.write(Buffer.concat([len, b]));
};
const mock = new MockHelper(send, { site: "localhost", logins: [
  { username: "Ann@example.com", password: "correct horse 1" }, { username: "bob", password: "hunter2" }] });
writeFileSync(`${dir}/pin`, mock.pin);

let buf = Buffer.alloc(0), queue = Promise.resolve();
process.stdin.on("data", (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const n = buf.readUInt32LE(0), msg = JSON.parse(buf.subarray(4, 4 + n).toString());
    buf = buf.subarray(4 + n);
    queue = queue.then(async () => {
      const before = mock.saved?.length ?? 0;
      await mock.onMessage(msg);
      if ((mock.saved?.length ?? 0) > before) appendFileSync(`${dir}/saved`, JSON.stringify(mock.saved.at(-1)) + "\n");
    });
  }
});
process.stdin.on("end", () => process.exit(0));
