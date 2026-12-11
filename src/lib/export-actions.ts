"use client";
/**
 * Экспорт результатов лаборатории в файлы. Связывает чистые преобразователи
 * (`lab/exporters`), three.js (только glTF) и скачивание в браузере.
 * UI-панели вызывают одну функцию и показывают `message`.
 */
import {
  exportFileName,
  meshToOBJ,
  meshToSTL,
  sceneToOBJ,
  sceneToSTL,
  sceneTriangleCount,
  triangleCount,
} from "@/lab/exporters";
import type { MeshData, SceneItem, Value } from "@/lab/types";
import { downloadBytes, downloadText } from "./download";

export type ExportFormat = "stl" | "obj" | "gltf";

export interface ExportResult {
  ok: boolean;
  message: string;
}

const isMesh = (v: Value | undefined): v is MeshData =>
  !!v && typeof v === "object" && !Array.isArray(v) && "pos" in v && "idx" in v;
const isScene = (v: Value | undefined): v is SceneItem[] => Array.isArray(v);

/** Можно ли что-то скачать из результата узла. */
export function supportsExport(value: Value | undefined): boolean {
  return isMesh(value) || (isScene(value) && value.some((i) => i.kind === "mesh"));
}

export function trianglesOf(value: Value | undefined): number {
  if (isMesh(value)) return triangleCount(value);
  if (isScene(value)) return sceneTriangleCount(value);
  return 0;
}

/** STL/OBJ из результата узла (mesh/1 или scene/1). */
export function exportValue(value: Value | undefined, name: string, format: "stl" | "obj"): ExportResult {
  if (!supportsExport(value)) return { ok: false, message: "Нечего экспортировать: выберите меш или сцену" };
  const tris = trianglesOf(value);
  const label = `${name} · ${tris.toLocaleString("ru")} △`;

  if (format === "stl") {
    const bytes = isMesh(value) ? meshToSTL(value, name) : sceneToSTL(value as SceneItem[], name);
    const filename = exportFileName(name, "stl");
    downloadBytes(filename, bytes, "model/stl");
    return { ok: true, message: `Скачано: ${filename} · ${label}` };
  }
  const text = isMesh(value) ? meshToOBJ(value, name) : sceneToOBJ(value as SceneItem[], name);
  const filename = exportFileName(name, "obj");
  downloadText(filename, text, "model/obj");
  return { ok: true, message: `Скачано: ${filename} · ${label}` };
}

/**
 * glTF (GLB) из построенной three.js-сцены. Клонируем дерево и убираем то,
 * что glTF не умеет: частицы эффектов, спрайты, линии.
 */
export async function exportGLTF(source: unknown, name: string): Promise<ExportResult> {
  try {
    const THREE = await import("three");
    const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
    const root = source as InstanceType<typeof THREE.Object3D> | null;
    if (!root || !("isObject3D" in root)) return { ok: false, message: "Нет построенной сцены для glTF" };

    const clone = root.clone(true);
    const drop: InstanceType<typeof THREE.Object3D>[] = [];
    clone.traverse((o) => {
      const any = o as unknown as { isPoints?: boolean; isSprite?: boolean; isLine?: boolean };
      if (any.isPoints || any.isSprite || any.isLine) drop.push(o as InstanceType<typeof THREE.Object3D>);
    });
    for (const o of drop) o.parent?.remove(o);

    const exporter = new GLTFExporter();
    const binary = (await exporter.parseAsync(clone, { binary: true })) as ArrayBuffer;
    const filename = exportFileName(name, "glb");
    downloadBytes(filename, binary, "model/gltf-binary");
    return { ok: true, message: `Скачано: ${filename} · ${Math.round(binary.byteLength / 1024)} КБ` };
  } catch (e) {
    return { ok: false, message: `glTF не удался: ${e instanceof Error ? e.message : String(e)}` };
  }
}
