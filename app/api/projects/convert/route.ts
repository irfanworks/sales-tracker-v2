import { NextResponse } from "next/server";
import { getAuthUser, getSupabase } from "@/lib/auth";
import { isUuid } from "@/lib/isUuid";
import { replacePipelineProjectLink } from "@/lib/internalPipelines";
import { createProjectFromSales, ProjectPlatformError } from "@/lib/projectPlatform";
import { isWonStage } from "@/lib/salesStage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

type HandoverDraft = {
  pipelineId: string;
  projectName: string;
  customerName: string;
  contractValue: number;
  scopeSummary: string;
  targetDeliveryDate: string;
};

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > max) return null;
  if (/[\u0000-\u001F\u007F]/.test(text)) return null;
  return text;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function readDraft(body: unknown): HandoverDraft | { error: string } {
  if (!body || typeof body !== "object") return { error: "Invalid JSON body" };
  const raw = body as Record<string, unknown>;
  if (typeof raw.pipeline_id !== "string" || !isUuid(raw.pipeline_id)) {
    return { error: "Pipeline not found" };
  }

  const projectName = cleanText(raw.project_name, 200);
  const customerName = cleanText(raw.customer_name, 200);
  const scopeSummary = typeof raw.scope_summary === "string" ? raw.scope_summary.trim() : "";
  const targetDeliveryDate =
    typeof raw.target_delivery_date === "string" ? raw.target_delivery_date.trim() : "";

  if (!projectName) return { error: "Project name is required" };
  if (!customerName) return { error: "Customer is required" };
  if (scopeSummary.length > 4000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(scopeSummary)) {
    return { error: "Scope summary is too long" };
  }
  if (
    typeof raw.contract_value !== "number" ||
    !Number.isFinite(raw.contract_value) ||
    raw.contract_value < 0 ||
    raw.contract_value > 1_000_000_000_000_000
  ) {
    return { error: "Contract value must be zero or greater" };
  }
  if (!isCalendarDate(targetDeliveryDate)) {
    return { error: "Target delivery date is required" };
  }

  return {
    pipelineId: raw.pipeline_id,
    projectName,
    customerName,
    contractValue: raw.contract_value,
    scopeSummary,
    targetDeliveryDate,
  };
}

export async function POST(request: Request) {
  const user = await getAuthUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const draft = readDraft(body);
  if ("error" in draft) {
    const status = draft.error === "Pipeline not found" ? 404 : 400;
    return json({ error: draft.error }, status);
  }

  const supabase = await getSupabase();
  const { data: pipeline, error } = await supabase
    .from("pipelines")
    .select("id, sales_stage, sales_id, project_id")
    .eq("id", draft.pipelineId)
    .maybeSingle();

  if (error) {
    console.error("[project-convert]", error.message);
    return json({ error: "Failed to load pipeline" }, 500);
  }
  if (!pipeline) return json({ error: "Pipeline not found" }, 404);
  if (!isWonStage(pipeline.sales_stage)) {
    return json({ error: "Only a won pipeline can be converted to a project" }, 409);
  }

  const { data: sales, error: salesError } = await supabase
    .from("profiles")
    .select("email")
    .eq("id", pipeline.sales_id)
    .maybeSingle();

  if (salesError) {
    console.error("[project-convert]", salesError.message);
    return json({ error: "Failed to load sales PIC" }, 500);
  }

  const salesPicEmail = sales?.email?.trim() ?? "";
  if (!salesPicEmail.includes("@")) {
    return json({ error: "Sales PIC email is missing on this pipeline" }, 400);
  }

  let remoteProjectId: string;
  try {
    remoteProjectId = await createProjectFromSales({
      sales_pipeline_id: pipeline.id,
      project_name: draft.projectName,
      customer_name: draft.customerName,
      contract_value: draft.contractValue,
      scope_summary: draft.scopeSummary,
      target_delivery_date: draft.targetDeliveryDate,
      sales_pic_email: salesPicEmail,
      documents: [],
    });
  } catch (err) {
    if (err instanceof ProjectPlatformError) {
      return json({ error: err.message }, err.status);
    }
    console.error("[project-convert]", err instanceof Error ? err.message : err);
    return json({ error: "Could not reach Project Platform" }, 502);
  }

  try {
    const linked = await replacePipelineProjectLink(pipeline.id, remoteProjectId);
    if (linked.kind !== "linked") {
      return json(
        {
          error: "Project was created but the pipeline link was not saved",
          project_id: remoteProjectId,
        },
        500
      );
    }
    return json({
      project_id: linked.pipeline.project_id,
      converted_to_project_at: linked.pipeline.converted_to_project_at,
    });
  } catch (err) {
    console.error("[project-convert]", err instanceof Error ? err.message : err);
    return json(
      {
        error: "Project was created but the pipeline link was not saved",
        project_id: remoteProjectId,
      },
      500
    );
  }
}
