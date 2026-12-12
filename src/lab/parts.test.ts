import assert from "node:assert/strict";
import test from "node:test";
import { buildPart, buildPrimitive, heightMesh, nativeFamilyFor, PART_FAMILIES } from "./parts";
import type { MeshData } from "./types";

function assertValidMesh(mesh: MeshData) {
  const vertices = mesh.pos.length / 3;
  assert.ok(vertices > 0, `${mesh.name}: expected vertices`);
  assert.equal(mesh.pos.length % 3, 0, `${mesh.name}: position triples`);
  assert.equal(mesh.nor.length, mesh.pos.length, `${mesh.name}: one normal per vertex`);
  assert.equal(mesh.uv.length, vertices * 2, `${mesh.name}: one UV pair per vertex`);
  assert.equal(mesh.idx.length % 3, 0, `${mesh.name}: triangle indices`);
  assert.ok([...mesh.pos, ...mesh.nor, ...mesh.uv].every(Number.isFinite), `${mesh.name}: finite attributes`);
  assert.ok(mesh.idx.every((index) => index < vertices), `${mesh.name}: index in range`);
}

test("native provider matching distinguishes exact and approximate ISO families", () => {
  assert.deepEqual(nativeFamilyFor("catalog/iso4014"), { family: 0, exact: true });
  assert.deepEqual(nativeFamilyFor("iso4035"), { family: 2, exact: false });
  assert.deepEqual(nativeFamilyFor("dgbb"), { family: 5, exact: true });
  assert.deepEqual(nativeFamilyFor("bearing_dgbb"), { family: 5, exact: true });
  assert.deepEqual(nativeFamilyFor("dowel_pin"), { family: 9, exact: true });
  assert.deepEqual(nativeFamilyFor("ISO2338-pin"), { family: 9, exact: true });
  assert.deepEqual(nativeFamilyFor("iso773"), { family: 10, exact: true });
  assert.deepEqual(nativeFamilyFor("bearing_thrust"), { family: 11, exact: true });
  assert.equal(nativeFamilyFor("dgbb_inner_ring"), null);
  assert.equal(nativeFamilyFor("unknown-widget"), null);
});

test("every native part family produces a finite indexed mesh", () => {
  assert.equal(PART_FAMILIES.length, 12);
  for (let family = 0; family < PART_FAMILIES.length; family++) {
    const mesh = buildPart({ family, size: 0, length: 12, bearing: 0, teeth: 12, module: 0, width: 5 });
    assertValidMesh(mesh);
  }
});

test("catalog dimension overrides are consumed by native bolt and bearing generators", () => {
  const params = { family: 0, size: 3, length: 20, bearing: 0, teeth: 12, module: 0, width: 5 };
  const builtInBolt = buildPart(params);
  const catalogBolt = buildPart(params, { size: { d: 9, P: 1.5, s: 18, k: 7 } });
  assert.notDeepEqual(catalogBolt.pos, builtInBolt.pos);
  assertValidMesh(catalogBolt);

  const bearingParams = { ...params, family: 5, bearing: 0 };
  const builtInBearing = buildPart(bearingParams);
  const catalogBearing = buildPart(bearingParams, { bearing: { n: "custom", d: 18, D: 40, B: 11 } });
  assert.notDeepEqual(catalogBearing.pos, builtInBearing.pos);
  assertValidMesh(catalogBearing);

  const pin = buildPart({ ...params, family: 9, size: 3, length: 5 }, {
    dowelPin: { d: 6, chamfer: 0.3, minLength: 12, maxLength: 60 },
  });
  assert.match(String(pin.name), /Ø6×12/);
  assert.equal(Math.min(...Array.from({ length: pin.pos.length / 3 }, (_, i) => pin.pos[i * 3 + 1])), 0);
  assert.equal(Math.max(...Array.from({ length: pin.pos.length / 3 }, (_, i) => pin.pos[i * 3 + 1])), 12);
  assertValidMesh(pin);

  const key = buildPart({ ...params, family: 10, size: 5, length: 4 }, {
    keyParallel: { b: 8, h: 7, chamfer: 0.3, dmin: 22, dmax: 30, t1: 4, t2: 3.3, minLength: 18, maxLength: 90 },
  });
  assert.match(String(key.name), /ISO 773 8×7×18/);
  assert.equal(Math.min(...Array.from({ length: key.pos.length / 3 }, (_, i) => key.pos[i * 3 + 1])), 0);
  assert.equal(Math.max(...Array.from({ length: key.pos.length / 3 }, (_, i) => key.pos[i * 3 + 1])), 18);
  assertValidMesh(key);

  const thrust = buildPart({ ...params, family: 11 }, { thrustBearing: { n: "51104", d: 20, D: 35, T: 10, rs: 0.3 } });
  assert.match(String(thrust.name), /ISO 104 51104/);
  assertValidMesh(thrust);
});

test("primitive meshes and height grids satisfy mesh/1 buffer invariants", () => {
  for (let kind = 0; kind < 6; kind++) assertValidMesh(buildPrimitive(kind, 2, 3, 4));

  const grid = heightMesh((u, v) => u + v, 2, 10, 2);
  assertValidMesh(grid);
  assert.equal(grid.pos.length / 3, 9);
  assert.equal(grid.idx.length, 24);
  assert.equal(grid.pos[1], 0);
  assert.equal(grid.pos[(2 * 3 + 2) * 3 + 1], 20);
});
