/**
 * SHA-256 still names a byte string. Git and the Merkle leaves use it.
 * SHA-512 and SHAKE256 bind the same bytes. They do not replace the name.
 */
import crypto from "node:crypto";

export function commitBytes(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? "");
  return {
    sha256: crypto.createHash("sha256").update(b).digest("hex"),
    sha512: crypto.createHash("sha512").update(b).digest("hex"),
    shake256: crypto.createHash("shake256", { outputLength: 32 }).update(b).digest("hex"),
  };
}
