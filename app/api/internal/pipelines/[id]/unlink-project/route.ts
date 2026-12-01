import { NextRequest } from "next/server";
import { internalJson, verifyInternalApiKey } from "@/lib/internalApiAuth";
import { clearPipelineProjectLink, parseExternalProjectId } from "@/lib/internalPipelines";
import { isUuid } from "@/lib/isUuid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Project Platform calls this after a converted project is deleted. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const unauthorized = verifyInternalApiKey(request);
  if (unauthorized) return unauthorized;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return internalJson({ error: "Pipeline not found" }, 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return internalJson({ error: "Invalid JSON body" }, 400);
  }

  const projectId = parseExternalProjectId(body);
  if (!projectId) {
    return internalJson({ error: "project_id is required" }, 400);
  }

  try {
    await clearPipelineProjectLink(id, projectId);
    return internalJson({ ok: true });
  } catch (error) {
    console.error("[internal-pipeline-unlink]", error instanceof Error ? error.message : error);
    return internalJson({ error: "Failed to unlink pipeline" }, 500);
  }
}
