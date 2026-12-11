/**
 * Классификатор репозиториев: по имени/описанию определяет роль в лаборатории
 * и какие совместимые контракты (capabilities) репозиторий может поставлять.
 */
export type Kind =
  | "parts"
  | "materials"
  | "fx"
  | "worlds"
  | "scenes"
  | "cinematic"
  | "tools"
  | "image"
  | "render"
  | "game"
  | "labs"
  | "other"
  | "offtopic";

export interface Classified {
  kind: Kind;
  capabilities: string[];
  family: string;
  iteration: number | null;
}

interface Rule {
  kind: Kind;
  test: (name: string, desc: string) => boolean;
  capabilities: string[];
}

const rules: Rule[] = [
  { kind: "parts", test: (n) => /^parts\.lab/.test(n), capabilities: ["part/1", "mesh/1"] },
  { kind: "materials", test: (n) => /^mat\.lab/.test(n), capabilities: ["material/1", "tex/1"] },
  { kind: "fx", test: (n) => /^fx\.lab/.test(n), capabilities: ["fx/1", "graph/1"] },
  { kind: "cinematic", test: (n) => /^(cinematic\.lab|circle\.anima)/.test(n), capabilities: ["scene/1", "timeline/1"] },
  { kind: "game", test: (n) => /\.game\./.test(n), capabilities: ["game/1", "world/1"] },
  { kind: "labs", test: (n) => /^(organ|mindmap|archon)\.lab|^labs\.hub/.test(n), capabilities: ["graph/1"] },
  {
    kind: "worlds",
    test: (n, d) =>
      /planet|procedural-worlds|tiny-planet|tidewater|world/.test(n) || /procedural(ly)? generated world|planet|terrain/.test(d),
    capabilities: ["world/1", "scene/1"],
  },
  {
    kind: "render",
    test: (n, d) => /solstice|spark|vork|open-water/.test(n) || /nanite|lumen|gaussian|renderer|ocean/.test(d),
    capabilities: ["render/1", "fx/1"],
  },
  {
    kind: "image",
    test: (n, d) => /lumen-ps|code-painter|fishdraw/.test(n) || /texture maps|painted in code/.test(d),
    capabilities: ["tex/1"],
  },
  {
    kind: "scenes",
    test: (n, d) =>
      /golden-line|abyssal|walking-block|thousand-peaks|halo|napali|shanshui|anchor/.test(n) ||
      /rendered entirely in code|made in code|everything is generated|entirely in code/.test(d),
    capabilities: ["scene/1", "fx/1"],
  },
  {
    kind: "tools",
    test: (n, d) => /craft$|^artcraft|sculptforge|raspberry/.test(n) || /pure rust/.test(d),
    capabilities: ["app/1"],
  },
  { kind: "offtopic", test: (n) => /^(register|yoinks|pythonmanager)$/.test(n), capabilities: [] },
];

export function classify(name: string, description: string | null): Classified {
  const n = name.toLowerCase();
  const d = (description ?? "").toLowerCase();
  const m = /^(.*?)\.proto-(\d+)$/.exec(n);
  const family = m ? m[1] : n;
  const iteration = m ? Number(m[2]) : null;
  for (const r of rules) {
    if (r.test(n, d)) return { kind: r.kind, capabilities: r.capabilities, family, iteration };
  }
  return { kind: "other", capabilities: [], family, iteration };
}

export function detectStack(
  language: string | null,
  description: string | null,
  pkg: Record<string, unknown> | null,
  hasCargo: boolean,
  cargoText: string | null,
): string[] {
  const s = new Set<string>();
  if (language) s.add(language.toLowerCase());
  const d = (description ?? "").toLowerCase();
  if (/webgpu/.test(d)) s.add("webgpu");
  if (/webgl2?/.test(d)) s.add("webgl");
  if (/three\.?js/.test(d)) s.add("three");
  if (/blender/.test(d)) s.add("blender");
  if (/python/.test(d)) s.add("python");
  if (pkg) {
    const deps = {
      ...((pkg.dependencies as Record<string, string>) ?? {}),
      ...((pkg.devDependencies as Record<string, string>) ?? {}),
    };
    for (const k of Object.keys(deps)) {
      if (k === "three") s.add("three");
      else if (k === "react") s.add("react");
      else if (k === "vite") s.add("vite");
      else if (k === "next") s.add("next");
      else if (k === "zustand") s.add("zustand");
      else if (k === "typescript") s.add("ts");
      else if (k === "@react-three/fiber") s.add("r3f");
      else if (k === "tailwindcss") s.add("tailwind");
    }
  }
  if (hasCargo) {
    s.add("rust");
    if (cargoText && /wgpu/.test(cargoText)) s.add("wgpu");
    if (cargoText && /bevy/.test(cargoText)) s.add("bevy");
  }
  return [...s].slice(0, 8);
}
