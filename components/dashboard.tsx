"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { AdminAuthMode } from "@/lib/auth";
import type { CountryOption } from "@/lib/countries";
import type { CampaignLink, LinkStats, VerificationMode } from "@/lib/types";
import {
  VERIFICATION_MODE_MAP,
  VERIFICATION_MODE_OPTIONS
} from "@/lib/verification-modes";
import { LinkDetailDrawer } from "./link-detail-drawer";
import { LinkFormModal } from "./link-form-modal";

type DashboardProps = {
  countryOptions: CountryOption[];
  authMode: AdminAuthMode;
  publicOrigin: string | null;
};

type StatusFilter = "all" | "active" | "disabled" | "expired";
type SortOption =
  | "created_desc"
  | "created_asc"
  | "visits_desc"
  | "rate_desc"
  | "recent_active";

function isExpired(link: CampaignLink) {
  return Boolean(link.expiresAt && new Date(link.expiresAt).getTime() <= Date.now());
}

function getEffectiveStatus(link: CampaignLink): "active" | "disabled" | "expired" {
  if (link.status === "disabled") return "disabled";
  if (isExpired(link)) return "expired";
  return "active";
}

function formatDateShort(iso: string | null) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRelativeExpiry(iso: string | null) {
  if (!iso) return "永久有效";
  const diff = new Date(iso).getTime() - Date.now();
  if (diff <= 0) return "已过期";
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours < 24) return `${Math.max(1, hours)} 小时后到期`;
  const days = Math.ceil(hours / 24);
  return `${days} 天后到期`;
}

function buildPageNumbers(current: number, total: number): Array<number | "..."> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages: Array<number | "..."> = [1];
  if (current > 3) pages.push("...");
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let p = start; p <= end; p += 1) {
    pages.push(p);
  }
  if (current < total - 2) pages.push("...");
  pages.push(total);
  return pages;
}

export function Dashboard({ countryOptions, authMode, publicOrigin }: DashboardProps) {
  const router = useRouter();
  const [stats, setStats] = useState<LinkStats[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>("");
  const [browserOrigin, setBrowserOrigin] = useState("");
  const origin = publicOrigin ?? browserOrigin;

  // Filters, sorting, pagination
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [modeFilter, setModeFilter] = useState<"all" | VerificationMode>("all");
  const [countryFilter, setCountryFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<SortOption>("created_desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Modals, drawer & feedback
  const [formOpen, setFormOpen] = useState(false);
  const [formMode, setFormMode] = useState<"create" | "edit">("create");
  const [editingLink, setEditingLink] = useState<CampaignLink | null>(null);
  const [detailLinkId, setDetailLinkId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<LinkStats | null>(null);
  const [busyLinkId, setBusyLinkId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; text: string } | null>(
    null,
  );

  const countryNameMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of countryOptions) {
      map[c.code] = c.name;
    }
    return map;
  }, [countryOptions]);

  const showToast = useCallback((text: string, type: "success" | "error" = "success") => {
    setToast({ text, type });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const handleUnauthorized = useCallback(() => {
    router.replace("/login");
    router.refresh();
  }, [router]);

  const refreshStats = useCallback(async (silent = false) => {
    if (!silent) setIsRefreshing(true);
    try {
      const response = await fetch("/api/stats", { cache: "no-store" });
      if (response.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!response.ok) throw new Error("fetch failed");
      const payload = (await response.json()) as { stats: LinkStats[] };
      setStats(payload.stats);
      setLastUpdated(
        new Date().toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      );
    } catch {
      showToast("获取推广统计数据失败，请稍后重试。", "error");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [handleUnauthorized, showToast]);

  useEffect(() => {
    if (!deleteTarget) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !busyLinkId) {
        setDeleteTarget(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteTarget, busyLinkId]);

  async function handleLogout() {
    setIsLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.replace("/login");
      router.refresh();
    } finally {
      setIsLoggingOut(false);
    }
  }

  useEffect(() => {
    setBrowserOrigin(window.location.origin);
    void refreshStats(true);
  }, [refreshStats]);

  // Executive summary metrics
  const summary = useMemo(() => {
    let activeLinks = 0;
    let disabledLinks = 0;
    let expiredLinks = 0;
    let totalVisits = 0;
    let allowedVisits = 0;
    let fallbackVisits = 0;
    let visits24h = 0;
    const countryTotals = new Map<string, number>();

    for (const item of stats) {
      const st = getEffectiveStatus(item.link);
      if (st === "active") activeLinks += 1;
      else if (st === "disabled") disabledLinks += 1;
      else expiredLinks += 1;

      totalVisits += item.totalVisits;
      allowedVisits += item.allowedVisits;
      fallbackVisits += item.fallbackVisits;
      visits24h += item.visits24h;

      for (const c of item.countries) {
        countryTotals.set(
          c.countryCode,
          (countryTotals.get(c.countryCode) ?? 0) + c.total,
        );
      }
    }

    const allowRate =
      totalVisits > 0 ? Math.round((allowedVisits / totalVisits) * 1000) / 10 : 0;
    const fallbackRate =
      totalVisits > 0 ? Math.round((fallbackVisits / totalVisits) * 1000) / 10 : 0;

    const topCountries = Array.from(countryTotals.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);

    return {
      totalLinks: stats.length,
      activeLinks,
      disabledLinks,
      expiredLinks,
      totalVisits,
      allowedVisits,
      fallbackVisits,
      visits24h,
      allowRate,
      fallbackRate,
      topCountries,
    };
  }, [stats]);

  // Filtered & sorted rows
  const filteredStats = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = stats.filter((item) => {
      if (statusFilter !== "all" && getEffectiveStatus(item.link) !== statusFilter) {
        return false;
      }

      if (modeFilter !== "all" && (item.link.verificationMode ?? "fast") !== modeFilter) {
        return false;
      }

      if (
        countryFilter !== "all" &&
        !item.link.allowedCountries.includes(countryFilter)
      ) {
        return false;
      }

      if (q) {
        const matchesName = item.link.name.toLowerCase().includes(q);
        const matchesSlug = item.link.slug.toLowerCase().includes(q);
        const matchesUrl = item.link.targetUrl.toLowerCase().includes(q);
        if (!matchesName && !matchesSlug && !matchesUrl) {
          return false;
        }
      }

      return true;
    });

    return filtered.slice().sort((a, b) => {
      switch (sortBy) {
        case "created_asc":
          return a.link.createdAt.localeCompare(b.link.createdAt);
        case "visits_desc":
          return b.totalVisits - a.totalVisits;
        case "rate_desc": {
          const rateA = a.totalVisits > 0 ? a.allowedVisits / a.totalVisits : -1;
          const rateB = b.totalVisits > 0 ? b.allowedVisits / b.totalVisits : -1;
          return rateB - rateA;
        }
        case "recent_active":
          return (b.lastVisitAt ?? "").localeCompare(a.lastVisitAt ?? "");
        case "created_desc":
        default:
          return b.link.createdAt.localeCompare(a.link.createdAt);
      }
    });
  }, [stats, searchQuery, statusFilter, modeFilter, countryFilter, sortBy]);

  // Pagination calculation
  const totalFiltered = filteredStats.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const paginatedStats = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredStats.slice(start, start + pageSize);
  }, [filteredStats, safePage, pageSize]);

  const activeDetailItem = useMemo(
    () => stats.find((s) => s.link.id === detailLinkId) ?? null,
    [stats, detailLinkId],
  );

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    statusFilter !== "all" ||
    modeFilter !== "all" ||
    countryFilter !== "all" ||
    sortBy !== "created_desc";

  function resetFilters() {
    setSearchQuery("");
    setStatusFilter("all");
    setModeFilter("all");
    setCountryFilter("all");
    setSortBy("created_desc");
    setPage(1);
  }

  function openCreateModal() {
    setFormMode("create");
    setEditingLink(null);
    setFormOpen(true);
  }

  function openEditModal(link: CampaignLink) {
    setFormMode("edit");
    setEditingLink(link);
    setFormOpen(true);
  }

  async function handleCopyUrl(url: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement("textarea");
        input.value = url;
        input.setAttribute("readonly", "");
        input.style.position = "fixed";
        input.style.opacity = "0";
        document.body.appendChild(input);
        input.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(input);
        if (!copied) throw new Error("copy failed");
      }
      showToast(`已复制短链：${url}`);
    } catch {
      showToast("复制失败，请手动选中复制。", "error");
    }
  }

  async function handleToggleStatus(link: CampaignLink) {
    setBusyLinkId(link.id);
    const nextStatus = link.status === "active" ? "disabled" : "active";
    try {
      const response = await fetch(`/api/links/${encodeURIComponent(link.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });

      if (response.status === 401) {
        handleUnauthorized();
        return;
      }

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        showToast(payload.error ?? "切换状态失败。", "error");
        return;
      }

      await refreshStats(true);
      showToast(
        nextStatus === "active"
          ? `已启用短链「${link.name}」`
          : `已停用短链「${link.name}」`,
      );
    } catch {
      showToast("网络请求失败，切换状态未成功。", "error");
    } finally {
      setBusyLinkId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setBusyLinkId(target.link.id);

    try {
      const response = await fetch(
        `/api/links/${encodeURIComponent(target.link.id)}`,
        { method: "DELETE" },
      );

      if (response.status === 401) {
        handleUnauthorized();
        return;
      }

      if (!response.ok) {
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        showToast(payload.error ?? "删除短链失败。", "error");
        return;
      }

      if (detailLinkId === target.link.id) {
        setDetailLinkId(null);
      }
      setDeleteTarget(null);
      await refreshStats(true);
      showToast(`已删除推广短链「${target.link.name}」`);
    } catch {
      showToast("网络请求失败，删除短链未成功。", "error");
    } finally {
      setBusyLinkId(null);
    }
  }

  const startIndex = totalFiltered === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIndex = Math.min(safePage * pageSize, totalFiltered);

  return (
    <div className="console-root">
      {/* Top Corporate Bar */}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="9" />
                <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
              </svg>
            </div>
            <div>
              <div className="brand-title-row">
                <h1>GeoLink 地域分流管理平台</h1>
                <span className="env-pill">流量分发控制台</span>
                {authMode === "open_dev" ? (
                  <span className="env-pill env-pill-warn" title="本地开发未配置 ADMIN_PASSWORD，上线前请设置环境变量">
                    开发免密模式
                  </span>
                ) : null}
              </div>
              <p className="brand-subtitle">
                全球推广短链调度、区域白名单策略与实时访问监控
              </p>
            </div>
          </div>

          <div className="topbar-actions">
            {lastUpdated ? (
              <span className="sync-indicator">
                <i className="sync-dot" />
                更新于 {lastUpdated}
              </span>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={isRefreshing}
              onClick={() => void refreshStats(false)}
            >
              <svg
                viewBox="0 0 20 20"
                width="15"
                height="15"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                className={isRefreshing ? "spin" : ""}
              >
                <path
                  d="M16.5 10a6.5 6.5 0 1 1-1.6-4.27M16.5 3.5v3.2h-3.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {isRefreshing ? "刷新中" : "刷新数据"}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={openCreateModal}
            >
              <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10 4v12M4 10h12" strokeLinecap="round" />
              </svg>
              新建推广短链
            </button>
            {authMode === "enabled" ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={isLoggingOut}
                onClick={() => void handleLogout()}
              >
                {isLoggingOut ? "退出中..." : "退出登录"}
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="console-main">
        {/* Executive Summary KPI Header */}
        <section className="kpi-grid" aria-label="推广数据汇总">
          <article className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-label">推广短链总数</span>
              <span className="kpi-icon indigo">
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M8.5 11.5l3-3M6.8 14.2l-1.5 1.5a2.8 2.8 0 0 1-4-4l2.5-2.5a2.8 2.8 0 0 1 4 0M13.2 5.8l1.5-1.5a2.8 2.8 0 1 1 4 4l-2.5 2.5a2.8 2.8 0 0 1-4 0" strokeLinecap="round" />
                </svg>
              </span>
            </div>
            <div className="kpi-value">{summary.totalLinks.toLocaleString()}</div>
            <div className="kpi-sub-pills">
              <span className="dot-stat emerald">启用 {summary.activeLinks}</span>
              <span className="dot-stat slate">停用 {summary.disabledLinks}</span>
              <span className="dot-stat amber">过期 {summary.expiredLinks}</span>
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-label">累计访问量 (PV)</span>
              <span className="kpi-icon blue">
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M3 14l4.5-4.5 3.5 3.5L17 7M13 7h4v4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </div>
            <div className="kpi-value">{summary.totalVisits.toLocaleString()}</div>
            <div className="kpi-footer">
              <span className="trend-chip">近 24h +{summary.visits24h}</span>
              <span className="kpi-muted">全渠道点击统计</span>
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-label">放行有效跳转</span>
              <span className="kpi-icon emerald">
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M4.5 10.5l3.5 3.5 7.5-8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </div>
            <div className="kpi-value-row">
              <span className="kpi-value">{summary.allowedVisits.toLocaleString()}</span>
              <span className="kpi-rate emerald">{summary.allowRate}%</span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill emerald"
                style={{ width: `${summary.allowRate}%` }}
              />
            </div>
          </article>

          <article className="kpi-card">
            <div className="kpi-head">
              <span className="kpi-label">备用页拦截</span>
              <span className="kpi-icon amber">
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M10 3l7 13H3L10 3zM10 8.5v3M10 13.8h.01" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </div>
            <div className="kpi-value-row">
              <span className="kpi-value">{summary.fallbackVisits.toLocaleString()}</span>
              <span className="kpi-rate amber">{summary.fallbackRate}%</span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill amber"
                style={{ width: `${summary.fallbackRate}%` }}
              />
            </div>
          </article>

          <article className="kpi-card kpi-card-wide">
            <div className="kpi-head">
              <span className="kpi-label">热门来源国家 / 地区</span>
              <span className="kpi-icon slate">
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M3 16h14M5 16V9m5 7V4m5 12v-5" strokeLinecap="round" />
                </svg>
              </span>
            </div>
            {summary.topCountries.length === 0 ? (
              <p className="kpi-empty">暂无地区访问分布</p>
            ) : (
              <div className="top-countries-list">
                {summary.topCountries.map((entry) => {
                  const share =
                    summary.totalVisits > 0
                      ? Math.round((entry.count / summary.totalVisits) * 100)
                      : 0;
                  const label =
                    entry.code === "ZZ"
                      ? "未知/本地"
                      : countryNameMap[entry.code] ?? entry.code;
                  return (
                    <div key={entry.code} className="top-country-row">
                      <span className="country-inline">
                        <span className="code-pill">{entry.code}</span>
                        <span>{label}</span>
                      </span>
                      <span className="top-country-num">
                        {entry.count} <small>({share}%)</small>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </article>
        </section>

        {/* Data List Panel */}
        <section className="table-card" aria-label="推广短链列表">
          {/* Status Tabs + Result Count */}
          <div className="table-header-bar">
            <div className="status-tabs" role="tablist" aria-label="按状态筛选">
              {(
                [
                  { id: "all", label: "全部短链", count: summary.totalLinks },
                  { id: "active", label: "启用中", count: summary.activeLinks },
                  { id: "disabled", label: "已停用", count: summary.disabledLinks },
                  { id: "expired", label: "已过期", count: summary.expiredLinks },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === tab.id}
                  className={statusFilter === tab.id ? "tab-btn active" : "tab-btn"}
                  onClick={() => {
                    setStatusFilter(tab.id);
                    setPage(1);
                  }}
                >
                  {tab.label}
                  <span className="tab-count">{tab.count}</span>
                </button>
              ))}
            </div>

            <div className="table-meta-summary">
              当前匹配 <strong>{totalFiltered}</strong> 条推广记录
            </div>
          </div>

          {/* Search & Filter Toolbar */}
          <div className="filter-toolbar">
            <div className="search-box">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                <circle cx="9" cy="9" r="5.5" />
                <path d="M13.5 13.5L17 17" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value);
                  setPage(1);
                }}
                placeholder="搜索推广名称、短链代码或目标网址..."
              />
            </div>

            <div className="filter-controls">
              <label className="select-wrap">
                <span>判断模式</span>
                <select
                  value={modeFilter}
                  onChange={(event) => {
                    setModeFilter(event.target.value as "all" | VerificationMode);
                    setPage(1);
                  }}
                >
                  <option value="all">全部模式</option>
                  {VERIFICATION_MODE_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="select-wrap">
                <span>放行区域</span>
                <select
                  value={countryFilter}
                  onChange={(event) => {
                    setCountryFilter(event.target.value);
                    setPage(1);
                  }}
                >
                  <option value="all">全部国家 / 地区</option>
                  {countryOptions.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code} · {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="select-wrap">
                <span>排序方式</span>
                <select
                  value={sortBy}
                  onChange={(event) => {
                    setSortBy(event.target.value as SortOption);
                    setPage(1);
                  }}
                >
                  <option value="created_desc">创建时间（最新）</option>
                  <option value="created_asc">创建时间（最早）</option>
                  <option value="visits_desc">访问量最高</option>
                  <option value="rate_desc">放行率最高</option>
                  <option value="recent_active">最近访问活跃</option>
                </select>
              </label>

              {hasActiveFilters ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={resetFilters}
                >
                  重置筛选
                </button>
              ) : null}
            </div>
          </div>

          {/* Enterprise Data Table */}
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ minWidth: 270 }}>推广活动 / 短链信息</th>
                  <th style={{ minWidth: 140 }}>状态与有效期</th>
                  <th style={{ minWidth: 175 }}>允许放行区域</th>
                  <th style={{ minWidth: 195 }}>流量表现与放行率</th>
                  <th style={{ minWidth: 165 }}>来源地区 Top 3</th>
                  <th style={{ minWidth: 155 }}>时间记录</th>
                  <th className="th-actions" style={{ minWidth: 195 }}>
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {isLoading ? (
                  Array.from({ length: 4 }).map((_, idx) => (
                    <tr key={idx} className="skeleton-row">
                      <td colSpan={7}>
                        <div className="skeleton-bar" />
                      </td>
                    </tr>
                  ))
                ) : paginatedStats.length === 0 ? (
                  <tr>
                    <td colSpan={7}>
                      <div className="empty-state">
                        <div className="empty-icon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6">
                            <rect x="3" y="4" width="18" height="16" rx="2" />
                            <path d="M3 10h18M9 15h6" strokeLinecap="round" />
                          </svg>
                        </div>
                        <h3>
                          {hasActiveFilters
                            ? "未找到符合条件的推广短链"
                            : "尚未创建任何推广短链"}
                        </h3>
                        <p>
                          {hasActiveFilters
                            ? "请尝试调整搜索关键词、状态或放行国家筛选条件。"
                            : "点击右上角「新建推广短链」，配置目标网址与允许访问的国家白名单。"}
                        </p>
                        {hasActiveFilters ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={resetFilters}
                          >
                            清空全部筛选条件
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={openCreateModal}
                          >
                            立即创建第一条短链
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedStats.map((item) => {
                    const { link } = item;
                    const effectiveStatus = getEffectiveStatus(link);
                    const statusText =
                      effectiveStatus === "active"
                        ? "启用中"
                        : effectiveStatus === "disabled"
                          ? "已停用"
                          : "已过期";
                    const fullShortUrl = `${origin}/r/${link.slug}`;
                    const allowRate =
                      item.totalVisits > 0
                        ? Math.round((item.allowedVisits / item.totalVisits) * 1000) /
                          10
                        : 0;
                    const isBusy = busyLinkId === link.id;
                    const visibleCountries = link.allowedCountries.slice(0, 3);
                    const hiddenCountryCount =
                      link.allowedCountries.length - visibleCountries.length;

                    return (
                      <tr
                        key={link.id}
                        className={effectiveStatus !== "active" ? "row-muted" : ""}
                      >
                        {/* 1. Campaign & Short Link */}
                        <td>
                          <div className="cell-campaign">
                            <button
                              type="button"
                              className="campaign-name-btn"
                              onClick={() => setDetailLinkId(link.id)}
                            >
                              {link.name}
                            </button>
                            <div className="short-link-line">
                              <a
                                href={`/r/${link.slug}`}
                                target="_blank"
                                rel="noreferrer"
                                className="short-link-anchor"
                                title={fullShortUrl}
                              >
                                /r/{link.slug}
                              </a>
                              <button
                                type="button"
                                className="copy-inline-btn"
                                title="复制完整短链"
                                onClick={() => void handleCopyUrl(fullShortUrl)}
                              >
                                复制
                              </button>
                            </div>
                            <div className="target-url-text" title={link.targetUrl}>
                              → {link.targetUrl}
                            </div>
                          </div>
                        </td>

                        {/* 2. Status & Expiry */}
                        <td>
                          <div className="cell-stack">
                            <div className="status-mode-row">
                              <span className={`badge badge-${effectiveStatus}`}>
                                <i className="badge-dot" />
                                {statusText}
                              </span>
                              <span
                                className={`mode-badge mode-badge-${link.verificationMode ?? "fast"}`}
                                title={
                                  VERIFICATION_MODE_MAP[link.verificationMode ?? "fast"]
                                    .description
                                }
                              >
                                {
                                  VERIFICATION_MODE_MAP[link.verificationMode ?? "fast"]
                                    .shortLabel
                                }
                              </span>
                            </div>
                            <span className="sub-text">
                              {formatRelativeExpiry(link.expiresAt)}
                            </span>
                            {link.expiresAt ? (
                              <span className="micro-text">
                                {formatDateShort(link.expiresAt)}
                              </span>
                            ) : null}
                          </div>
                        </td>

                        {/* 3. Allowed Countries */}
                        <td>
                          <div className="region-tags">
                            {visibleCountries.map((code) => (
                              <span
                                key={code}
                                className="region-tag"
                                title={countryNameMap[code] ?? code}
                              >
                                <strong>{code}</strong>
                                {countryNameMap[code] ? ` ${countryNameMap[code]}` : ""}
                              </span>
                            ))}
                            {hiddenCountryCount > 0 ? (
                              <span
                                className="region-tag more"
                                title={link.allowedCountries
                                  .slice(3)
                                  .map((c) => `${c} ${countryNameMap[c] ?? ""}`)
                                  .join("、")}
                              >
                                +{hiddenCountryCount}
                              </span>
                            ) : null}
                          </div>
                        </td>

                        {/* 4. Traffic & Rate */}
                        <td>
                          <div className="cell-traffic">
                            <div className="traffic-numbers">
                              <span className="traffic-total">
                                <strong>{item.totalVisits.toLocaleString()}</strong>
                                <small>次访问</small>
                              </span>
                              <span className="traffic-split">
                                <em className="text-emerald">放行 {item.allowedVisits}</em>
                                {" / "}
                                <em className="text-amber">拦截 {item.fallbackVisits}</em>
                              </span>
                            </div>
                            <div className="rate-cell">
                              <div className="progress-track sm">
                                <div
                                  className="progress-fill emerald"
                                  style={{ width: `${allowRate}%` }}
                                />
                              </div>
                              <span className="rate-text">{allowRate}%</span>
                            </div>
                          </div>
                        </td>

                        {/* 5. Top Visitor Countries */}
                        <td>
                          {item.countries.length === 0 ? (
                            <span className="sub-text">暂无访问</span>
                          ) : (
                            <div className="visitor-chips">
                              {item.countries.slice(0, 3).map((country) => (
                                <span
                                  key={country.countryCode}
                                  className="visitor-chip"
                                  title={`放行 ${country.allowed} / 拦截 ${country.fallback}`}
                                >
                                  <b>{country.countryCode}</b> {country.total}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>

                        {/* 6. Timestamps */}
                        <td>
                          <div className="cell-stack">
                            <span className="time-label">
                              创建：{formatDateShort(link.createdAt)}
                            </span>
                            <span className="micro-text">
                              活跃：
                              {item.lastVisitAt
                                ? formatDateShort(item.lastVisitAt)
                                : "暂无记录"}
                            </span>
                          </div>
                        </td>

                        {/* 7. Actions */}
                        <td className="td-actions">
                          <div className="row-actions">
                            <button
                              type="button"
                              className="row-action-btn"
                              onClick={() => setDetailLinkId(link.id)}
                            >
                              详情
                            </button>
                            <button
                              type="button"
                              className="row-action-btn"
                              disabled={isBusy}
                              onClick={() => openEditModal(link)}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="row-action-btn"
                              disabled={isBusy}
                              onClick={() => void handleToggleStatus(link)}
                            >
                              {link.status === "active" ? "停用" : "启用"}
                            </button>
                            <button
                              type="button"
                              className="row-action-btn danger"
                              disabled={isBusy}
                              onClick={() => setDeleteTarget(item)}
                            >
                              删除
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="pagination-bar">
            <div className="pagination-info">
              <span>
                显示第 <strong>{startIndex}</strong> - <strong>{endIndex}</strong> 条，共{" "}
                <strong>{totalFiltered}</strong> 条
              </span>
              <label className="pagesize-select">
                <span>每页</span>
                <select
                  value={pageSize}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                >
                  <option value={5}>5 条</option>
                  <option value={10}>10 条</option>
                  <option value={20}>20 条</option>
                  <option value={50}>50 条</option>
                </select>
              </label>
            </div>

            <div className="pagination-controls" aria-label="分页导航">
              <button
                type="button"
                className="page-btn"
                disabled={safePage <= 1}
                onClick={() => setPage(safePage - 1)}
              >
                上一页
              </button>

              {buildPageNumbers(safePage, totalPages).map((entry, index) =>
                entry === "..." ? (
                  <span key={`ellipsis-${index}`} className="page-ellipsis">
                    …
                  </span>
                ) : (
                  <button
                    key={entry}
                    type="button"
                    className={entry === safePage ? "page-btn active" : "page-btn"}
                    onClick={() => setPage(entry)}
                  >
                    {entry}
                  </button>
                ),
              )}

              <button
                type="button"
                className="page-btn"
                disabled={safePage >= totalPages}
                onClick={() => setPage(safePage + 1)}
              >
                下一页
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Detail Slide-over Drawer */}
      <LinkDetailDrawer
        item={activeDetailItem}
        origin={origin}
        countryNameMap={countryNameMap}
        onClose={() => setDetailLinkId(null)}
        onCopy={(url) => void handleCopyUrl(url)}
        onEdit={(link) => openEditModal(link)}
        onToggleStatus={(link) => void handleToggleStatus(link)}
        onDelete={(item) => setDeleteTarget(item)}
        isBusy={busyLinkId !== null && busyLinkId === activeDetailItem?.link.id}
        disableEscape={formOpen || Boolean(deleteTarget)}
      />

      {/* Create / Edit Modal (rendered after drawer and with higher z-index) */}
      <LinkFormModal
        open={formOpen}
        mode={formMode}
        initialLink={editingLink}
        countryOptions={countryOptions}
        onClose={() => setFormOpen(false)}
        onUnauthorized={handleUnauthorized}
        onSuccess={async (message) => {
          await refreshStats(true);
          showToast(message);
        }}
      />

      {/* Delete Confirm Modal */}
      {deleteTarget ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busyLinkId) {
              setDeleteTarget(null);
            }
          }}
        >
          <div className="modal-card modal-sm">
            <div className="modal-header">
              <div>
                <p className="modal-kicker danger-kicker">高风险操作确认</p>
                <h2 id="delete-modal-title">确认删除推广短链？</h2>
              </div>
            </div>
            <div className="modal-body">
              <p className="confirm-desc">
                即将删除推广短链 <strong>「{deleteTarget.link.name}」</strong>（
                <code>/r/{deleteTarget.link.slug}</code>）。
              </p>
              <div className="confirm-warning">
                该操作不可恢复，将同时清除关联的{" "}
                <strong>{deleteTarget.totalVisits}</strong> 条访问日志，已投放的短链访问将统一进入地区不可用备用页。
              </div>
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busyLinkId === deleteTarget.link.id}
                  onClick={() => setDeleteTarget(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busyLinkId === deleteTarget.link.id}
                  onClick={() => void handleConfirmDelete()}
                >
                  {busyLinkId === deleteTarget.link.id ? "删除中..." : "确认删除"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Toast Notification */}
      {toast ? (
        <div
          className={toast.type === "error" ? "toast toast-error" : "toast toast-success"}
          role="status"
          aria-live="polite"
        >
          {toast.text}
        </div>
      ) : null}
    </div>
  );
}
