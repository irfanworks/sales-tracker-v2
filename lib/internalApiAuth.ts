import "server-only";
import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runtimeEnv } from "@/lib/serverEnv";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Read ENERCON_INTERNAL_API_KEY from Node's process.env at request time.
 * A direct `process.env.ENERCON_INTERNAL_API_KEY` lookup is inlined at build
 * and is empty for Vercel Sensitive values.
 */
function expectedInternalApiKey(): string {
  return runtimeEnv("ENERCON_INTERNAL_API_KEY");
}

function keysMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length) {
    timingSafeEqual(providedBuf, providedBuf);
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Validate `x-internal-api-key` against ENERCON_INTERNAL_API_KEY.
 * Returns a 401 response when the key is missing or wrong, otherwise null.
 */
export function verifyInternalApiKey(req: Request): NextResponse | null {
  const provided = req.headers.get("x-internal-api-key")?.trim() ?? "";
  const expected = expectedInternalApiKey();

  if (!expected || !provided || !keysMatch(provided, expected)) {
    if (!expected) {
      console.error("[internal-api] ENERCON_INTERNAL_API_KEY is not set");
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: NO_STORE });
  }

  return null;
}

export function internalJson(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}
