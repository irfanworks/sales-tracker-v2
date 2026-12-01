import "server-only";
import { runtimeEnv } from "@/lib/serverEnv";

export class ProjectPlatformError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ProjectPlatformError";
    this.status = status;
  }
}

export type SalesProjectHandover = {
  sales_pipeline_id: string;
  project_name: string;
  customer_name: string;
  contract_value: number;
  scope_summary: string;
  target_delivery_date: string;
  sales_pic_email: string;
  documents: [];
};

function httpBaseUrl(raw: string): string | null {
  const value = raw.replace(/\s+#.*$/, "").trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Browser links. NEXT_PUBLIC_PROJECT_PLATFORM_URL wins.
 * PROJECT_PLATFORM_URL is the fallback when the public origin is the same host.
 */
export function readPublicProjectPlatformUrl(): string | null {
  return (
    httpBaseUrl(runtimeEnv("NEXT_PUBLIC_PROJECT_PLATFORM_URL")) ??
    httpBaseUrl(runtimeEnv("PROJECT_PLATFORM_URL"))
  );
}

function readProjectPlatformBaseUrl(): string | null {
  return httpBaseUrl(runtimeEnv("PROJECT_PLATFORM_URL"));
}

export type RemoteProjectState = "present" | "missing" | "unknown";

/** Ask Project Platform whether a converted project still exists. */
export async function remoteProjectState(projectId: string): Promise<RemoteProjectState> {
  const base = readProjectPlatformBaseUrl();
  const apiKey = runtimeEnv("ENERCON_INTERNAL_API_KEY");
  if (!base || !apiKey || !projectId) return "unknown";

  try {
    const response = await fetch(
      `${base}/api/internal/projects/${encodeURIComponent(projectId)}`,
      {
        headers: {
          accept: "application/json",
          "x-internal-api-key": apiKey,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (response.status === 404) return "missing";
    if (!response.ok) return "unknown";
    return "present";
  } catch (error) {
    console.error("[project-lookup]", error instanceof Error ? error.message : error);
    return "unknown";
  }
}

export function projectPlatformProjectUrl(projectId: string): string | null {
  const base = readPublicProjectPlatformUrl();
  if (!base || !projectId) return null;
  return `${base}/projects/${encodeURIComponent(projectId)}`;
}

function readProjectId(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("project_id" in body)) return null;
  const value = (body as { project_id?: unknown }).project_id;
  if (typeof value !== "string") return null;
  const projectId = value.trim();
  if (!projectId || projectId.length > 200) return null;
  if (/[\u0000-\u001F\u007F]/.test(projectId)) return null;
  return projectId;
}

function readErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== "object" || !("error" in body)) return null;
  const value = (body as { error?: unknown }).error;
  if (typeof value !== "string") return null;
  const message = value.replace(/\s+/g, " ").trim();
  if (!message) return null;
  return message.slice(0, 180);
}

/** Create the project on Project Platform. Returns its project_id. */
export async function createProjectFromSales(payload: SalesProjectHandover): Promise<string> {
  const base = readProjectPlatformBaseUrl();
  const apiKey = runtimeEnv("ENERCON_INTERNAL_API_KEY");
  if (!base) {
    throw new ProjectPlatformError("Project Platform URL is not configured", 500);
  }
  if (!apiKey) {
    throw new ProjectPlatformError("Internal API key is not configured", 500);
  }

  let response: Response;
  try {
    response = await fetch(`${base}/api/internal/projects/from-sales`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-internal-api-key": apiKey,
      },
      body: JSON.stringify(payload),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    console.error("[project-convert]", error instanceof Error ? error.message : error);
    throw new ProjectPlatformError("Could not reach Project Platform", 502);
  }

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  const projectId = readProjectId(body);
  if (!response.ok || !projectId) {
    const upstream = readErrorMessage(body);
    console.error("[project-convert]", response.status, upstream ?? "no project_id");
    if (response.status === 401 || response.status === 403) {
      throw new ProjectPlatformError("Project Platform refused the internal key", 502);
    }
    throw new ProjectPlatformError(upstream ?? "Project Platform rejected the handover", 502);
  }

  return projectId;
}
