import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GeoLink 地域分流管理平台",
  description: "企业级地域分流推广短链运营控制台，支持国家白名单调度、实时监控与精细化管理。"
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
