import { NextResponse } from "next/server";
import { checkApiAdminAuth } from "@/lib/auth";
import { COUNTRY_CODES } from "@/lib/countries";
import { deleteCampaignLink, updateCampaignLink } from "@/lib/db";
import {
  isVerificationMode,
  type LinkStatus,
  type VerificationMode
} from "@/lib/types";
import { parseExpiresAt, parseSafePublicUrl } from "@/lib/url-safety";

export const dynamic = "force-dynamic";

function jsonNoStore(payload: unknown, status = 200) {
  const response = NextResponse.json(payload, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = checkApiAdminAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let rawBody: unknown;

  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "请求体不是有效的 JSON。" }, 400);
  }

  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return jsonNoStore({ error: "请求体必须为 JSON 对象。" }, 400);
  }

  const body = rawBody as {
    name?: unknown;
    targetUrl?: unknown;
    allowedCountries?: unknown;
    verificationMode?: unknown;
    status?: unknown;
    expiresAt?: unknown;
  };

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
      return jsonNoStore({ error: "推广名称格式无效。" }, 400);
    }
    patch.name = body.name.slice(0, 120);
  }

  if (body.targetUrl !== undefined) {
    if (typeof body.targetUrl !== "string") {
      return jsonNoStore({ error: "请输入有效的网址。" }, 400);
    }
    const parsedUrl = parseSafePublicUrl(body.targetUrl);
    if (!parsedUrl.ok) {
      return jsonNoStore({ error: parsedUrl.error }, 400);
    }
    patch.targetUrl = parsedUrl.url;
  }

  if (body.allowedCountries !== undefined) {
    if (!Array.isArray(body.allowedCountries)) {
      return jsonNoStore({ error: "国家列表格式无效。" }, 400);
    }
    const allowedCountries = Array.from(
      new Set(
        body.allowedCountries
          .filter((code): code is string => typeof code === "string")
          .map((code) => code.trim().toUpperCase())
      )
    ).filter((code) => COUNTRY_CODES.has(code));

    if (allowedCountries.length === 0) {
      return jsonNoStore({ error: "请至少选择一个允许访问的国家或地区。" }, 400);
    }
    patch.allowedCountries = allowedCountries;
  }

  if (body.verificationMode !== undefined) {
    if (!isVerificationMode(body.verificationMode)) {
      return jsonNoStore(
        { error: "地域判断模式无效，仅支持 fast / smart / strict。" },
        400
      );
    }
    patch.verificationMode = body.verificationMode;
  }

  if (body.status !== undefined) {
    if (body.status !== "active" && body.status !== "disabled") {
      return jsonNoStore({ error: "状态值无效。" }, 400);
    }
    patch.status = body.status;
  }

  if (body.expiresAt !== undefined) {
    const parsedExpiresAt = parseExpiresAt(body.expiresAt);
    if (!parsedExpiresAt.ok) {
      return jsonNoStore({ error: parsedExpiresAt.error }, 400);
    }
    patch.expiresAt = parsedExpiresAt.expiresAt;
  }

  const updated = await updateCampaignLink(id, patch);
  if (!updated) {
    return jsonNoStore({ error: "短链不存在。" }, 404);
  }

  return jsonNoStore({ link: updated });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = checkApiAdminAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const deleted = await deleteCampaignLink(id);

  if (!deleted) {
    return jsonNoStore({ error: "短链不存在。" }, 404);
  }

  return jsonNoStore({ ok: true });
}
