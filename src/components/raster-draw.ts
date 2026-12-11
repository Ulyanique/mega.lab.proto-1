import { toRGBA8 } from "@/lab/raster";
import type { Raster } from "@/lab/types";

const cache = new WeakMap<Raster, Map<string, HTMLCanvasElement>>();

/** Растр → canvas (кэшируется). mode: rgb | r (канал) */
export function rasterCanvas(r: Raster, mode: "rgb" | "r" = "rgb"): HTMLCanvasElement {
  let per = cache.get(r);
  if (!per) cache.set(r, (per = new Map()));
  let c = per.get(mode);
  if (!c) {
    c = document.createElement("canvas");
    c.width = r.w;
    c.height = r.h;
    const ctx = c.getContext("2d")!;
    const id = ctx.createImageData(r.w, r.h);
    id.data.set(toRGBA8(r, mode));
    ctx.putImageData(id, 0, 0);
    per.set(mode, c);
  }
  return c;
}
