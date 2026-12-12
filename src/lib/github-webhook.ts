import { createHmac, timingSafeEqual } from "node:crypto";

/** Validate GitHub's SHA-256 signature against the exact decoded request body. */
export function verifyGitHubSignature(rawBody: string, signature: string, secret: string): boolean {
  if (!signature.startsWith("sha256=")) return false;
  const actual = Buffer.from(signature);
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
