import { runSync } from "@/lib/registry/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST() {
  const result = await runSync("manual");
  return Response.json(result, { status: result.ok ? 200 : 502 });
}
