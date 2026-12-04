import type { SupabaseClient } from "@supabase/supabase-js";
import { isSalesStage } from "@/lib/salesStage";
import { APP_TIMEZONE, jakartaDateKey } from "@/lib/timezone";

const PAGE_SIZE = 500;
const ROW_CAP = 2000;
const SAMPLE_LIMIT = 20;

export type PipelineQueryInput = {
  createdFrom?: string;
  createdTo?: string;
  targetClosingFrom?: string;
  targetClosingTo?: string;
  stage?: string;
  status?: "Open" | "Closed";
  salesName?: string;
  customerName?: string;
  includeRows?: boolean;
};

type PipelineHit = {
  id: string;
  created_at: string;
  no_quote: string;
  pipeline_name: string;
  value: number | string | null;
  sales_stage: string | null;
  status: string | null;
  sales_id: string;
  customers?: { name?: string | null } | { name?: string | null }[] | null;
};

function isDateKey(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function nextDateKey(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  utc.setUTCDate(utc.getUTCDate() + 1);
  return utc.toISOString().slice(0, 10);
}

function jakartaMonth(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).format(new Date(iso));
}

function cleanLike(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .trim()
    .replace(/[%_,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function asAmount(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function customerName(row: PipelineHit): string {
  const raw = row.customers;
  const customer = Array.isArray(raw) ? raw[0] : raw;
  return customer?.name?.trim() || "—";
}

const MONTHS: Record<string, number> = {
  januari: 1,
  january: 1,
  februari: 2,
  february: 2,
  maret: 3,
  march: 3,
  april: 4,
  mei: 5,
  may: 5,
  juni: 6,
  june: 6,
  juli: 7,
  july: 7,
  agustus: 8,
  august: 8,
  september: 9,
  oktober: 10,
  october: 10,
  november: 11,
  desember: 12,
  december: 12,
};

/** Fallback when the model does not return a query plan. */
export function inferPipelineQuery(prompt: string): PipelineQueryInput | null {
  const text = prompt.toLowerCase();
  const aboutCreated = /dibuat|baru|created|tercatat|dicatat|masuk/.test(text);
  if (!aboutCreated) return null;

  const yearMatch = text.match(/\b(20\d{2})\b/);
  const year = yearMatch ? Number(yearMatch[1]) : null;
  let month: number | null = null;
  for (const [name, value] of Object.entries(MONTHS)) {
    if (text.includes(name)) {
      month = value;
      break;
    }
  }
  if (!year || !month) return null;

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  return {
    createdFrom: `${year}-${mm}-01`,
    createdTo: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
    includeRows: /siapa|daftar|sebutkan|nama pipeline|which|list/.test(text),
  };
}

function hasAnyFilter(input: PipelineQueryInput): boolean {
  return Boolean(
    input.createdFrom ||
      input.createdTo ||
      input.targetClosingFrom ||
      input.targetClosingTo ||
      input.stage ||
      input.status ||
      cleanLike(input.salesName) ||
      cleanLike(input.customerName)
  );
}

async function matchingIds(
  supabase: SupabaseClient,
  table: "profiles" | "customers",
  column: "display_name" | "full_name" | "name",
  term: string
): Promise<string[]> {
  const { data, error } = await supabase
    .from(table)
    .select("id")
    .ilike(column, `%${term}%`)
    .limit(50);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => row.id as string);
}

/**
 * Aggregate pipelines for one executive question.
 * Dates are calendar days in Asia/Jakarta. created_at is when the row was created,
 * not when the stage changed to Win.
 */
export async function queryPipelines(supabase: SupabaseClient, input: PipelineQueryInput) {
  if (!hasAnyFilter(input)) {
    return {
      error:
        "Add at least one filter: created dates, target closing dates, stage, status, sales name, or customer name. The snapshot already covers unfiltered company totals.",
    };
  }

  for (const key of ["createdFrom", "createdTo", "targetClosingFrom", "targetClosingTo"] as const) {
    if (input[key] && !isDateKey(input[key])) {
      return { error: `${key} must be YYYY-MM-DD.` };
    }
  }

  if (input.stage && !isSalesStage(input.stage)) {
    return { error: `Unknown stage "${input.stage}".` };
  }

  const salesTerm = cleanLike(input.salesName);
  let salesIds: string[] | null = null;
  if (salesTerm) {
    const [byDisplay, byFull] = await Promise.all([
      matchingIds(supabase, "profiles", "display_name", salesTerm),
      matchingIds(supabase, "profiles", "full_name", salesTerm),
    ]);
    salesIds = [...new Set([...byDisplay, ...byFull])];
    if (salesIds.length === 0) {
      return {
        matched: 0,
        totalValue: 0,
        truncated: false,
        note: `No sales person matched "${salesTerm}".`,
        bySales: [],
        byStage: [],
        byMonthCreated: [],
      };
    }
  }

  const customerTerm = cleanLike(input.customerName);
  let customerIds: string[] | null = null;
  if (customerTerm) {
    customerIds = await matchingIds(supabase, "customers", "name", customerTerm);
    if (customerIds.length === 0) {
      return {
        matched: 0,
        totalValue: 0,
        truncated: false,
        note: `No customer matched "${customerTerm}".`,
        bySales: [],
        byStage: [],
        byMonthCreated: [],
      };
    }
  }

  const rows: PipelineHit[] = [];
  let truncated = false;

  for (let from = 0; from < ROW_CAP; from += PAGE_SIZE) {
    let query = supabase
      .from("pipelines")
      .select(
        `
        id, created_at, no_quote, pipeline_name, value, sales_stage, status, sales_id,
        customers ( name )
      `
      )
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

    if (input.createdFrom) {
      query = query.gte("created_at", `${input.createdFrom}T00:00:00+07:00`);
    }
    if (input.createdTo) {
      query = query.lt("created_at", `${nextDateKey(input.createdTo)}T00:00:00+07:00`);
    }
    if (input.targetClosingFrom) query = query.gte("target_closing_at", input.targetClosingFrom);
    if (input.targetClosingTo) query = query.lte("target_closing_at", input.targetClosingTo);
    if (input.stage) query = query.eq("sales_stage", input.stage);
    if (input.status) query = query.eq("status", input.status);
    if (salesIds) query = query.in("sales_id", salesIds);
    if (customerIds) query = query.in("customer_id", customerIds);

    const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
    if (error) return { error: error.message };

    const page = (data ?? []) as PipelineHit[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    if (from + PAGE_SIZE >= ROW_CAP) truncated = true;
  }

  const salesIdList = [...new Set(rows.map((row) => row.sales_id))];
  const names = new Map<string, string>();
  if (salesIdList.length > 0) {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, display_name, full_name")
      .in("id", salesIdList);
    if (error) return { error: error.message };
    for (const profile of data ?? []) {
      names.set(
        profile.id,
        profile.display_name?.trim() || profile.full_name?.trim() || profile.id.slice(0, 8)
      );
    }
  }

  const bySales = new Map<string, { count: number; value: number }>();
  const byStage = new Map<string, { count: number; value: number }>();
  const byMonth = new Map<string, { count: number; value: number }>();
  let totalValue = 0;

  for (const row of rows) {
    const value = asAmount(row.value);
    totalValue += value;
    const sales = names.get(row.sales_id) ?? "Unknown";
    const stage = row.sales_stage ?? "Unknown";
    const month = jakartaMonth(row.created_at);
    const salesBucket = bySales.get(sales) ?? { count: 0, value: 0 };
    salesBucket.count += 1;
    salesBucket.value += value;
    bySales.set(sales, salesBucket);
    const stageBucket = byStage.get(stage) ?? { count: 0, value: 0 };
    stageBucket.count += 1;
    stageBucket.value += value;
    byStage.set(stage, stageBucket);
    const monthBucket = byMonth.get(month) ?? { count: 0, value: 0 };
    monthBucket.count += 1;
    monthBucket.value += value;
    byMonth.set(month, monthBucket);
  }

  const toList = (map: Map<string, { count: number; value: number }>, key: string) =>
    [...map.entries()]
      .sort((a, b) => b[1].value - a[1].value || b[1].count - a[1].count)
      .map(([name, stats]) => ({
        [key]: name,
        count: stats.count,
        value: Math.round(stats.value),
      }));

  const sample = input.includeRows
    ? [...rows]
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, SAMPLE_LIMIT)
        .map((row) => ({
          quote: row.no_quote,
          name: row.pipeline_name,
          customer: customerName(row),
          sales: names.get(row.sales_id) ?? "Unknown",
          value: Math.round(asAmount(row.value)),
          stage: row.sales_stage,
          status: row.status,
          createdAt: jakartaDateKey(row.created_at),
        }))
    : undefined;

  return {
    timezone: APP_TIMEZONE,
    matched: rows.length,
    totalValue: Math.round(totalValue),
    truncated,
    note: truncated
      ? `Only the first ${ROW_CAP} matching pipelines were aggregated.`
      : "createdAt is when the pipeline was recorded, not when it became Win.",
    bySales: toList(bySales, "sales"),
    byStage: toList(byStage, "stage"),
    byMonthCreated: [...byMonth.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, stats]) => ({
        month,
        count: stats.count,
        value: Math.round(stats.value),
      })),
    ...(sample ? { rows: sample } : {}),
  };
}
