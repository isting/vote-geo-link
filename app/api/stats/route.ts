import { NextResponse } from "next/server";
import { checkApiAdminAuth } from "@/lib/auth";
import { getStats } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = checkApiAdminAuth(request);
  if (!auth.ok) return auth.response;

  const response = NextResponse.json({ stats: await getStats() });
  response.headers.set("Cache-Control", "no-store");
  return response;
}
