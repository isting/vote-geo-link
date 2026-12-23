import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { getAdminAuthMode, isServerSessionAuthenticated } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const authMode = getAdminAuthMode();

  if (authMode === "open_dev") {
    redirect("/");
  }

  if (authMode === "enabled" && (await isServerSessionAuthenticated())) {
    redirect("/");
  }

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
            <h1>GeoLink 地域分流管理平台</h1>
            <p>管理员身份验证</p>
          </div>
        </div>

        {authMode === "unconfigured_prod" ? (
          <>
            <div className="alert-banner error" role="alert">
              服务端尚未配置 <code>ADMIN_PASSWORD</code> 环境变量，当前无法登录。
            </div>
            <p className="auth-help">
              请在部署环境配置 <code>ADMIN_PASSWORD</code> 后重启应用。
            </p>
          </>
        ) : (
          <>
            <LoginForm />
            <p className="auth-help">
              密码由服务器环境变量 <code>ADMIN_PASSWORD</code> 控制，不会写入代码仓库。
            </p>
          </>
        )}
      </section>
    </main>
  );
}
