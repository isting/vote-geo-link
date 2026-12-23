import { NextResponse } from "next/server";
import { COUNTRY_CODES } from "@/lib/countries";
import { deleteCampaignLink, updateCampaignLink } from "@/lib/db";
import {
  isVerificationMode,
  type LinkStatus,
  type VerificationMode
} from "@/lib/types";
import { parseExpiresAt, parseSafePublicUrl } from "@/lib/url-safety";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  let body: {
    name?: string;
    targetUrl?: string;
    allowedCountries?: string[];
    verificationMode?: string;
    status?: string;
    expiresAt?: string | null;
  };

  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "请求体不是有效的 JSON。" }, { status: 400 });
  }

  const patch: {
    name?: string;
    targetUrl?: string;
    allowedCountries?: string[];
    verificationMode?: VerificationMode;
    status?: LinkStatus;
    expiresAt?: string | null;
  } = {};

  if (body.name !== undefined) {
    if (typeof body.name !== "string") {
      return NextResponse.json({ error: "推广名称格式无效。" }, { status: 400 });
    }
    patch.name = body.name.slice(0, 120);
  }

  if (body.targetUrl !== undefined) {
    const parsedUrl = parseSafePublicUrl(String(body.targetUrl));
    if (!parsedUrl.ok) {
      return NextResponse.json({ error: parsedUrl.error }, { status: 400 });
    }
    patch.targetUrl = parsedUrl.url;
  }

  if (body.allowedCountries !== undefined) {
    if (!Array.isArray(body.allowedCountries)) {
      return NextResponse.json({ error: "国家列表格式无效。" }, { status: 400 });
    }
    const allowedCountries = Array.from(
      new Set(body.allowedCountries.map((code) => String(code).toUpperCase()))
    ).filter((code) => COUNTRY_CODES.has(code));

    if (allowedCountries.length === 0) {
      return NextResponse.json(
        { error: "请至少选择一个允许访问的国家或地区。" },
        { status: 400 }
      );
    }
    patch.allowedCountries = allowedCountries;
  }

  if (body.verificationMode !== undefined) {
    if (!isVerificationMode(body.verificationMode)) {
      return NextResponse.json(
        { error: "地域判断模式无效，仅支持 fast / smart / strict。" },
        { status: 400 }
      );
    }
    patch.verificationMode = body.verificationMode;
  }

  if (body.status !== undefined) {
    if (body.status !== "active" && body.status !== "disabled") {
      return NextResponse.json({ error: "状态值无效。" }, { status: 400 });
    }
    patch.status = body.status;
  }

  if (body.expiresAt !== undefined) {
    const parsedExpiresAt = parseExpiresAt(body.expiresAt);
    if (!parsedExpiresAt.ok) {
      return NextResponse.json({ error: parsedExpiresAt.error }, { status: 400 });
    }
    patch.expiresAt = parsedExpiresAt.expiresAt;
  }

  const updated = await updateCampaignLink(id, patch);
  if (!updated) {
    return NextResponse.json({ error: "短链不存在。" }, { status: 404 });
  }

  return NextResponse.json({ link: updated });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const deleted = await deleteCampaignLink(id);

  if (!deleted) {
    return NextResponse.json({ error: "短链不存在。" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
