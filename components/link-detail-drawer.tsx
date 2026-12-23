"use client";

import { useEffect } from "react";
import type { CampaignLink, LinkStats } from "@/lib/types";
import {
  BLOCK_REASON_LABELS,
  VERIFICATION_MODE_MAP
} from "@/lib/verification-modes";

type LinkDetailDrawerProps = {
  item: LinkStats | null;
  origin: string;
  countryNameMap: Record<string, string>;
  onClose: () => void;
  onCopy: (text: string) => void;
  onEdit: (link: CampaignLink) => void;
  onToggleStatus: (link: CampaignLink) => void;
  onDelete: (item: LinkStats) => void;
  isBusy: boolean;
  disableEscape?: boolean;
};

function formatDateTime(iso: string | null) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function summarizeUserAgent(ua: string) {
  if (!ua) return "未知客户端";
  const isMobile = /Mobile|Android|iPhone|iPad/i.test(ua);
  let browser = "其他浏览器";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = "Safari";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/curl|python|bot|spider/i.test(ua)) browser = "脚本/爬虫";

  let os = "";
  if (/iPhone|iPad|iOS/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  return [browser, os, isMobile ? "移动端" : "桌面端"]
    .filter(Boolean)
    .join(" · ");
}

export function LinkDetailDrawer({
  item,
  origin,
  countryNameMap,
  onClose,
  onCopy,
  onEdit,
  onToggleStatus,
  onDelete,
  isBusy,
  disableEscape = false,
}: LinkDetailDrawerProps) {
  useEffect(() => {
    if (!item || disableEscape) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [item, disableEscape, onClose]);

  if (!item) return null;

  const { link } = item;
  const modeMeta = VERIFICATION_MODE_MAP[link.verificationMode ?? "fast"];
  const expired = Boolean(
    link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now(),
  );
  const statusLabel =
    link.status === "disabled" ? "已停用" : expired ? "已过期" : "启用中";
  const statusVariant =
    link.status === "disabled"
      ? "disabled"
      : expired
        ? "expired"
        : "active";
  const shortUrl = `${origin}/r/${link.slug}`;
  const allowRate =
    item.totalVisits > 0
      ? Math.round((item.allowedVisits / item.totalVisits) * 1000) / 10
      : 0;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <aside className="drawer-panel">
        <div className="drawer-header">
          <div>
            <div className="drawer-title-row">
              <h2 id="drawer-title">{link.name}</h2>
              <span className={`badge badge-${statusVariant}`}>{statusLabel}</span>
              <span className={`mode-badge mode-badge-${modeMeta.id}`}>
                {modeMeta.label}
              </span>
            </div>
            <p className="drawer-subtitle">短链标识：/r/{link.slug}</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="关闭详情"
          >
            <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M5 5l10 10M15 5L5 15" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="drawer-actions-bar">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onCopy(shortUrl)}
          >
            复制短链
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isBusy}
            onClick={() => onEdit(link)}
          >
            编辑配置
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={isBusy}
            onClick={() => onToggleStatus(link)}
          >
            {link.status === "active" ? "停用短链" : "启用短链"}
          </button>
          <button
            type="button"
            className="btn btn-danger-ghost btn-sm"
            disabled={isBusy}
            onClick={() => onDelete(item)}
          >
            删除
          </button>
        </div>

        <div className="drawer-content">
          <section className="drawer-section">
            <h3>核心流量指标</h3>
            <div className="drawer-kpi-grid">
              <div className="drawer-kpi">
                <span>总访问量</span>
                <strong>{item.totalVisits.toLocaleString()}</strong>
                <small>近 24h +{item.visits24h}</small>
              </div>
              <div className="drawer-kpi">
                <span>放行跳转</span>
                <strong className="text-emerald">
                  {item.allowedVisits.toLocaleString()}
                </strong>
                <small>放行率 {allowRate}%</small>
              </div>
              <div className="drawer-kpi">
                <span>备用页拦截</span>
                <strong className="text-amber">
                  {item.fallbackVisits.toLocaleString()}
                </strong>
                <small>
                  占比{" "}
                  {item.totalVisits > 0
                    ? Math.round((item.fallbackVisits / item.totalVisits) * 1000) / 10
                    : 0}
                  %
                </small>
              </div>
              <div className="drawer-kpi">
                <span>覆盖来源地</span>
                <strong>{item.countries.length}</strong>
                <small>个国家/地区</small>
              </div>
            </div>
          </section>

          <section className="drawer-section">
            <h3>配置与元数据</h3>
            <dl className="meta-dl">
              <div>
                <dt>推广短链</dt>
                <dd>
                  <a
                    href={`/r/${link.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="link-inline"
                  >
                    {shortUrl}
                  </a>
                </dd>
              </div>
              <div>
                <dt>目标网址</dt>
                <dd className="break-all">{link.targetUrl}</dd>
              </div>
              <div>
                <dt>判断模式</dt>
                <dd>
                  <span className={`mode-badge mode-badge-${modeMeta.id}`}>
                    {modeMeta.label} · {modeMeta.badge}
                  </span>
                </dd>
              </div>
              <div>
                <dt>允许区域 ({link.allowedCountries.length})</dt>
                <dd className="tag-wrap">
                  {link.allowedCountries.map((code) => (
                    <span key={code} className="region-tag">
                      <strong>{code}</strong>
                      {countryNameMap[code] ? ` ${countryNameMap[code]}` : ""}
                    </span>
                  ))}
                </dd>
              </div>
              <div>
                <dt>创建时间</dt>
                <dd>{formatDateTime(link.createdAt)}</dd>
              </div>
              <div>
                <dt>有效期</dt>
                <dd>{link.expiresAt ? formatDateTime(link.expiresAt) : "永久有效"}</dd>
              </div>
              <div>
                <dt>最近访问</dt>
                <dd>{formatDateTime(item.lastVisitAt)}</dd>
              </div>
            </dl>
          </section>

          <section className="drawer-section">
            <h3>来源国家/地区分布</h3>
            {item.countries.length === 0 ? (
              <p className="empty-inline">暂无访问来源数据</p>
            ) : (
              <div className="subtable-wrap">
                <table className="subtable">
                  <thead>
                    <tr>
                      <th>国家/地区</th>
                      <th className="num">总访问</th>
                      <th className="num">放行</th>
                      <th className="num">拦截</th>
                      <th>放行率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.countries.map((country) => {
                      const rate =
                        country.total > 0
                          ? Math.round((country.allowed / country.total) * 100)
                          : 0;
                      const cname =
                        country.countryCode === "ZZ"
                          ? "未知 / 本地"
                          : countryNameMap[country.countryCode] ?? "其他地区";
                      return (
                        <tr key={country.countryCode}>
                          <td>
                            <span className="country-inline">
                              <span className="code-pill">{country.countryCode}</span>
                              {cname}
                            </span>
                          </td>
                          <td className="num">{country.total}</td>
                          <td className="num text-emerald">{country.allowed}</td>
                          <td className="num text-amber">{country.fallback}</td>
                          <td>
                            <div className="rate-cell">
                              <div className="progress-track sm">
                                <div
                                  className="progress-fill emerald"
                                  style={{ width: `${rate}%` }}
                                />
                              </div>
                              <span>{rate}%</span>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="drawer-section">
            <h3>最近访问日志（最多 20 条）</h3>
            {item.recentVisits.length === 0 ? (
              <p className="empty-inline">暂无访问记录</p>
            ) : (
              <div className="visit-log-list">
                {item.recentVisits.map((visit) => (
                  <div key={visit.id} className="visit-log-item">
                    <div className="visit-log-top">
                      <span
                        className={
                          visit.decision === "allowed"
                            ? "badge badge-active"
                            : "badge badge-expired"
                        }
                      >
                        {visit.decision === "allowed" ? "放行跳转" : "备用页拦截"}
                      </span>
                      <span className="code-pill">{visit.countryCode}</span>
                      {visit.blockReason ? (
                        <span className="reason-pill">
                          {BLOCK_REASON_LABELS[visit.blockReason] ?? visit.blockReason}
                        </span>
                      ) : null}
                      <span className="visit-time">
                        {formatDateTime(visit.createdAt)}
                      </span>
                    </div>
                    <div className="visit-log-meta">
                      <span>{summarizeUserAgent(visit.userAgent)}</span>
                      <span>IP 哈希：{visit.ipHash.slice(0, 10)}</span>
                    </div>
                    {visit.timezone || visit.isp ? (
                      <div className="visit-log-extra">
                        {visit.timezone ? <span>时区：{visit.timezone}</span> : null}
                        {visit.isp ? <span>网络：{visit.isp}</span> : null}
                      </div>
                    ) : null}
                    {visit.referer ? (
                      <div className="visit-referer" title={visit.referer}>
                        来源：{visit.referer}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
