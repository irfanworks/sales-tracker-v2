import { NextRequest } from "next/server";
import { getAuthUser, getSupabase } from "@/lib/auth";
import { clearPipelineProjectLink } from "@/lib/internalPipelines";
import { isUuid } from "@/lib/isUuid";
import { projectPlatformProjectUrl, remoteProjectState } from "@/lib/projectPlatform";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

/** Confirm the linked project still exists before opening it. */
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const pipelineId = request.nextUrl.searchParams.get("pipeline_id")?.trim() ?? "";
  if (!isUuid(pipelineId)) {
    return Response.json({ available: false }, { headers: NO_STORE });
  }

  const supabase = await getSupabase();
  const { data: pipeline, error } = await supabase
    .from("pipelines")
    .select("id, project_id")
    .eq("id", pipelineId)
    .maybeSingle();

  if (error) {
    console.error("[project-open]", error.message);
    return Response.json(
      { error: "Failed to load pipeline" },
      { status: 500, headers: NO_STORE }
    );
  }

  const projectId = pipeline?.project_id?.trim() ?? "";
  if (!pipeline || !projectId) {
    return Response.json({ available: false }, { headers: NO_STORE });
  }

  const state = await remoteProjectState(projectId);
  if (state === "missing") {
    try {
      await clearPipelineProjectLink(pipeline.id, projectId);
    } catch (clearError) {
      console.error(
        "[project-open]",
        clearError instanceof Error ? clearError.message : clearError
      );
    }
    return Response.json({ available: false }, { headers: NO_STORE });
  }

  if (state === "unknown") {
    return Response.json(
      { error: "Could not confirm the project. Try again." },
      { status: 503, headers: NO_STORE }
    );
  }

  const url = projectPlatformProjectUrl(projectId);
  if (!url) {
    return Response.json(
      { error: "Project Platform URL is not configured" },
      { status: 500, headers: NO_STORE }
    );
  }

  return Response.json({ available: true, url }, { headers: NO_STORE });
}
