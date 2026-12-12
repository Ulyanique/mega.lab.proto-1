import assert from "node:assert/strict";
import test from "node:test";
import { canTriggerSync, isRecord, isSameOriginRequest, readJsonBody, readTextBody } from "./http";

test("bounded request reader parses JSON and distinguishes malformed and oversized bodies", async () => {
  const parsed = await readJsonBody(new Request("https://lab.test/api", { method: "POST", body: '{"ok":true}' }));
  assert.deepEqual(parsed, { ok: true, value: { ok: true } });

  const malformed = await readJsonBody(new Request("https://lab.test/api", { method: "POST", body: "{" }));
  assert.deepEqual(malformed, { ok: false, status: 400 });

  const oversized = await readJsonBody(new Request("https://lab.test/api", { method: "POST", body: "12345" }), 4);
  assert.deepEqual(oversized, { ok: false, status: 413 });
});

test("bounded text reader preserves signed webhook bytes as UTF-8 text", async () => {
  const text = '{"name":"деталь"}';
  const result = await readTextBody(new Request("https://lab.test/hook", { method: "POST", body: text }));
  assert.deepEqual(result, { ok: true, value: text });

  const invalidUtf8 = await readTextBody(new Request("https://lab.test/hook", { method: "POST", body: new Uint8Array([0xff]) }));
  assert.deepEqual(invalidUtf8, { ok: false, status: 400 });
});

test("record guard rejects null and arrays", () => {
  assert.equal(isRecord({ id: 1 }), true);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord([]), false);
});

test("sync trigger accepts only same-origin browser requests or the configured bearer secret", () => {
  const sameOrigin = new Request("https://lab.test/api/registry/sync", {
    method: "POST",
    headers: { origin: "https://lab.test" },
  });
  const crossOrigin = new Request("https://lab.test/api/registry/sync", {
    method: "POST",
    headers: { origin: "https://attacker.test" },
  });
  const cron = new Request("https://lab.test/api/registry/sync", {
    method: "POST",
    headers: { authorization: "Bearer test-secret" },
  });
  const behindProxy = new Request("http://internal:3000/api/registry/sync", {
    method: "POST",
    headers: {
      origin: "https://lab.example",
      host: "internal:3000",
      "x-forwarded-host": "lab.example",
      "x-forwarded-proto": "https",
    },
  });

  assert.equal(isSameOriginRequest(sameOrigin), true);
  assert.equal(isSameOriginRequest(behindProxy), true);
  assert.equal(canTriggerSync(sameOrigin, "test-secret"), true);
  assert.equal(canTriggerSync(crossOrigin, "test-secret"), false);
  assert.equal(canTriggerSync(cron, "test-secret"), true);
  assert.equal(canTriggerSync(cron, "different-secret"), false);
});
