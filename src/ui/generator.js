// Strong passwords in Apple's style: three groups of six, e.g. "kqpzhb-4wFsun-mxrtae".
// 20 characters with hyphens, at least one uppercase letter and one digit, from a CSPRNG
// with rejection sampling (no modulo bias). About 71 bits of entropy.

const LOWER = "abcdefghijkmnopqrstuvwxyz"; // no l (confusable)
const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";  // no I, O
const DIGIT = "23456789";                  // no 0, 1

export function randInt(n) {
  const max = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= max);
  return buf[0] % n;
}
const pick = (s) => s[randInt(s.length)];

export function strongPassword() {
  const chars = Array.from({ length: 18 }, () => pick(LOWER));
  const up = randInt(18);
  let dig = randInt(17);
  if (dig >= up) dig++;
  chars[up] = pick(UPPER);
  chars[dig] = pick(DIGIT);
  return [0, 6, 12].map((i) => chars.slice(i, i + 6).join("")).join("-");
}
