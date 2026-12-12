import assert from "node:assert/strict";
import test from "node:test";
import { POST as pinProvider } from "./registry/pin/route";
import { DELETE as deleteWorkspace, PUT as saveWorkspace } from "./workspaces/route";

const crossOrigin = "https://attacker.example";

test("workspace mutations reject cross-origin requests before parsing or database access", async () => {
  const put = await saveWorkspace(new Request("https://lab.example/api/workspaces", {
    method: "PUT",
    headers: { origin: crossOrigin, "content-type": "application/json" },
    body: "not json",
  }));
  assert.equal(put.status, 403);

  const remove = await deleteWorkspace(new Request("https://lab.example/api/workspaces?name=demo", {
    method: "DELETE",
    headers: { origin: crossOrigin },
  }));
  assert.equal(remove.status, 403);
});

test("provider pin mutation rejects cross-origin requests before parsing or database access", async () => {
  const response = await pinProvider(new Request("https://lab.example/api/registry/pin", {
    method: "POST",
    headers: { origin: crossOrigin, "content-type": "application/json" },
    body: "not json",
  }));
  assert.equal(response.status, 403);
});
