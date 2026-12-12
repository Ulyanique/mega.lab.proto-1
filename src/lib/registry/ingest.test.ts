import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import test, { before } from "node:test";
import { eq } from "drizzle-orm";

process.env.LAB_PGLITE_DIR = resolve(".artifacts/catalog-ingest-test-pglite");

let db: typeof import("@/db").db;
let ensureSchema: typeof import("@/db").ensureSchema;
let catalogItems: typeof import("@/db/schema").catalogItems;
let storeItems: typeof import("./ingest").storeItems;
let getCatalog: typeof import("@/app/api/catalog/route").GET;

before(async () => {
  const [database, schema, ingest, catalogRoute] = await Promise.all([
    import("@/db"), import("@/db/schema"), import("./ingest"), import("@/app/api/catalog/route"),
  ]);
  db = database.db;
  ensureSchema = database.ensureSchema;
  catalogItems = schema.catalogItems;
  storeItems = ingest.storeItems;
  getCatalog = catalogRoute.GET;
});

test("table records diff by content and an empty complete snapshot removes stale rows", async () => {
  await ensureSchema();
  const repo = `test-${randomUUID()}`;
  const key = `${repo}:table:hex_bolt`;
  const item = {
    key,
    repo,
    kind: "table",
    itemId: "hex_bolt",
    name: "Hex bolt dimensions",
    category: null,
    meta: { cols: ["d", "P"], rows: 1 },
    data: { id: "hex_bolt", cols: ["d", "P"], rows: { M8: [8, 1.25] } },
  };

  try {
    const first = await storeItems(repo, "table", [item]);
    assert.deepEqual({ total: first.total, added: first.added, removed: first.removed, changed: first.changed }, {
      total: 1, added: 1, removed: 0, changed: 0,
    });
    assert.match(first.hash, /^[a-f0-9]{40}$/);
    const response = await getCatalog(new Request(`https://lab.example/api/catalog?kind=table&id=hex_bolt&repo=${encodeURIComponent(repo)}`));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).repo, repo);
    const wrongRepo = await getCatalog(new Request("https://lab.example/api/catalog?kind=table&id=hex_bolt&repo=not-this-repository"));
    assert.equal(wrongRepo.status, 404);
    const scopedList = await getCatalog(new Request(`https://lab.example/api/catalog?kind=table&repo=${encodeURIComponent(repo)}`));
    assert.deepEqual((await scopedList.json()).items.map((entry: { repo: string }) => entry.repo), [repo]);

    const same = await storeItems(repo, "table", [item]);
    assert.deepEqual({ total: same.total, added: same.added, removed: same.removed, changed: same.changed }, {
      total: 1, added: 0, removed: 0, changed: 0,
    });
    const edited = await storeItems(repo, "table", [{ ...item, data: { ...item.data, rows: { M8: [8, 1.5] } } }]);
    assert.equal(edited.changed, 1);

    const empty = await storeItems(repo, "table", []);
    assert.equal(empty.removed, 1);
    assert.equal(empty.total, 0);
    const remaining = await db.select().from(catalogItems).where(eq(catalogItems.repo, repo));
    assert.equal(remaining.length, 0);
  } finally {
    await db.delete(catalogItems).where(eq(catalogItems.repo, repo));
  }
});
