import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { generateText, streamText } from "ai";
import { getAuthUser, getProfile, getSupabase } from "@/lib/auth";
import { buildExecutiveSnapshot } from "@/lib/ai/executiveSnapshot";
import { inferPipelineQuery, queryPipelines, type PipelineQueryInput } from "@/lib/ai/pipelineQuery";
import { getPresetById } from "@/lib/ai/presets";
import { SALES_STAGES } from "@/lib/salesStage";
import { runtimeEnv } from "@/lib/serverEnv";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Current Google AI Studio Flash model available to this API key. */
const GEMINI_MODEL = "gemini-3.5-flash-lite";

const DENIED = "Access Denied: Fitur ini hanya untuk Admin";

type AnalyzeBody = {
  prompt?: string;
  presetId?: string;
};

function getGoogleApiKey(): string | null {
  const key =
    runtimeEnv("GOOGLE_GENERATIVE_AI_API_KEY") ||
    runtimeEnv("GOOGLE_API_KEY") ||
    runtimeEnv("GEMINI_API_KEY");
  return key.length > 0 ? key : null;
}

function buildSystemPrompt(snapshotJson: string, queryJson: string | null) {
  const queryBlock = queryJson
    ? `FILTERED QUERY JSON is the source of truth for the user's filtered question.
createdAt is when the pipeline was recorded in Asia/Jakarta, not when it became Win.
monthlyWinsYtd in the snapshot is not a count of new pipelines.
If matched is 0, say no pipelines were recorded in that filter. Do not invent a total.

FILTERED QUERY JSON:
${queryJson}

`
    : "";

  return `You are the AI Business Executive Assistant for Enercon Sales Tracker.
Audience: company administrators / business executives in Indonesia.
Respond in clear professional Bahasa Indonesia (unless the user asks otherwise).
Be concise, decision-oriented, and grounded in the CRM snapshot and the filtered query JSON when it is present.
Do not invent deals, people, or numbers.
Do NOT dump or reprint raw JSON. Write an analysis report in prose and bullet points.
If the filtered query is absent and the snapshot cannot answer a date-filtered total, say that filtered total was not retrieved.
Prefer short sections with bullets, then a clear "Rekomendasi manajemen" closing.
Currency values are IDR.

${queryBlock}CRM SNAPSHOT JSON:
${snapshotJson}`;
}

function parseQueryPlan(text: string): PipelineQueryInput | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (data.useQuery === false) return null;

  const textField = (key: string) => {
    const value = data[key];
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
  };
  const stage = textField("stage");
  const status = textField("status");
  const plan: PipelineQueryInput = {
    createdFrom: textField("createdFrom"),
    createdTo: textField("createdTo"),
    targetClosingFrom: textField("targetClosingFrom"),
    targetClosingTo: textField("targetClosingTo"),
    stage: stage && (SALES_STAGES as readonly string[]).includes(stage) ? stage : undefined,
    status: status === "Open" || status === "Closed" ? status : undefined,
    salesName: textField("salesName"),
    customerName: textField("customerName"),
    includeRows: data.includeRows === true,
  };
  const hasFilter = Boolean(
    plan.createdFrom ||
      plan.createdTo ||
      plan.targetClosingFrom ||
      plan.targetClosingTo ||
      plan.stage ||
      plan.status ||
      plan.salesName ||
      plan.customerName
  );
  return hasFilter ? plan : null;
}

async function planPipelineQuery(
  model: ReturnType<ReturnType<typeof createGoogleGenerativeAI>>,
  prompt: string
): Promise<PipelineQueryInput | null> {
  try {
    const plan = await generateText({
      model,
      temperature: 0,
      maxTokens: 300,
      system: `Decide if this sales question needs a filtered pipeline query.
Reply with JSON only, no markdown.
If company totals, win YTD, targets, or the at-risk list already answer it, reply {"useQuery":false}.
Otherwise reply:
{"useQuery":true,"createdFrom":"YYYY-MM-DD or null","createdTo":"YYYY-MM-DD or null","targetClosingFrom":null,"targetClosingTo":null,"stage":null,"status":null,"salesName":null,"customerName":null,"includeRows":false}
Dates are inclusive Asia/Jakarta calendar dates.
"Pipeline baru dibuat selama November 2026" means createdFrom 2026-11-01 and createdTo 2026-11-30.
stage must be one of ${SALES_STAGES.join(", ")} or null.
status is Open, Closed, or null.
includeRows true only when the user wants individual pipeline names.`,
      prompt,
    });
    return parseQueryPlan(plan.text) ?? inferPipelineQuery(prompt);
  } catch (error) {
    console.error("[ai/analyze] query plan failed", error instanceof Error ? error.message : error);
    return inferPipelineQuery(prompt);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getAuthUser();
    if (!user) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const profile = await getProfile();
    if (profile?.role?.toLowerCase() !== "admin") {
      return Response.json({ error: DENIED }, { status: 403 });
    }

    const apiKey = getGoogleApiKey();
    if (!apiKey) {
      return Response.json(
        {
          error:
            "GOOGLE_GENERATIVE_AI_API_KEY belum tersedia di runtime. Setelah menambahkannya di Vercel → Settings → Environment Variables, lakukan Redeploy (Deployments → ⋯ → Redeploy) agar key ikut ke production.",
        },
        { status: 500 }
      );
    }

    const body = (await req.json()) as AnalyzeBody;
    const preset = getPresetById(body.presetId);
    const prompt = (body.prompt?.trim() || preset?.prompt || "").trim();

    if (!prompt) {
      return Response.json({ error: "Prompt is required." }, { status: 400 });
    }

    const safePrompt = prompt.slice(0, 4000);

    const supabase = await getSupabase();
    const google = createGoogleGenerativeAI({ apiKey });
    const model = google(GEMINI_MODEL);
    const [snapshot, queryPlan] = await Promise.all([
      buildExecutiveSnapshot(supabase),
      planPipelineQuery(model, safePrompt),
    ]);
    const queryResult = queryPlan ? await queryPipelines(supabase, queryPlan) : null;
    const snapshotJson = JSON.stringify(snapshot);
    const queryJson = queryResult ? JSON.stringify(queryResult) : null;

    const result = streamText({
      model,
      system: buildSystemPrompt(snapshotJson, queryJson),
      prompt: safePrompt,
      temperature: 0.35,
      maxTokens: 4096,
    });

    // Surface provider errors into the HTTP stream instead of a silent close
    return result.toTextStreamResponse();
  } catch (err) {
    console.error("[ai/analyze]", err);
    return Response.json(
      { error: "AI analysis failed. Please try again." },
      { status: 500 }
    );
  }
}
