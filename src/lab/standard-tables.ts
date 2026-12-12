import type { PartStandardOverrides } from "./parts";

export type TableBodyLoader = (id: string) => unknown;

export type PartStandardResult =
  | { status: "not-applicable" }
  | { status: "pending"; tableId: string }
  | { status: "missing"; tableId: string }
  | { status: "invalid"; tableId: string }
  | { status: "ready"; tableId: string; overrides: PartStandardOverrides };

const TABLES: Record<number, { id: string; columns: string[]; map: Record<string, string> }> = {
  0: { id: "hex_bolt", columns: ["d", "P", "s_iso", "k"], map: { d: "d", P: "P", s_iso: "s", k: "k" } },
  1: { id: "hex_bolt", columns: ["d", "P", "s_iso", "k"], map: { d: "d", P: "P", s_iso: "s", k: "k" } },
  2: { id: "hex_nut", columns: ["d", "P", "s_iso", "m_iso"], map: { d: "d", P: "P", s_iso: "s", m_iso: "m" } },
  3: { id: "washers", columns: ["d1", "d2", "h"], map: { d1: "w0", d2: "w1", h: "w2" } },
  4: { id: "socket_head", columns: ["d", "P", "dk", "k", "s"], map: { d: "d", P: "P", dk: "dk", k: "ks", s: "sk" } },
  5: { id: "dgbb", columns: ["d", "D", "B"], map: { d: "bearing.d", D: "bearing.D", B: "bearing.B" } },
  9: { id: "dowel_pin", columns: ["d", "c", "lmin", "lmax"], map: {
    d: "dowelPin.d", c: "dowelPin.chamfer", lmin: "dowelPin.minLength", lmax: "dowelPin.maxLength",
  } },
  10: { id: "key_parallel", columns: ["b", "h", "c", "dmin", "dmax", "t1", "t2", "lmin", "lmax"], map: {
    b: "keyParallel.b", h: "keyParallel.h", c: "keyParallel.chamfer", dmin: "keyParallel.dmin", dmax: "keyParallel.dmax",
    t1: "keyParallel.t1", t2: "keyParallel.t2", lmin: "keyParallel.minLength", lmax: "keyParallel.maxLength",
  } },
  11: { id: "thrust_ball", columns: ["d", "D", "T", "rs"], map: {
    d: "thrustBearing.d", D: "thrustBearing.D", T: "thrustBearing.T", rs: "thrustBearing.rs",
  } },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tableRow(raw: unknown, key: string, columns: readonly string[]): Record<string, number> | null {
  if (!isRecord(raw) || !Array.isArray(raw.cols) || !isRecord(raw.rows)) return null;
  const cols = raw.cols;
  if (cols.length > 64 || cols.some((col) => typeof col !== "string") || new Set(cols).size !== cols.length) return null;
  const values = raw.rows[key];
  if (!Array.isArray(values) || values.length !== cols.length || values.length > 64) return null;

  const result: Record<string, number> = {};
  for (const column of columns) {
    const index = cols.indexOf(column);
    const value = values[index];
    const min = column === "P" ? 0.2 : 0.1;
    const max = column === "P" ? 10 : 500;
    if (index < 0 || typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) return null;
    result[column] = value;
  }
  return result;
}

function consistent(family: number, overrides: PartStandardOverrides): boolean {
  const size = overrides.size;
  if (family === 0 || family === 1) return !!size && size.d !== undefined && size.P !== undefined && size.s !== undefined && size.k !== undefined && size.s > size.d;
  if (family === 2) return !!size && size.d !== undefined && size.P !== undefined && size.s !== undefined && size.m !== undefined && size.s > size.d;
  if (family === 3) return !!size?.w && size.w[0] < size.w[1];
  if (family === 4) return !!size && size.d !== undefined && size.P !== undefined && size.dk !== undefined && size.ks !== undefined && size.sk !== undefined && size.dk > size.d && size.sk < size.dk;
  if (family === 5) return !!overrides.bearing && overrides.bearing.d < overrides.bearing.D;
  if (family === 9) return !!overrides.dowelPin && overrides.dowelPin.minLength <= overrides.dowelPin.maxLength;
  if (family === 10) return !!overrides.keyParallel && overrides.keyParallel.dmin <= overrides.keyParallel.dmax && overrides.keyParallel.minLength <= overrides.keyParallel.maxLength;
  if (family === 11) return !!overrides.thrustBearing && overrides.thrustBearing.d < overrides.thrustBearing.D && overrides.thrustBearing.T > 0;
  return true;
}

/** Resolve one catalog-backed set of dimensions using only bounded, validated numeric table cells. */
export function partStandardsFromTable(family: number, rowKey: string, load: TableBodyLoader): PartStandardResult {
  const spec = TABLES[family];
  if (!spec) return { status: "not-applicable" };
  const body = load(spec.id);
  if (body === undefined) return { status: "pending", tableId: spec.id };
  if (body === null) return { status: "missing", tableId: spec.id };
  const row = tableRow(body, rowKey, spec.columns);
  if (!row) return { status: "invalid", tableId: spec.id };

  const overrides: PartStandardOverrides = {};
  for (const [column, target] of Object.entries(spec.map)) {
    const value = row[column];
    if (target.startsWith("bearing.")) {
      overrides.bearing ??= { n: rowKey, d: 0, D: 0, B: 0 };
      overrides.bearing[target.slice("bearing.".length) as "d" | "D" | "B"] = value;
    } else if (target.startsWith("dowelPin.")) {
      overrides.dowelPin ??= { d: 0, chamfer: 0, minLength: 0, maxLength: 0 };
      overrides.dowelPin[target.slice("dowelPin.".length) as "d" | "chamfer" | "minLength" | "maxLength"] = value;
    } else if (target.startsWith("keyParallel.")) {
      overrides.keyParallel ??= { b: 0, h: 0, chamfer: 0, dmin: 0, dmax: 0, t1: 0, t2: 0, minLength: 0, maxLength: 0 };
      overrides.keyParallel[target.slice("keyParallel.".length) as "b" | "h" | "chamfer" | "dmin" | "dmax" | "t1" | "t2" | "minLength" | "maxLength"] = value;
    } else if (target.startsWith("thrustBearing.")) {
      overrides.thrustBearing ??= { n: rowKey, d: 0, D: 0, T: 0, rs: 0 };
      overrides.thrustBearing[target.slice("thrustBearing.".length) as "d" | "D" | "T" | "rs"] = value;
    } else if (target.startsWith("w")) {
      overrides.size ??= {};
      const tuple = [...(overrides.size.w ?? [0, 0, 0])] as [number, number, number];
      tuple[Number(target.slice(1))] = value;
      overrides.size.w = tuple;
    } else {
      overrides.size ??= {};
      (overrides.size as Record<string, number>)[target] = value;
    }
  }
  if (!consistent(family, overrides)) return { status: "invalid", tableId: spec.id };
  return { status: "ready", tableId: spec.id, overrides };
}
