import type { CatalogBenchmark } from "./benchmark";

export interface ScoreInput {
  name: string;
  kind: string;
  family: string;
  iteration: number | null;
  pushedAt: Date | null;
  size: number;
  itemCount: number;
  stack: string[];
  ignored: boolean;
}

export interface ScoreResult {
  score: number;
  parts: Record<string, number>;
}

/** Calculate a repository score; local adapter benchmarks occupy ten points when available. */
export function calculateScore(r: ScoreInput, maxIteration: number, now: number, benchmark: CatalogBenchmark | null): ScoreResult {
  const days = r.pushedAt ? (now - r.pushedAt.getTime()) / 86400000 : 400;
  const scale = benchmark ? 0.9 : 1;
  const fresh = scale * 30 * Math.exp(-Math.max(0, days) / 45);
  const generation = scale * (r.iteration !== null && maxIteration > 0 ? 25 * (r.iteration / maxIteration) : r.iteration === null ? 8 : 0);
  const volume = scale * Math.min(15, Math.log10(Math.max(10, r.size)) * 3.5);
  const coverage = scale * Math.min(20, r.itemCount * 0.5);
  const techScore = (r.stack.includes("ts") ? 4 : 0) + (r.stack.includes("three") ? 3 : 0) + (r.stack.includes("vite") ? 1 : 0) + (r.stack.includes("rust") ? 2 : 0);
  const parts: Record<string, number> = {
    fresh: round1(fresh),
    generation: round1(generation),
    volume: round1(volume),
    coverage: round1(coverage),
    tech: round1(scale * Math.min(10, techScore)),
  };
  if (benchmark) {
    parts.benchmark = benchmark.score;
    parts.benchmarkTested = benchmark.tested;
    parts.benchmarkPassed = benchmark.passed;
    parts.benchmarkMs = benchmark.durationMs;
  }
  const score = r.ignored ? 0 : round1(parts.fresh + parts.generation + parts.volume + parts.coverage + parts.tech + (benchmark?.score ?? 0));
  return { score, parts };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}
