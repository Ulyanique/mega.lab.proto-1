import assert from "node:assert/strict";
import test from "node:test";
import seed from "../lib/registry/seed.json";
import { buildPart } from "./parts";
import { partStandardsFromTable } from "./standard-tables";

const tables: Record<string, unknown> = {
  hex_bolt: { cols: ["d", "P", "s_iso", "k"], rows: { M8: [8, 1.25, 13, 5.3] } },
  hex_nut: { cols: ["d", "P", "s_iso", "m_iso"], rows: { M8: [8, 1.25, 13, 6.8] } },
  washers: { cols: ["d1", "d2", "h"], rows: { M8: [8.4, 16, 1.6] } },
  socket_head: { cols: ["d", "P", "dk", "k", "s"], rows: { M8: [8, 1.25, 13, 8, 6] } },
  dgbb: { cols: ["d", "D", "B"], rows: { "6204": [20, 47, 14] } },
  dowel_pin: { cols: ["d", "c", "lmin", "lmax"], rows: { "6": [6, 1.2, 12, 60] } },
  key_parallel: { cols: ["b", "h", "c", "dmin", "dmax", "t1", "t2", "lmin", "lmax"], rows: { "8×7": [8, 7, 0.3, 22, 30, 4, 3.3, 18, 90] } },
  thrust_ball: { cols: ["d", "D", "T", "rs"], rows: { "51104": [20, 35, 10, 0.3] } },
};

test("part dimensions map validated standard table rows to the native part generator", () => {
  const load = (id: string) => tables[id];
  assert.deepEqual(partStandardsFromTable(0, "M8", load), {
    status: "ready", tableId: "hex_bolt", overrides: { size: { d: 8, P: 1.25, s: 13, k: 5.3 } },
  });
  assert.deepEqual(partStandardsFromTable(1, "M8", load), {
    status: "ready", tableId: "hex_bolt", overrides: { size: { d: 8, P: 1.25, s: 13, k: 5.3 } },
  });
  assert.deepEqual(partStandardsFromTable(2, "M8", load), {
    status: "ready", tableId: "hex_nut", overrides: { size: { d: 8, P: 1.25, s: 13, m: 6.8 } },
  });
  assert.deepEqual(partStandardsFromTable(3, "M8", load), {
    status: "ready", tableId: "washers", overrides: { size: { w: [8.4, 16, 1.6] } },
  });
  assert.deepEqual(partStandardsFromTable(4, "M8", load), {
    status: "ready", tableId: "socket_head", overrides: { size: { d: 8, P: 1.25, dk: 13, ks: 8, sk: 6 } },
  });
  assert.deepEqual(partStandardsFromTable(5, "6204", load), {
    status: "ready", tableId: "dgbb", overrides: { bearing: { n: "6204", d: 20, D: 47, B: 14 } },
  });
  assert.deepEqual(partStandardsFromTable(9, "6", load), {
    status: "ready", tableId: "dowel_pin", overrides: { dowelPin: { d: 6, chamfer: 1.2, minLength: 12, maxLength: 60 } },
  });
  assert.deepEqual(partStandardsFromTable(10, "8×7", load), {
    status: "ready", tableId: "key_parallel", overrides: {
      keyParallel: { b: 8, h: 7, chamfer: 0.3, dmin: 22, dmax: 30, t1: 4, t2: 3.3, minLength: 18, maxLength: 90 },
    },
  });
  assert.deepEqual(partStandardsFromTable(11, "51104", load), {
    status: "ready", tableId: "thrust_ball", overrides: { thrustBearing: { n: "51104", d: 20, D: 35, T: 10, rs: 0.3 } },
  });
});

test("checked-in standard tables feed real catalog dimensions into native meshes", () => {
  const items = seed.items as { repo: string; kind: string; itemId: string; data: unknown }[];
  const tableById = new Map(items.filter((item) => item.repo === "parts.lab.proto-4" && item.kind === "table").map((item) => [item.itemId, item.data]));
  const read = (id: string) => tableById.get(id) ?? null;
  const bolt = partStandardsFromTable(0, "M8", read);
  assert.equal(bolt.status, "ready");
  if (bolt.status !== "ready") return;
  assert.equal(bolt.overrides.size?.d, 8);
  assert.equal(bolt.overrides.size?.P, 1.25);
  assert.equal(bolt.overrides.size?.s, 13);
  const mesh = buildPart({ family: 0, size: 4, length: 40, bearing: 0, teeth: 24, module: 3, width: 8 }, bolt.overrides);
  assert.ok(mesh.pos.length > 0);
  assert.ok([...mesh.pos].every(Number.isFinite));

  const bearing = partStandardsFromTable(5, "6204", read);
  assert.equal(bearing.status, "ready");
  if (bearing.status !== "ready") return;
  assert.deepEqual(bearing.overrides.bearing, { n: "6204", d: 20, D: 47, B: 14 });
  const bearingMesh = buildPart({ family: 5, size: 0, length: 40, bearing: 0, teeth: 24, module: 3, width: 8 }, bearing.overrides);
  assert.ok(bearingMesh.pos.length > 0);
  assert.ok([...bearingMesh.pos].every(Number.isFinite));

  const pin = partStandardsFromTable(9, "6", read);
  assert.equal(pin.status, "ready");
  if (pin.status !== "ready") return;
  assert.deepEqual(pin.overrides.dowelPin, { d: 6, chamfer: 1.2, minLength: 12, maxLength: 60 });
  const pinMesh = buildPart({ family: 9, size: 3, length: 40, bearing: 0, teeth: 24, module: 3, width: 8 }, pin.overrides);
  assert.match(String(pinMesh.name), /Ø6×40/);
  assert.ok([...pinMesh.pos].every(Number.isFinite));

  const key = partStandardsFromTable(10, "8×7", read);
  assert.equal(key.status, "ready");
  if (key.status !== "ready") return;
  assert.deepEqual(key.overrides.keyParallel, { b: 8, h: 7, chamfer: 0.3, dmin: 22, dmax: 30, t1: 4, t2: 3.3, minLength: 18, maxLength: 90 });
  const keyMesh = buildPart({ family: 10, size: 5, length: 40, bearing: 0, teeth: 24, module: 3, width: 8 }, key.overrides);
  assert.match(String(keyMesh.name), /ISO 773 8×7×40/);
  assert.ok([...keyMesh.pos].every(Number.isFinite));

  const thrust = partStandardsFromTable(11, "51104", read);
  assert.equal(thrust.status, "ready");
  if (thrust.status !== "ready") return;
  assert.deepEqual(thrust.overrides.thrustBearing, { n: "51104", d: 20, D: 35, T: 10, rs: 0.3 });
  const thrustMesh = buildPart({ family: 11, size: 0, length: 40, bearing: 4, teeth: 24, module: 3, width: 8 }, thrust.overrides);
  assert.match(String(thrustMesh.name), /ISO 104 51104/);
  assert.ok([...thrustMesh.pos].every(Number.isFinite));
});

test("table lookup exposes loading, absent, invalid, and unsupported cases without trusting bad values", () => {
  assert.deepEqual(partStandardsFromTable(0, "M8", () => undefined), { status: "pending", tableId: "hex_bolt" });
  assert.deepEqual(partStandardsFromTable(0, "M8", () => null), { status: "missing", tableId: "hex_bolt" });
  assert.deepEqual(partStandardsFromTable(0, "M8", () => ({ cols: ["d", "P", "s_iso", "k"], rows: { M8: [8, 1.25, Infinity, 5.3] } })), {
    status: "invalid", tableId: "hex_bolt",
  });
  assert.deepEqual(partStandardsFromTable(0, "M8", () => ({ cols: ["d", "P", "s_iso", "k"], rows: { M8: [8, 0.000001, 13, 5.3] } })), {
    status: "invalid", tableId: "hex_bolt",
  });
  assert.deepEqual(partStandardsFromTable(9, "6", () => ({ cols: ["d", "c", "lmin", "lmax"], rows: { "6": [6, 0.3, 60, 12] } })), {
    status: "invalid", tableId: "dowel_pin",
  });
  assert.deepEqual(partStandardsFromTable(10, "8×7", () => ({
    cols: ["b", "h", "c", "dmin", "dmax", "t1", "t2", "lmin", "lmax"],
    rows: { "8×7": [8, 7, 0.3, 22, 30, 4, 3.3, 90, 18] },
  })), { status: "invalid", tableId: "key_parallel" });
  assert.deepEqual(partStandardsFromTable(7, "M8", () => null), { status: "not-applicable" });
});
