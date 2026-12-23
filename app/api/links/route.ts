import { NextResponse } from "next/server";
import { COUNTRY_CODES } from "@/lib/countries";
import { createCampaignLink, listLinks } from "@/lib/db";
import { isVerificationMode, type VerificationMode } from "@/lib/types";
import { parseExpiresAt, parseSafePublicUrl } from "@/lib/url-safety";

export async function GET() {
  return NextResponse.json({ links: await listLinks() });
}

export async function POST(request: Request) {
  let body: {
    name?: string;
    targetUrl?: string;
    allowedCountries?: string[];
    verificationMode?: string;
    expiresAt?: string | null;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求体不是有效的 JSON。" }, { status: 400 });
  }

  const parsedUrl = parseSafePublicUrl(body.targetUrl ?? "");

  if (!parsedUrl.ok) {
    return NextResponse.json({ error: parsedUrl.error }, { status: 400 });
  }

  const parsedExpiresAt = parseExpiresAt(body.expiresAt);
  if (!parsedExpiresAt.ok) {
    return NextResponse.json({ error: parsedExpiresAt.error }, { status: 400 });
  }

  const allowedCountries = Array.from(
    new Set((body.allowedCountries ?? []).map((code) => code.toUpperCase()))
  ).filter((code) => COUNTRY_CODES.has(code));

  if (allowedCountries.length === 0) {
    return NextResponse.json(
      { error: "请至少选择一个允许访问的国家或地区。" },
      { status: 400 }
    );
  }

  let verificationMode: VerificationMode = "smart";
  if (body.verificationMode !== undefined) {
    if (!isVerificationMode(body.verificationMode)) {
      return NextResponse.json(
        { error: "地域判断模式无效，仅支持 fast / smart / strict。" },
        { status: 400 }
      );
    }
    verificationMode = body.verificationMode;
  }

  const link = await createCampaignLink({
    name: typeof body.name === "string" ? body.name.slice(0, 120) : "",
    targetUrl: parsedUrl.url,
    allowedCountries,
    verificationMode,
    expiresAt: parsedExpiresAt.expiresAt
  });

  return NextResponse.json({ link }, { status: 201 });
}
