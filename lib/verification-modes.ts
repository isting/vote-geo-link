import type { BlockReason, VerificationMode } from "./types";

export type VerificationModeMeta = {
  id: VerificationMode;
  label: string;
  shortLabel: string;
  badge: string;
  description: string;
  highlights: string[];
};

export const VERIFICATION_MODE_OPTIONS: VerificationModeMeta[] = [
  {
    id: "fast",
    label: "极速 IP 模式",
    shortLabel: "极速 IP",
    badge: "302 秒跳",
    description:
      "仅校验服务端 IP 归属国家，不经过中转页、不拦截 VPN，适合测试与追求极致转化。",
    highlights: ["零中转延迟", "允许 VPN 测试", "仅 IP 校验"]
  },
  {
    id: "smart",
    label: "智能防伪模式",
    shortLabel: "智能防伪",
    badge: "推荐 · 无感",
    description:
      "极简 H5 无感核验（不弹定位框），拦截机房/商业 VPN、时区不符、明显外语冲突与跨国跳变。",
    highlights: ["拦机房 / VPN", "印度 IST 时区核验", "无弹窗低流失"]
  },
  {
    id: "strict",
    label: "严格定位模式",
    shortLabel: "严格定位",
    badge: "高防刷 · GPS",
    description:
      "在智能防伪基础上要求手机 H5 授权 GPS 定位，离线校验经纬度落入允许国家边界。",
    highlights: ["全部无感风控", "GPS 国家边界", "防住宅代理 + 改时区"]
  }
];

export const VERIFICATION_MODE_MAP: Record<VerificationMode, VerificationModeMeta> = {
  fast: VERIFICATION_MODE_OPTIONS[0],
  smart: VERIFICATION_MODE_OPTIONS[1],
  strict: VERIFICATION_MODE_OPTIONS[2]
};

export const BLOCK_REASON_LABELS: Record<BlockReason, string> = {
  country_blocked: "IP 国家不在白名单",
  network_unavailable: "暂时无法核验 IP 网络类型",
  datacenter_vpn: "机房 / 商业 VPN 网络",
  timezone_mismatch: "设备时区与目标国不符",
  language_mismatch: "设备语言与目标国冲突",
  automation_detected: "疑似脚本 / 自动化环境",
  impossible_travel: "同设备短时跨国切 IP",
  gps_denied: "未授权或无法获取定位",
  gps_invalid: "定位坐标异常",
  gps_mismatch: "GPS 位置不在允许国家内",
  invalid_token: "校验会话已过期或无效"
};
