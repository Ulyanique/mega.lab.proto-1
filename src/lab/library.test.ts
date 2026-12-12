import assert from "node:assert/strict";
import test from "node:test";
import { getBody, onLibraryChange, refreshLists } from "./library";

function nextChange() {
  return new Promise<void>((resolve) => {
    const off = onLibraryChange(() => {
      off();
      resolve();
    });
  });
}

test("table bodies load only from the selected provider and refresh invalidates stale tables", async () => {
  const originalFetch = globalThis.fetch;
  let listRequests = 0;
  let bodyRequests = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input), "https://lab.example");
    assert.equal(url.searchParams.get("repo"), "parts.lab.proto-4");
    if (!url.searchParams.has("id")) {
      listRequests++;
      const items = listRequests === 1
        ? [{ key: "parts.lab.proto-4:table:hex_bolt", repo: "parts.lab.proto-4", itemId: "hex_bolt", name: "Bolts", category: null, meta: {} }]
        : [];
      return new Response(JSON.stringify({ items }), { status: 200, headers: { "content-type": "application/json" } });
    }
    bodyRequests++;
    return new Response(JSON.stringify({ data: { id: "hex_bolt", cols: ["d"], rows: { M3: [3] } } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const listed = nextChange();
    assert.equal(getBody("table", "hex_bolt", "parts.lab.proto-4"), undefined);
    await listed;
    const loaded = nextChange();
    assert.equal(getBody("table", "hex_bolt", "parts.lab.proto-4"), undefined);
    await loaded;
    assert.deepEqual(getBody("table", "hex_bolt", "parts.lab.proto-4"), { id: "hex_bolt", cols: ["d"], rows: { M3: [3] } });
    assert.equal(listRequests, 1);
    assert.equal(bodyRequests, 1);

    refreshLists();
    const refreshed = nextChange();
    assert.equal(getBody("table", "hex_bolt", "parts.lab.proto-4"), undefined);
    await refreshed;
    assert.equal(getBody("table", "hex_bolt", "parts.lab.proto-4"), null);
    assert.equal(listRequests, 2);
    assert.equal(bodyRequests, 1, "an absent table must not trigger an id lookup that returns 404");
  } finally {
    globalThis.fetch = originalFetch;
    refreshLists();
  }
});
