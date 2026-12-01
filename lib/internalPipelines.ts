import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolvePipelineSearchCustomerIds, sanitizePipelineSearch } from "@/lib/pipelinesQuery";
import type { SalesStage } from "@/lib/salesStage";

const LIST_LIMIT = 20;
const SCOPE_LIMIT = 500;
const MAX_PROJECT_ID_LENGTH = 200;

/**
 * Open pipelines in an active tender / quote cycle.
 * `status` (Open/Closed) stays Open; Win and Lose are Closed.
 * Identified, Qualified, and On Hold are left out of this feed.
 */
export const INTERNAL_ACTIVE_TENDER_STAGES: readonly SalesStage[] = [
  "Budgetary Submitted",
  "Tender/RFQ",
  "Technical Clarification",
  "Commercial Negotiation",
  "LOA/PO Pending",
];

export type InternalPipelineSummary = {
  id: string;
  title: string;
  customer_name: string | null;
  estimated_value: number;
  /** `pipelines.sales_stage` (for example Tender/RFQ). Lifecycle Open/Closed is not exposed. */
  status: string;
  sales_pic_name: string | null;
  sales_pic_email: string | null;
  created_at: string;
};

export type InternalPipelineDetail = InternalPipelineSummary & {
  no_quote: string | null;
  pipeline_type: string | null;
  target_closing_at: string | null;
  /** Prospect work description, otherwise the pipeline weekly update. */
  scope_summary: string | null;
  project_id: string | null;
  converted_to_project_at: string | null;
};

type SalesPic = { name: string | null; email: string | null };

type ListRow = {
  id: string;
  pipeline_name: string;
  value: number | string | null;
  sales_stage: string;
  created_at: string;
  sales_id: string;
  customers: unknown;
};

type DetailRow = ListRow & {
  weekly_update: string | null;
  no_quote: string | null;
  pipeline_type: string | null;
  target_closing_at: string | null;
  source_prospect_id: string | null;
  project_id: string | null;
  converted_to_project_at: string | null;
};

function asAmount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function embeddedCustomerName(value: unknown): string | null {
  if (!value) return null;
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object" || !("name" in row)) return null;
  const name = (row as { name?: string | null }).name?.trim();
  return name || null;
}

function clipText(value: string | null | undefined): string | null {
  const cleaned = value?.replace(/\s+/g, " ").trim() ?? "";
  if (!cleaned) return null;
  if (cleaned.length <= SCOPE_LIMIT) return cleaned;
  return `${cleaned.slice(0, SCOPE_LIMIT - 1).trimEnd()}…`;
}

function toSummary(row: ListRow, pic: SalesPic | undefined): InternalPipelineSummary {
  return {
    id: row.id,
    title: row.pipeline_name,
    customer_name: embeddedCustomerName(row.customers),
    estimated_value: asAmount(row.value),
    status: row.sales_stage,
    sales_pic_name: pic?.name ?? null,
    sales_pic_email: pic?.email ?? null,
    created_at: row.created_at,
  };
}

async function loadSalesPics(admin: SupabaseClient, salesIds: string[]) {
  const pics = new Map<string, SalesPic>();
  const ids = [...new Set(salesIds.filter(Boolean))];
  if (ids.length === 0) return pics;

  const { data, error } = await admin
    .from("profiles")
    .select("id, display_name, full_name, email")
    .in("id", ids);

  if (error) throw new Error(error.message);

  for (const profile of data ?? []) {
    const name = profile.display_name?.trim() || profile.full_name?.trim() || null;
    pics.set(profile.id, { name, email: profile.email?.trim() || null });
  }
  return pics;
}

export async function listInternalPipelines(search: string | null): Promise<InternalPipelineSummary[]> {
  const admin = createAdminClient();
  const q = sanitizePipelineSearch(search);
  const customerIds = q ? await resolvePipelineSearchCustomerIds(admin, q) : [];

  let query = admin
    .from("pipelines")
    .select(
      `
      id,
      pipeline_name,
      value,
      sales_stage,
      created_at,
      sales_id,
      customers ( name )
    `
    )
    .eq("status", "Open")
    .in("sales_stage", [...INTERNAL_ACTIVE_TENDER_STAGES])
    .order("created_at", { ascending: false })
    .limit(LIST_LIMIT);

  if (q) {
    const pattern = `%${q}%`;
    const parts = [`pipeline_name.ilike.${pattern}`];
    if (customerIds.length > 0) {
      parts.push(`customer_id.in.(${customerIds.join(",")})`);
    }
    query = query.or(parts.join(","));
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as ListRow[];
  const pics = await loadSalesPics(
    admin,
    rows.map((row) => row.sales_id)
  );

  return rows.map((row) => toSummary(row, pics.get(row.sales_id)));
}

async function scopeSummary(admin: SupabaseClient, row: DetailRow): Promise<string | null> {
  if (row.source_prospect_id) {
    const { data, error } = await admin
      .from("prospects")
      .select("work_description")
      .eq("id", row.source_prospect_id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const fromProspect = clipText(data?.work_description);
    if (fromProspect) return fromProspect;
  }

  return clipText(row.weekly_update);
}

export async function getInternalPipeline(id: string): Promise<InternalPipelineDetail | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("pipelines")
    .select(
      `
      id,
      pipeline_name,
      value,
      sales_stage,
      created_at,
      sales_id,
      weekly_update,
      no_quote,
      pipeline_type,
      target_closing_at,
      source_prospect_id,
      project_id,
      converted_to_project_at,
      customers ( name )
    `
    )
    .eq("id", id)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return null;

  const row = data as DetailRow;
  const [pics, scope] = await Promise.all([
    loadSalesPics(admin, [row.sales_id]),
    scopeSummary(admin, row),
  ]);

  return {
    ...toSummary(row, pics.get(row.sales_id)),
    no_quote: row.no_quote?.trim() || null,
    pipeline_type: row.pipeline_type ?? null,
    target_closing_at: row.target_closing_at ?? null,
    scope_summary: scope,
    project_id: row.project_id ?? null,
    converted_to_project_at: row.converted_to_project_at ?? null,
  };
}

export function parseExternalProjectId(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const raw = (body as { project_id?: unknown }).project_id;
  if (typeof raw !== "string") return null;
  const projectId = raw.trim();
  if (!projectId || projectId.length > MAX_PROJECT_ID_LENGTH) return null;
  if (/[\u0000-\u001F\u007F]/.test(projectId)) return null;
  return projectId;
}

export type PipelineLinkResult =
  | {
      kind: "linked";
      pipeline: { id: string; project_id: string; converted_to_project_at: string | null };
    }
  | { kind: "missing" }
  | {
      kind: "conflict";
      project_id: string;
      converted_to_project_at: string | null;
    };

export async function linkPipelineToProject(
  pipelineId: string,
  projectId: string
): Promise<PipelineLinkResult> {
  const admin = createAdminClient();
  const { data: existing, error } = await admin
    .from("pipelines")
    .select("id, project_id, converted_to_project_at")
    .eq("id", pipelineId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!existing) return { kind: "missing" };

  if (existing.project_id) {
    if (existing.project_id === projectId) {
      return {
        kind: "linked",
        pipeline: {
          id: existing.id,
          project_id: existing.project_id,
          converted_to_project_at: existing.converted_to_project_at,
        },
      };
    }
    return {
      kind: "conflict",
      project_id: existing.project_id,
      converted_to_project_at: existing.converted_to_project_at,
    };
  }

  const convertedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await admin
    .from("pipelines")
    .update({ project_id: projectId, converted_to_project_at: convertedAt })
    .eq("id", pipelineId)
    .is("project_id", null)
    .select("id, project_id, converted_to_project_at")
    .maybeSingle();

  if (updateError) throw new Error(updateError.message);
  if (updated?.project_id) {
    return {
      kind: "linked",
      pipeline: {
        id: updated.id,
        project_id: updated.project_id,
        converted_to_project_at: updated.converted_to_project_at,
      },
    };
  }

  const { data: again, error: againError } = await admin
    .from("pipelines")
    .select("id, project_id, converted_to_project_at")
    .eq("id", pipelineId)
    .maybeSingle();

  if (againError) throw new Error(againError.message);
  if (!again?.project_id) throw new Error("Pipeline link was not saved");
  if (again.project_id === projectId) {
    return {
      kind: "linked",
      pipeline: {
        id: again.id,
        project_id: again.project_id,
        converted_to_project_at: again.converted_to_project_at,
      },
    };
  }
  return {
    kind: "conflict",
    project_id: again.project_id,
    converted_to_project_at: again.converted_to_project_at,
  };
}

/** Drop the link when Project Platform says that project was deleted. */
export async function clearPipelineProjectLink(
  pipelineId: string,
  projectId: string
): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("pipelines")
    .update({ project_id: null, converted_to_project_at: null })
    .eq("id", pipelineId)
    .eq("project_id", projectId)
    .select("id")
    .maybeSingle();

  if (error) throw new Error(error.message);
  return Boolean(data);
}

/** Write or replace the Project Platform link. Used when a deleted project is generated again. */
export async function replacePipelineProjectLink(
  pipelineId: string,
  projectId: string
): Promise<PipelineLinkResult> {
  const admin = createAdminClient();
  const { data: existing, error } = await admin
    .from("pipelines")
    .select("id, project_id, converted_to_project_at")
    .eq("id", pipelineId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!existing) return { kind: "missing" };

  if (existing.project_id === projectId) {
    return {
      kind: "linked",
      pipeline: {
        id: existing.id,
        project_id: existing.project_id,
        converted_to_project_at: existing.converted_to_project_at,
      },
    };
  }

  const convertedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await admin
    .from("pipelines")
    .update({ project_id: projectId, converted_to_project_at: convertedAt })
    .eq("id", pipelineId)
    .select("id, project_id, converted_to_project_at")
    .maybeSingle();

  if (updateError) throw new Error(updateError.message);
  if (!updated?.project_id) throw new Error("Pipeline link was not saved");

  return {
    kind: "linked",
    pipeline: {
      id: updated.id,
      project_id: updated.project_id,
      converted_to_project_at: updated.converted_to_project_at,
    },
  };
}
