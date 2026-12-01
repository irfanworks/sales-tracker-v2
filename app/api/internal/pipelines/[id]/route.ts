import { NextRequest } from "next/server";
import { internalJson, verifyInternalApiKey } from "@/lib/internalApiAuth";
import { getInternalPipeline } from "@/lib/internalPipelines";
import { isUuid } from "@/lib/isUuid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const unauthorized = verifyInternalApiKey(request);
  if (unauthorized) return unauthorized;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return internalJson({ error: "Pipeline not found" }, 404);
  }

  try {
    const pipeline = await getInternalPipeline(id);
    if (!pipeline) return internalJson({ error: "Pipeline not found" }, 404);
    return internalJson({ pipeline });
  } catch (error) {
    console.error("[internal-pipeline]", error instanceof Error ? error.message : error);
    return internalJson({ error: "Failed to load pipeline" }, 500);
  }
}
