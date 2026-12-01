import { NextRequest } from "next/server";
import { internalJson, verifyInternalApiKey } from "@/lib/internalApiAuth";
import { linkPipelineToProject, parseExternalProjectId } from "@/lib/internalPipelines";
import { isUuid } from "@/lib/isUuid";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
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
    const result = await linkPipelineToProject(id, projectId);
    if (result.kind === "missing") {
      return internalJson({ error: "Pipeline not found" }, 404);
    }
    if (result.kind === "conflict") {
      return internalJson(
        {
          error: "Pipeline already linked to a different project",
          project_id: result.project_id,
          converted_to_project_at: result.converted_to_project_at,
        },
        409
      );
    }
    return internalJson({ pipeline: result.pipeline });
  } catch (error) {
    console.error("[internal-pipeline-link]", error instanceof Error ? error.message : error);
    return internalJson({ error: "Failed to link pipeline" }, 500);
  }
}
