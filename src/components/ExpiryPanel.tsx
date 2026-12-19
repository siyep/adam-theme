import { memo } from "react";
import type { ExpiryView, RegionView } from "../dstatus-theme";
import { getSdk, RegionIcon } from "../sdk";

export interface ExpiryNoticeItem {
  sid: string;
  name: string;
  region: RegionView;
  expiry: ExpiryView;
  daysLeft: number;
}

export interface ExpiryNoticeSummary {
  mode: "urgent" | "upcoming" | "permanent" | "none" | "hidden";
  urgentCount: number;
  expiredCount: number;
  permanentCount: number;
  items: ExpiryNoticeItem[];
}

export interface ExpiryPanelProps {
  total: number;
  live: boolean;
  expirySummary: ExpiryNoticeSummary;
  onShowUrgentFilter?: () => void;
}

export const ExpiryPanel = memo(function ExpiryPanel({
  total,
  live,
  expirySummary,
  onShowUrgentFilter,
}: ExpiryPanelProps) {
  const ds = getSdk();
  const fm = ds.format;
  const idle = total === 0 || !live;
  const isUrgent = expirySummary.mode === "urgent";
  const hasExpired = expirySummary.expiredCount > 0;

  return (
    <div className="atlas-expiry">
      <div className="obs-expiry-panel">
        <div className="obs-expiry-head">
          <span className="obs-expiry-title">
            <span
              className={`obs-pulse-dot ${
                hasExpired ? "is-critical" : isUrgent ? "is-warn" : idle ? "is-idle" : ""
              }`}
            />
            <span>{isUrgent ? "续费提醒" : "最近到期"}</span>
          </span>

          {isUrgent ? (
            onShowUrgentFilter ? (
              <button
                type="button"
                onClick={onShowUrgentFilter}
                className={`obs-expiry-badge ${hasExpired ? "is-critical" : "is-warn"} cursor-pointer`}
                title="点击筛选 30 天内需续费节点"
              >
                {expirySummary.urgentCount} 台不足 30 天
              </button>
            ) : (
              <span className={`obs-expiry-badge ${hasExpired ? "is-critical" : "is-warn"}`}>
                {expirySummary.urgentCount} 台不足 30 天
              </span>
            )
          ) : expirySummary.mode === "upcoming" ? (
            <span className="obs-expiry-badge is-ok">余期充足 · 最近 3 台</span>
          ) : expirySummary.mode === "permanent" ? (
            <span className="obs-expiry-badge is-ok">永久有效</span>
          ) : (
            <span className="obs-expiry-badge is-muted">到期监测</span>
          )}
        </div>

        {expirySummary.items.length > 0 ? (
          <ul className="obs-expiry-list" aria-label={isUrgent ? "即将到期节点" : "剩余时间最少节点"}>
            {expirySummary.items.map((item) => {
              const remText = fm.expiry(item.expiry, "remaining").text;
              const labelText = item.expiry.state === "active" ? `剩 ${remText}` : remText;
              const toneCls =
                item.expiry.state === "expired" || item.expiry.state === "today" || item.daysLeft <= 7
                  ? "is-critical"
                  : item.daysLeft < 30
                    ? "is-warn"
                    : "is-ok";
              const dateHint = item.expiry.at
                ? `${item.name} · ${fm.expiry(item.expiry, "date").fullText}`
                : item.name;
              return (
                <li key={item.sid}>
                  <a
                    href={ds.router.href("node", { sid: item.sid })}
                    className="obs-expiry-row"
                    title={dateHint}
                  >
                    <span className="obs-expiry-node">
                      <RegionIcon region={item.region} size="sm" />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className={`obs-expiry-days font-mono tabular-nums ${toneCls}`}>{labelText}</span>
                  </a>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="obs-expiry-empty">
            {expirySummary.mode === "permanent"
              ? `全站 ${expirySummary.permanentCount} 台永久节点 · 无需续费`
              : expirySummary.mode === "hidden"
                ? "站点未公开节点到期字段"
                : total === 0
                  ? "等待节点接入"
                  : "所有节点均未设置到期时间"}
          </div>
        )}
      </div>
    </div>
  );
});
