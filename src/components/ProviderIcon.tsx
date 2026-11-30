import { Mail } from "lucide-react";
import { uiText, useUiLanguage } from "@/i18n";
import gmailSvg from "@/assets/providers/gmail.svg";
import outlookSvg from "@/assets/providers/outlook.svg";
import icloudSvg from "@/assets/providers/icloud.svg";
import qqSvg from "@/assets/providers/qq.svg";
import netease163Svg from "@/assets/providers/netease163.svg";
import netease126Svg from "@/assets/providers/netease126.svg";
import fastmailSvg from "@/assets/providers/fastmail.svg";
import yahooSvg from "@/assets/providers/yahoo.svg";
import zohoSvg from "@/assets/providers/zoho.svg";
import exmailSvg from "@/assets/providers/exmail.svg";
import aliyunSvg from "@/assets/providers/aliyun.svg";
import feishuSvg from "@/assets/providers/feishu.svg";
import imapSvg from "@/assets/providers/imap.svg";
import waftIcon from "@/assets/providers/waft.png";
import type { ProviderKind } from "@/types/mail";
import { cn } from "@/lib/cn";

const PROVIDER_ASSETS: Record<ProviderKind, { src: string; alt: string; monochrome?: boolean }> = {
  gmail: { src: gmailSvg, alt: "Gmail" },
  outlook: { src: outlookSvg, alt: "Outlook" },
  icloud: { src: icloudSvg, alt: "iCloud Mail" },
  qq: { src: qqSvg, alt: "QQ 邮箱" },
  netease163: { src: netease163Svg, alt: "网易 163 邮箱" },
  netease126: { src: netease126Svg, alt: "网易 126 邮箱" },
  fastmail: { src: fastmailSvg, alt: "Fastmail" },
  yahoo: { src: yahooSvg, alt: "Yahoo Mail" },
  zoho: { src: zohoSvg, alt: "Zoho Mail" },
  exmailQq: { src: exmailSvg, alt: "腾讯企业邮" },
  aliyunQiye: { src: aliyunSvg, alt: "阿里企业邮" },
  feishu: { src: feishuSvg, alt: "飞书邮箱" },
  customImap: { src: imapSvg, alt: "IMAP / SMTP", monochrome: true },
  demo: { src: waftIcon, alt: "Waft" },
};

export function ProviderIcon({
  provider,
  size = 20,
  className,
}: {
  provider: ProviderKind;
  size?: number;
  className?: string;
}) {
  useUiLanguage();
  const asset = PROVIDER_ASSETS[provider] ?? PROVIDER_ASSETS.customImap;

  if (provider === "customImap" || asset.monochrome) {
    return (
      <Mail
        aria-label={uiText(asset.alt)}
        width={size}
        height={size}
        strokeWidth={1.75}
        className={cn("inline-block shrink-0 text-[var(--waftmail-ink-2)]", className)}
      />
    );
  }

  return (
    <img
      src={asset.src}
      alt={uiText(asset.alt)}
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={cn("inline-block shrink-0 object-contain select-none", className)}
    />
  );
}
