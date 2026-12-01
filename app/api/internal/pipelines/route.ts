import { NextRequest } from "next/server";
import { internalJson, verifyInternalApiKey } from "@/lib/internalApiAuth";
import { listInternalPipelines } from "@/lib/internalPipelines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const unauthorized = verifyInternalApiKey(request);
  if (unauthorized) return unauthorized;

  try {
    const pipelines = await listInternalPipelines(request.nextUrl.searchParams.get("search"));
    return internalJson({ pipelines });
  } catch (error) {
    console.error("[internal-pipelines]", error instanceof Error ? error.message : error);
    return internalJson({ error: "Failed to load pipelines" }, 500);
  }
}
