import assert from "node:assert/strict";
import test from "node:test";
import { readRemoteText } from "./remote-text";

test("remote text reader returns valid UTF-8 under the byte limit", async () => {
  assert.equal(await readRemoteText(new Response("таблица"), 32), "таблица");
});

test("remote text reader rejects oversized bodies and invalid UTF-8", async () => {
  assert.equal(await readRemoteText(new Response("12345"), 4), null);
  assert.equal(await readRemoteText(new Response(new Uint8Array([0xff]))), null);
});
