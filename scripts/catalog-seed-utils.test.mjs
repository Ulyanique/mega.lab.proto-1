import assert from "node:assert/strict";
import test from "node:test";
import { parseFetchedJson, readFetchedJson } from "./catalog-seed-utils.mjs";

test("catalog seed parser accepts valid fetched JSON", () => {
  assert.deepEqual(parseFetchedJson('{"id":"hex_bolt"}', "parts.lab.proto-4", "catalog/tables/hex_bolt.json"), {
    id: "hex_bolt",
  });
});

test("catalog seed parser rejects unreadable and malformed files rather than skipping them", () => {
  assert.throws(() => parseFetchedJson(null, "parts.lab.proto-4", "catalog/tables/hex_bolt.json"), /could not be read/);
  assert.throws(() => parseFetchedJson("{", "parts.lab.proto-4", "catalog/tables/hex_bolt.json"), /not valid JSON/);
});

test("catalog seed reader enforces the byte limit before parsing", async () => {
  const response = await readFetchedJson(new Response('{"id":"table"}'), "parts.lab.proto-4", "table.json");
  assert.deepEqual(response, { id: "table" });
  await assert.rejects(() => readFetchedJson(new Response("x".repeat(2 * 1024 * 1024 + 1)), "repo", "large.json"), /exceeds/);
});
