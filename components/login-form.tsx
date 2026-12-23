"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

export function LoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (!password.trim()) {
      setError("请输入管理密码。");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password })
      });

      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
      };

      if (!response.ok) {
        setError(payload.error ?? "登录失败，请检查密码后重试。");
        return;
      }

      router.replace("/");
      router.refresh();
    } catch {
      setError("网络请求失败，请检查服务是否正常运行。");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="auth-form">
      {error ? (
        <div className="alert-banner error" role="alert">
          {error}
        </div>
      ) : null}

      <label className="field">
        <span className="field-label">管理控制台密码</span>
        <input
          type="password"
          className="text-input"
          autoComplete="current-password"
          autoFocus
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="请输入环境变量 ADMIN_PASSWORD 配置的密码"
        />
      </label>

      <button
        type="submit"
        className="btn btn-primary auth-submit-btn"
        disabled={isSubmitting}
      >
        {isSubmitting ? "验证中..." : "登录管理后台"}
      </button>
    </form>
  );
}
