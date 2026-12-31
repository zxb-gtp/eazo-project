import { NextResponse } from "next/server";

/**
 * Shared Bearer check for `/api/internal/moderation/*` routes. Reuses
 * CRON_SECRET like the other internal operational endpoints; returns a ready
 * error response when the caller is not authorized, or null to continue.
 */
export function requireInternalAdmin(request: Request): NextResponse | null {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json({ error: "CRON_SECRET is not configured" }, { status: 500 });
  }
  if (request.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return null;
}
