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

/** Bump to trigger one safe manifest re-scan of existing repositories. */
export const CLASSIFICATION_VERSION = 3;

interface ManifestRule {
  kind: Kind;
  capabilities: string[];
  keywords: string[];
  scripts: RegExp[];
  phrases: RegExp[];
  dependencies?: RegExp[];
  sourcePatterns?: RegExp[];
}

const manifestRules: ManifestRule[] = [
  { kind: "parts", capabilities: ["part/1", "mesh/1"], keywords: ["parts-catalog", "cad-parts", "mechanical-parts"], scripts: [/^(?:catalog|parts|cad):(?:build|export|validate|sync)$/], phrases: [/\b(?:parts? catalog|cad parts?|mechanical parts?)\b/i], sourcePatterns: [/(?:^|\/)catalog\/parts(?:\/|$)/i, /(?:^|\/)cad[-_.]?parts?(?:\/|$)/i] },
  { kind: "materials", capabilities: ["material/1", "tex/1"], keywords: ["procedural-material", "procedural-materials", "procmat", "material-graph"], scripts: [/^(?:material|materials|procmat):(?:build|export|bake|validate)$/], phrases: [/\b(?:procmat|procedural materials?|material graph library)\b/i], dependencies: [/^(?:procmat|matgraph|material-graph)$/i], sourcePatterns: [/procmat/i, /material[-/_. ]?(?:graph|library|engine)/i] },
  { kind: "fx", capabilities: ["fx/1", "graph/1"], keywords: ["fx-graph", "particle-system", "visual-effects"], scripts: [/^(?:fx|effects):(?:build|export|validate)$/], phrases: [/\b(?:fx graph|particle effects? engine|visual effects? graph)\b/i], dependencies: [/^(?:fxlab|fx-graph|particle-engine)$/i], sourcePatterns: [/fxlab|fx[-/_. ]?graph/i, /particle[-/_. ]?engine/i, /engine\/(?:presets|particles)/i] },
  { kind: "worlds", capabilities: ["world/1", "scene/1"], keywords: ["procedural-world", "planet-generator", "terrain-generator"], scripts: [/^(?:world|planet|terrain):(?:build|export|generate|validate)$/], phrases: [/\b(?:procedural worlds?|planet generator|terrain generator)\b/i], dependencies: [/^(?:procedural-world|planet-engine)$/i], sourcePatterns: [/procedural[-/_. ]?world/i, /planet(?:s)?\/(?:generator|terrain)/i, /terrain\/(?:generator|world)/i] },
  { kind: "cinematic", capabilities: ["scene/1", "timeline/1"], keywords: ["cinematic", "timeline-editor"], scripts: [/^(?:timeline|cinematic):(?:build|export|render)$/], phrases: [/\b(?:cinematic|timeline editor)\b/i], sourcePatterns: [/cinematic/i, /timeline\/(?:editor|sequencer)/i] },
  { kind: "render", capabilities: ["render/1", "fx/1"], keywords: ["webgpu-renderer", "raytracer", "render-engine"], scripts: [/^(?:render|renderer):(?:build|export|test)$/], phrases: [/\b(?:webgpu renderer|ray tracer|render engine)\b/i], sourcePatterns: [/webgpu|wgpu/i, /renderer\/(?:webgpu|ray|pipeline)/i, /ray[-/_. ]?trac/i] },
  { kind: "image", capabilities: ["tex/1"], keywords: ["image-editor", "texture-painter"], scripts: [/^(?:image|texture):(?:build|export|paint)$/], phrases: [/\b(?:image editor|texture painter|image painting)\b/i], sourcePatterns: [/texture[-/_. ]?painter/i, /image[-/_. ]?editor/i, /raster[-/_. ]?draw/i] },
  { kind: "scenes", capabilities: ["scene/1", "fx/1"], keywords: ["generative-art", "procedural-scene"], scripts: [/^(?:scene|scenes):(?:build|export|render)$/], phrases: [/\b(?:generative art|procedural scene generator)\b/i], sourcePatterns: [/generative[-/_. ]?art/i, /scene[-/_. ]?builder/i] },
  { kind: "tools", capabilities: ["app/1"], keywords: ["cli-tool", "developer-tool"], scripts: [/^(?:cli|tool):(?:build|install|run)$/], phrases: [/\b(?:developer tool|command[- ]line tool|cli tool)\b/i], sourcePatterns: [/command[-/_. ]?line/i, /(?:^|\/)cli\/(?:index|main)/i] },
  { kind: "game", capabilities: ["game/1", "world/1"], keywords: ["game-engine"], scripts: [/^game:(?:build|dev|test)$/], phrases: [/\bgame engine\b/i], dependencies: [/^(?:phaser|playcanvas|@babylonjs\/core)$/i], sourcePatterns: [/game[-/_. ]?engine/i, /(?:^|\/)(?:phaser|playcanvas|babylonjs)(?:\/|$)/i] },
  { kind: "labs", capabilities: ["graph/1"], keywords: ["node-graph-editor", "visual-programming-lab"], scripts: [/^(?:lab|graph):(?:build|dev|test)$/], phrases: [/\b(?:node graph editor|visual programming lab)\b/i], sourcePatterns: [/node[-/_. ]?graph/i, /visual[-/_. ]?programming/i] },
];

export type ClassificationMethod = "name" | "description" | "manifest" | "source" | "none";
export type ClassificationConfidence = "high" | "medium" | "unknown";

export interface ClassificationEvidence {
  method: ClassificationMethod;
  confidence: ClassificationConfidence;
  signals: string[];
}

export interface ClassificationAssessment {
  classification: Classified;
  evidence: ClassificationEvidence;
}

function safeEvidence(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 96);
}

/** Return a conservative classification together with short, display-safe reasons. */
export function classifyWithEvidence(
  name: string,
  description: string | null,
  pkg: Record<string, unknown> | null,
  sourceEvidence = "",
): ClassificationAssessment {
  const byName = classify(name, null);
  if (byName.kind !== "other") {
    return { classification: byName, evidence: { method: "name", confidence: "high", signals: ["name rule matched"] } };
  }

  const baseline = classify(name, description);
  if (baseline.kind !== "other") {
    return { classification: baseline, evidence: { method: "description", confidence: "medium", signals: ["description rule matched"] } };
  }
  const manifest = pkg ?? {};
  const keywords = Array.isArray(manifest.keywords)
    ? manifest.keywords.filter((value): value is string => typeof value === "string").map((value) => value.toLowerCase())
    : [];
  const scripts = manifest.scripts && typeof manifest.scripts === "object" && !Array.isArray(manifest.scripts)
    ? Object.keys(manifest.scripts as Record<string, unknown>).map((value) => value.toLowerCase())
    : [];
  const dependencies = [manifest.dependencies, manifest.devDependencies, manifest.peerDependencies]
    .filter((value): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value))
    .flatMap((value) => Object.keys(value).map((key) => key.toLowerCase()));
  const phraseText = [manifest.name, manifest.description, description]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .replace(/[._/-]+/g, " ");

  const scores = manifestRules.map((rule) => {
    const matchedKeywords = keywords.filter((keyword) => rule.keywords.includes(keyword));
    const matchedScripts = scripts.filter((script) => rule.scripts.some((pattern) => pattern.test(script)));
    const matchedDependencies = rule.dependencies
      ? dependencies.filter((dependency) => rule.dependencies!.some((pattern) => pattern.test(dependency)))
      : [];
    const matchedPhrase = rule.phrases.some((pattern) => pattern.test(phraseText));
    const matchedSource = rule.sourcePatterns?.flatMap((pattern) => {
      const match = pattern.exec(sourceEvidence);
      return match?.[0] ? [safeEvidence(match[0])] : [];
    }) ?? [];
    const score =
      (matchedKeywords.length ? 4 : 0) +
      (matchedScripts.length ? 3 : 0) +
      (matchedPhrase ? 3 : 0) +
      (matchedDependencies.length ? 3 : 0) +
      (matchedSource.length ? 3 : 0);
    const signals = [
      ...matchedKeywords.slice(0, 2).map((keyword) => `keyword: ${safeEvidence(keyword)}`),
      ...matchedScripts.slice(0, 2).map((script) => `script key: ${safeEvidence(script)}`),
      ...matchedDependencies.slice(0, 2).map((dependency) => `dependency: ${safeEvidence(dependency)}`),
      ...(matchedPhrase ? ["package metadata phrase matched"] : []),
      ...matchedSource.slice(0, 2).map((match) => `source marker: ${match}`),
    ];
    const strongSignal = matchedKeywords.length > 0 || matchedScripts.length > 0 || matchedDependencies.length > 0;
    const signalGroups = [matchedKeywords.length, matchedScripts.length, matchedDependencies.length, matchedPhrase ? 1 : 0, matchedSource.length]
      .filter((count) => count > 0).length;
    return { rule, score, signals: signals.slice(0, 4), strongSignal, signalGroups, hasSource: matchedSource.length > 0 };
  }).sort((a, b) => b.score - a.score);

  const best = scores[0];
  const second = scores[1];
  if (!best || best.score < 3 || (second && best.score - second.score < 2)) {
    return { classification: baseline, evidence: { method: "none", confidence: "unknown", signals: [] } };
  }
  const classification = { kind: best.rule.kind, capabilities: best.rule.capabilities, family: baseline.family, iteration: baseline.iteration };
  const method: ClassificationMethod = best.hasSource && !best.strongSignal ? "source" : "manifest";
  const confidence: ClassificationConfidence = best.strongSignal || best.signalGroups > 1 ? "high" : "medium";
  return { classification, evidence: { method, confidence, signals: best.signals } };
}

export function classifyFromManifest(
  name: string,
  description: string | null,
  pkg: Record<string, unknown> | null,
  sourceEvidence = "",
): Classified {
  return classifyWithEvidence(name, description, pkg, sourceEvidence).classification;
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
