"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import type { CountryOption } from "@/lib/countries";
import type { CampaignLink, LinkStatus, VerificationMode } from "@/lib/types";
import { VERIFICATION_MODE_OPTIONS } from "@/lib/verification-modes";

export type CountryGroup = {
  id: string;
  label: string;
  countries: string[];
};

type LinkFormModalProps = {
  open: boolean;
  mode: "create" | "edit";
  initialLink: CampaignLink | null;
  countryOptions: CountryOption[];
  countryGroups: CountryGroup[];
  onClose: () => void;
  onSuccess: (message: string) => Promise<void> | void;
};

function toDateTimeLocalValue(iso: string | null) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function addDaysLocalInput(days: number) {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  date.setSeconds(0, 0);
  return toDateTimeLocalValue(date.toISOString());
}

export function LinkFormModal({
  open,
  mode,
  initialLink,
  countryOptions,
  countryGroups,
  onClose,
  onSuccess,
}: LinkFormModalProps) {
  const [name, setName] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [status, setStatus] = useState<LinkStatus>("active");
  const [verificationMode, setVerificationMode] = useState<VerificationMode>("smart");
  const [expiresAt, setExpiresAt] = useState("");
  const [selectedCountries, setSelectedCountries] = useState<string[]>(["IN"]);
  const [countryQuery, setCountryQuery] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    setCountryQuery("");
    if (mode === "edit" && initialLink) {
      setName(initialLink.name);
      setTargetUrl(initialLink.targetUrl);
      setStatus(initialLink.status);
      setVerificationMode(initialLink.verificationMode ?? "fast");
      setExpiresAt(toDateTimeLocalValue(initialLink.expiresAt));
      setSelectedCountries(initialLink.allowedCountries);
    } else {
      setName("");
      setTargetUrl("");
      setStatus("active");
      setVerificationMode("smart");
      setExpiresAt("");
      setSelectedCountries(["IN"]);
    }
  }, [open, mode, initialLink]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !isSubmitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isSubmitting, onClose]);

  const filteredCountries = useMemo(() => {
    const q = countryQuery.trim().toLowerCase();
    if (!q) return countryOptions;
    return countryOptions.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.region.toLowerCase().includes(q),
    );
  }, [countryOptions, countryQuery]);

  if (!open) return null;

  function toggleCountry(code: string) {
    setSelectedCountries((current) =>
      current.includes(code)
        ? current.filter((item) => item !== code)
        : [...current, code],
    );
  }

  function applyGroup(countries: string[]) {
    setSelectedCountries((current) =>
      Array.from(new Set([...current, ...countries])),
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");

    if (selectedCountries.length === 0) {
      setError("请至少选择一个允许访问的国家或地区。");
      return;
    }

    setIsSubmitting(true);
    const expiresAtIso = expiresAt ? new Date(expiresAt).toISOString() : null;

    try {
      const url =
        mode === "edit" && initialLink
          ? `/api/links/${encodeURIComponent(initialLink.id)}`
          : "/api/links";
      const method = mode === "edit" ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name,
          targetUrl,
          allowedCountries: selectedCountries,
          verificationMode,
          expiresAt: expiresAtIso,
          ...(mode === "edit" ? { status } : {}),
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        link?: CampaignLink;
      };

      if (!response.ok) {
        setError(
          payload.error ??
            (mode === "edit" ? "更新短链失败，请重试。" : "创建短链失败，请重试。"),
        );
        return;
      }

      const msg =
        mode === "edit"
          ? `已更新推广短链「${payload.link?.name ?? name}」`
          : `已创建推广短链 /r/${payload.link?.slug ?? ""}`;

      await onSuccess(msg);
      onClose();
    } catch {
      setError("网络请求失败，请检查服务是否正常运行。");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="link-form-modal-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div className="modal-card modal-lg">
        <div className="modal-header">
          <div>
            <p className="modal-kicker">
              {mode === "edit" ? "编辑推广配置" : "新建地域分流规则"}
            </p>
            <h2 id="link-form-modal-title">
              {mode === "edit"
                ? `编辑短链 · /r/${initialLink?.slug ?? ""}`
                : "新建推广短链"}
            </h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="关闭弹窗"
          >
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-body">
          {error ? (
            <div className="alert-banner error" role="alert">
              {error}
            </div>
          ) : null}

          <div className="form-grid-2">
            <label className="field">
              <span className="field-label">推广活动名称</span>
              <input
                className="text-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：印度 Q4 获客投放 - 渠道 A"
                maxLength={120}
              />
            </label>

            {mode === "edit" ? (
              <div className="field">
                <span className="field-label">投放状态</span>
                <div className="segmented-control">
                  <button
                    type="button"
                    className={status === "active" ? "seg-btn active" : "seg-btn"}
                    onClick={() => setStatus("active")}
                  >
                    启用中
                  </button>
                  <button
                    type="button"
                    className={status === "disabled" ? "seg-btn active" : "seg-btn"}
                    onClick={() => setStatus("disabled")}
                  >
                    已停用
                  </button>
                </div>
              </div>
            ) : (
              <div className="field">
                <span className="field-label">分流策略</span>
                <div className="readonly-pill">命中允许区域 302 放行 · 其余跳转备用页</div>
              </div>
            )}
          </div>

          <label className="field">
            <span className="field-label">
              目标落地页网址 <em className="required-mark">*</em>
            </span>
            <input
              className="text-input"
              required
              value={targetUrl}
              onChange={(event) => setTargetUrl(event.target.value)}
              placeholder="https://example.com/landing-page"
              inputMode="url"
            />
            <span className="field-hint">仅支持公网可访问的 HTTP / HTTPS 链接，自动拦截内网地址。</span>
          </label>

          <div className="field">
            <span className="field-label">
              地域判断模式（3 档拦截策略） <em className="required-mark">*</em>
            </span>
            <div className="mode-selector-grid" role="radiogroup" aria-label="地域判断模式">
              {VERIFICATION_MODE_OPTIONS.map((opt) => {
                const active = verificationMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    className={active ? `mode-card selected mode-${opt.id}` : `mode-card mode-${opt.id}`}
                    onClick={() => setVerificationMode(opt.id)}
                  >
                    <div className="mode-card-top">
                      <strong>{opt.label}</strong>
                      <span className={`mode-badge mode-badge-${opt.id}`}>{opt.badge}</span>
                    </div>
                    <p className="mode-card-desc">{opt.description}</p>
                    <div className="mode-card-tags">
                      {opt.highlights.map((tag) => (
                        <span key={tag} className="mode-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field">
            <div className="field-header-row">
              <span className="field-label">有效期设置（可选）</span>
              <div className="quick-pills">
                <button
                  type="button"
                  className={expiresAt === "" ? "mini-pill active" : "mini-pill"}
                  onClick={() => setExpiresAt("")}
                >
                  永久有效
                </button>
                <button
                  type="button"
                  className="mini-pill"
                  onClick={() => setExpiresAt(addDaysLocalInput(7))}
                >
                  7 天后
                </button>
                <button
                  type="button"
                  className="mini-pill"
                  onClick={() => setExpiresAt(addDaysLocalInput(30))}
                >
                  30 天后
                </button>
                <button
                  type="button"
                  className="mini-pill"
                  onClick={() => setExpiresAt(addDaysLocalInput(90))}
                >
                  90 天后
                </button>
              </div>
            </div>
            <input
              type="datetime-local"
              className="text-input"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
          </div>

          <div className="field">
            <div className="field-header-row">
              <div>
                <span className="field-label">
                  允许访问的国家或地区 <em className="required-mark">*</em>
                </span>
                <span className="field-subcount">
                  已选 <strong>{selectedCountries.length}</strong> / {countryOptions.length}
                </span>
              </div>
              <div className="quick-pills">
                {countryGroups.map((group) => (
                  <button
                    type="button"
                    key={group.id}
                    className="mini-pill"
                    onClick={() => applyGroup(group.countries)}
                  >
                    + {group.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="mini-pill"
                  onClick={() =>
                    setSelectedCountries(countryOptions.map((c) => c.code))
                  }
                >
                  全选
                </button>
                <button
                  type="button"
                  className="mini-pill"
                  onClick={() => setSelectedCountries([])}
                >
                  清空
                </button>
              </div>
            </div>

            <input
              className="text-input compact-input"
              value={countryQuery}
              onChange={(event) => setCountryQuery(event.target.value)}
              placeholder="快速搜索国家名称、两位代码或大区（如 IN / 印度 / 东南亚）..."
            />

            <div className="country-selector-grid">
              {filteredCountries.map((country) => {
                const selected = selectedCountries.includes(country.code);
                return (
                  <button
                    type="button"
                    key={country.code}
                    className={
                      selected ? "country-tile selected" : "country-tile"
                    }
                    onClick={() => toggleCountry(country.code)}
                    aria-pressed={selected}
                  >
                    <span className="country-code-chip">{country.code}</span>
                    <span className="country-tile-text">
                      <strong>{country.name}</strong>
                      <small>{country.region}</small>
                    </span>
                  </button>
                );
              })}
              {filteredCountries.length === 0 ? (
                <div className="country-empty">未找到匹配的国家或地区</div>
              ) : null}
            </div>
          </div>

          <div className="modal-footer">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onClose}
              disabled={isSubmitting}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={isSubmitting}
            >
              {isSubmitting
                ? mode === "edit"
                  ? "保存中..."
                  : "创建中..."
                : mode === "edit"
                  ? "保存修改"
                  : "创建推广短链"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
