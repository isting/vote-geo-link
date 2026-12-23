import { NextResponse } from "next/server";
import {
  attachAdminCookie,
  clearLoginFailures,
  getAdminAuthMode,
  getLoginRateLimitResponse,
  recordLoginFailure,
  verifyAdminPassword
} from "@/lib/auth";
import { getClientIp } from "@/lib/geo";

export const dynamic = "force-dynamic";

function jsonNoStore(payload: unknown, status = 200) {
  const response = NextResponse.json(payload, { status });
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function POST(request: Request) {
  const authMode = getAdminAuthMode();
  if (authMode === "open_dev") {
    return jsonNoStore({ ok: true, mode: "open_dev" });
  }
  if (authMode === "unconfigured_prod") {
    return jsonNoStore(
      { error: "服务端尚未配置 ADMIN_PASSWORD 环境变量，无法登录。" },
      503
    );
  }

  const clientIp = getClientIp(request);
  const limited = getLoginRateLimitResponse(clientIp);
  if (limited) return limited;

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    return jsonNoStore({ error: "请求体不是有效的 JSON。" }, 400);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return jsonNoStore({ error: "请求体格式无效。" }, 400);
  }

  const password = (parsed as { password?: unknown }).password;
  if (typeof password !== "string" || !password.trim()) {
    return jsonNoStore({ error: "请输入管理密码。" }, 400);
  }

  // Parsing the body yields to other requests, so check again before testing the password.
  const concurrentLimit = getLoginRateLimitResponse(clientIp);
  if (concurrentLimit) return concurrentLimit;

  if (!verifyAdminPassword(password.trim())) {
    recordLoginFailure(clientIp);
    return jsonNoStore({ error: "管理密码错误，请重试。" }, 401);
  }

  clearLoginFailures(clientIp);
  const response = jsonNoStore({ ok: true });
  attachAdminCookie(response, request);
  return response;
}
