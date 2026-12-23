import { redirect } from "next/navigation";
import { Dashboard } from "@/components/dashboard";
import { getAdminAuthMode, isServerSessionAuthenticated } from "@/lib/auth";
import { COUNTRY_OPTIONS } from "@/lib/countries";
import { getConfiguredSiteOrigin } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export default async function Home() {
  const authMode = getAdminAuthMode();

  if (authMode === "unconfigured_prod") {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="auth-brand">
            <div className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="9" />
                <path d="M3.6 9h16.8M3.6 15h16.8M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
              </svg>
            </div>
            <div>
              <h1>GeoLink 管理控制台已锁定</h1>
              <p>生产环境安全保护已生效</p>
            </div>
          </div>
          <div className="alert-banner error" role="alert">
            服务端尚未配置 <code>ADMIN_PASSWORD</code> 环境变量，管理后台与配置接口已自动禁止未授权访问。
          </div>
          <p className="auth-help">
            请在服务器环境变量或 <code>.env</code> 文件中设置强密码 <code>ADMIN_PASSWORD</code>（同时建议配置 <code>GEO_VERIFY_SECRET</code>），保存后重启服务即可登录。短链跳转路由 <code>/r/[slug]</code> 不受影响。
          </p>
        </section>
      </main>
    );
  }

  if (authMode === "enabled") {
    const authed = await isServerSessionAuthenticated();
    if (!authed) {
      redirect("/login");
    }
  }

  return (
    <Dashboard
      countryOptions={COUNTRY_OPTIONS}
      authMode={authMode}
      publicOrigin={getConfiguredSiteOrigin()}
    />
  );
}
