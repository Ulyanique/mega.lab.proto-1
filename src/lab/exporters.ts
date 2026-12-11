/**
 * Экспорт результатов лаборатории в обменные форматы — без DOM, без three.js.
 * mesh/1 → STL (бинарный) и OBJ, scene/1 → объединённый STL/OBJ.
 * Всё чистые функции: вход — данных графа, выход — байты/текст (удобно тестировать).
 */
import type { MeshData, SceneItem } from "./types";

const isMesh = (x: MeshData | null | undefined): x is MeshData => !!x && !!x.pos && !!x.idx;

function meshesOf(items: SceneItem[]): { mesh: MeshData; m: number[] }[] {
  const out: { mesh: MeshData; m: number[] }[] = [];
  for (const item of items) {
    if (item.kind === "mesh" && isMesh(item.mesh)) out.push({ mesh: item.mesh, m: item.m });
  }
  return out;
}

function applyMatrix(x: number, y: number, z: number, m: number[]): [number, number, number] {
  // column-major, как THREE.Matrix4
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}

function applyNormal(x: number, y: number, z: number, m: number[]): [number, number, number] {
  const nx = m[0] * x + m[4] * y + m[8] * z;
  const ny = m[1] * x + m[5] * y + m[9] * z;
  const nz = m[2] * x + m[6] * y + m[10] * z;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

function faceNormal(a: [number, number, number], b: [number, number, number], c: [number, number, number]): [number, number, number] {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export function triangleCount(mesh: MeshData | null | undefined): number {
  return isMesh(mesh) ? mesh.idx.length / 3 : 0;
}

export function sceneTriangleCount(items: SceneItem[]): number {
  return meshesOf(items).reduce((a, x) => a + triangleCount(x.mesh), 0);
}

/** Бинарный STL (80-байтный заголовок + треугольники по 50 байт). */
export function meshToSTL(mesh: MeshData, name = "mega-lab"): ArrayBuffer {
  const parts = [{ mesh, m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }];
  return partsToSTL(parts, name);
}

export function sceneToSTL(items: SceneItem[], name = "mega-lab"): ArrayBuffer {
  return partsToSTL(meshesOf(items), name);
}

function partsToSTL(parts: { mesh: MeshData; m: number[] }[], name: string): ArrayBuffer {
  const tris = parts.reduce((a, p) => a + triangleCount(p.mesh), 0);
  const buffer = new ArrayBuffer(84 + tris * 50);
  const view = new DataView(buffer);
  const header = `MEGA·LAB ${name}`.slice(0, 80);
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i) & 0x7f);
  view.setUint32(80, tris, true);

  let offset = 84;
  for (const { mesh, m } of parts) {
    const pos = mesh.pos;
    for (let i = 0; i < mesh.idx.length; i += 3) {
      const ia = mesh.idx[i] * 3, ib = mesh.idx[i + 1] * 3, ic = mesh.idx[i + 2] * 3;
      const a = applyMatrix(pos[ia], pos[ia + 1], pos[ia + 2], m);
      const b = applyMatrix(pos[ib], pos[ib + 1], pos[ib + 2], m);
      const c = applyMatrix(pos[ic], pos[ic + 1], pos[ic + 2], m);
      const n = faceNormal(a, b, c);
      for (const v of [n, a, b, c]) {
        view.setFloat32(offset, v[0], true);
        view.setFloat32(offset + 4, v[1], true);
        view.setFloat32(offset + 8, v[2], true);
        offset += 12;
      }
      view.setUint16(offset, 0, true);
      offset += 2;
    }
  }
  return buffer;
}

export function meshToOBJ(mesh: MeshData, name = "mega-lab"): string {
  const parts = [{ mesh, m: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] }];
  return partsToOBJ(parts, name, true);
}

export function sceneToOBJ(items: SceneItem[], name = "mega-lab"): string {
  return partsToOBJ(meshesOf(items), name, meshesOf(items).length > 1);
}

function partsToOBJ(parts: { mesh: MeshData; m: number[] }[], name: string, groups: boolean): string {
  const out: string[] = [
    "# MEGA·LAB — экспорт сцены",
    `# ${new Date().toISOString()}`,
    `o ${safeName(name)}`,
  ];
  let vertexBase = 0;
  for (const { mesh, m } of parts) {
    const n = mesh.pos.length / 3;
    for (let i = 0; i < n; i++) {
      const [x, y, z] = applyMatrix(mesh.pos[i * 3], mesh.pos[i * 3 + 1], mesh.pos[i * 3 + 2], m);
      out.push(`v ${fmt(x)} ${fmt(y)} ${fmt(z)}`);
    }
    if (mesh.nor?.length) {
      for (let i = 0; i < n; i++) {
        const [x, y, z] = applyNormal(mesh.nor[i * 3], mesh.nor[i * 3 + 1], mesh.nor[i * 3 + 2], m);
        out.push(`vn ${fmt(x)} ${fmt(y)} ${fmt(z)}`);
      }
    }
    const hasUv = !!mesh.uv?.length;
    if (hasUv) {
      for (let i = 0; i < n; i++) out.push(`vt ${fmt(mesh.uv[i * 2])} ${fmt(mesh.uv[i * 2 + 1])}`);
    }
    if (groups) out.push(`g ${safeName(mesh.name || name)}`);
    const hasNor = !!mesh.nor?.length;
    for (let i = 0; i < mesh.idx.length; i += 3) {
      const f = [0, 1, 2].map((k) => {
        const v = vertexBase + mesh.idx[i + k] + 1;
        // v/vt/vn — индексы совпадают, т.к. буферы одной длины
        const uv = hasUv ? v : "";
        return hasNor ? `${v}/${uv}/${v}` : uv ? `${v}/${uv}` : `${v}`;
      });
      out.push(`f ${f.join(" ")}`);
    }
    vertexBase += n;
  }
  return out.join("\n") + "\n";
}

function fmt(n: number): string {
  return Number.isFinite(n) ? (Math.round(n * 1e5) / 1e5).toString() : "0";
}

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "c", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/**
 * Имя файла: кириллица транслитерируется, остальное чистится.
 * Браузеры и часть ОС теряют имена с не-ASCII, поэтому наружу отдаём латиницу.
 */
function safeName(s: string): string {
  const latin = s
    .toLowerCase()
    .replace(/[а-яёъь]/g, (ch) => TRANSLIT[ch] ?? ch)
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return latin || "mega-lab";
}

/** Имя файла с расширением; базовое имя чистится от пробелов и спецсимволов. */
export function exportFileName(name: string, ext: string): string {
  return `${safeName(name || "mega-lab")}.${ext}`;
}
