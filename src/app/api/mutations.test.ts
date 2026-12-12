import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import test, { before } from "node:test";
import { eq } from "drizzle-orm";

// Keep API tests isolated from the developer database and from the running dev server.
process.env.LAB_PGLITE_DIR = resolve(".artifacts/api-test-pglite");

let pinProvider: (req: Request) => Promise<Response>;
let deleteWorkspace: (req: Request) => Promise<Response>;
let getWorkspace: (req: Request) => Promise<Response>;
let saveWorkspace: (req: Request) => Promise<Response>;
let db: typeof import("@/db").db;
let ensureSchema: typeof import("@/db").ensureSchema;
let schema: typeof import("@/db/schema");
let CONTRACTS: typeof import("@/lab/contracts").CONTRACTS;
let PRESETS: typeof import("@/lab/layout").PRESETS;

before(async () => {
  const [pin, workspaces, database, dbSchema, contracts, layout] = await Promise.all([
    import("./registry/pin/route"),
    import("./workspaces/route"),
    import("@/db"),
    import("@/db/schema"),
    import("@/lab/contracts"),
    import("@/lab/layout"),
  ]);
  pinProvider = pin.POST;
  deleteWorkspace = workspaces.DELETE;
  getWorkspace = workspaces.GET;
  saveWorkspace = workspaces.PUT;
  db = database.db;
  ensureSchema = database.ensureSchema;
  schema = dbSchema;
  CONTRACTS = contracts.CONTRACTS;
  PRESETS = layout.PRESETS;
});

const crossOrigin = "https://attacker.example";
const sameOrigin = "https://lab.example";

function request(url: string, method: string, body?: unknown, origin = sameOrigin) {
  return new Request(url, {
    method,
    headers: { origin, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

test("workspace mutations reject cross-origin requests before parsing or database access", async () => {
  const put = await saveWorkspace(request("https://lab.example/api/workspaces", "PUT", "not json", crossOrigin));
  assert.equal(put.status, 403);

  const remove = await deleteWorkspace(request("https://lab.example/api/workspaces?name=demo", "DELETE", undefined, crossOrigin));
  assert.equal(remove.status, 403);
});

test("provider pin mutation rejects cross-origin requests before parsing or database access", async () => {
  const response = await pinProvider(request("https://lab.example/api/registry/pin", "POST", "not json", crossOrigin));
  assert.equal(response.status, 403);
});

test("same-origin mutations still validate malformed and oversized input", async () => {
  const invalidWorkspace = await saveWorkspace(request("https://lab.example/api/workspaces", "PUT", { name: "demo", layout: {}, graph: null }));
  assert.equal(invalidWorkspace.status, 400);

  const oversizedWorkspace = await saveWorkspace(request("https://lab.example/api/workspaces", "PUT", "x".repeat(1_000_001)));
  assert.equal(oversizedWorkspace.status, 413);

  const invalidPin = await pinProvider(request("https://lab.example/api/registry/pin", "POST", { capability: "not/a-contract", repo: null }));
  assert.equal(invalidPin.status, 400);

  const invalidGraph = await saveWorkspace(request("https://lab.example/api/workspaces", "PUT", {
    name: "invalid-graph",
    layout: PRESETS["Игра"](),
    graph: { schema: "lab.graph/1", nodes: [{ id: "n", type: "noise", x: 0, y: 0, params: {} }], edges: [{ id: "e", from: "missing", to: "n", toPort: "in" }] },
  }));
  assert.equal(invalidGraph.status, 400);
});

test("same-origin workspace save, read, update, and delete round-trip through the API", async () => {
  await ensureSchema();
  const name = `test-${randomUUID()}`;
  try {
    const created = await saveWorkspace(request("https://lab.example/api/workspaces", "PUT", {
      name,
      layout: PRESETS["Игра"](),
      graph: { schema: "lab.graph/1", nodes: [], edges: [] },
    }));
    assert.equal(created.status, 200);
    assert.deepEqual(await created.json(), { ok: true, name });

    const read = await getWorkspace(new Request(`https://lab.example/api/workspaces?name=${encodeURIComponent(name)}`));
    assert.equal(read.status, 200);
    const saved = await read.json();
    assert.equal(saved.name, name);
    assert.deepEqual(saved.graph, { schema: "lab.graph/1", nodes: [], edges: [] });

    const updatedLayout = PRESETS["Реестр"]();
    const updated = await saveWorkspace(request("https://lab.example/api/workspaces", "PUT", { name, layout: updatedLayout }));
    assert.equal(updated.status, 200);

    const remove = await deleteWorkspace(request(`https://lab.example/api/workspaces?name=${encodeURIComponent(name)}`, "DELETE"));
    assert.equal(remove.status, 200);
    const missing = await getWorkspace(new Request(`https://lab.example/api/workspaces?name=${encodeURIComponent(name)}`));
    assert.equal(missing.status, 404);
  } finally {
    await db.delete(schema.workspaces).where(eq(schema.workspaces.name, name));
  }
});

test("same-origin provider pin can be created and removed for a valid provider", async () => {
  await ensureSchema();
  const repoName = `test-${randomUUID()}`;
  const capability = CONTRACTS[0].id;
  try {
    await db.insert(schema.repos).values({ name: repoName, htmlUrl: "https://example.invalid/test", capabilities: [capability] });

    const pinned = await pinProvider(request("https://lab.example/api/registry/pin", "POST", { capability, repo: repoName }));
    assert.equal(pinned.status, 200);
    assert.deepEqual(await pinned.json(), { ok: true });
    const savedPin = await db.select().from(schema.providerPins).where(eq(schema.providerPins.capability, capability));
    assert.equal(savedPin[0]?.repo, repoName);

    const unpinned = await pinProvider(request("https://lab.example/api/registry/pin", "POST", { capability, repo: null }));
    assert.equal(unpinned.status, 200);
    const remainingPins = await db.select().from(schema.providerPins).where(eq(schema.providerPins.capability, capability));
    assert.equal(remainingPins.length, 0);
  } finally {
    await db.delete(schema.providerPins).where(eq(schema.providerPins.capability, capability));
    await db.delete(schema.repos).where(eq(schema.repos.name, repoName));
  }
});
