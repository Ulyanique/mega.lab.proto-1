import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { verifyGitHubSignature } from "./github-webhook";

const secret = "test-webhook-secret";
const payload = JSON.stringify({ ref: "refs/heads/main", commits: [{ message: "привет, мир" }] });
const sign = (body: string) => `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;

test("GitHub webhook signatures validate the exact UTF-8 payload", () => {
  assert.equal(verifyGitHubSignature(payload, sign(payload), secret), true);
  assert.equal(verifyGitHubSignature(`${payload} `, sign(payload), secret), false);
});

test("GitHub webhook signatures reject malformed, wrong-secret, and non-SHA256 headers", () => {
  const valid = sign(payload);
  assert.equal(verifyGitHubSignature(payload, valid, "wrong-secret"), false);
  assert.equal(verifyGitHubSignature(payload, valid.slice("sha256=".length), secret), false);
  assert.equal(verifyGitHubSignature(payload, "sha1=abcd", secret), false);
  assert.equal(verifyGitHubSignature(payload, "", secret), false);
});
