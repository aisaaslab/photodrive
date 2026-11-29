"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/Button";
import { ageLabel, revenueRows } from "@/lib/shared/admin-overview";
import { formatMoney } from "@/lib/shared/money";
import { useAttention } from "@/components/admin/useAttention";

type Stats = {
  totalUsers: number;
  newUsers7d: number;
  newUsers30d: number;
  activeSubscriptions: number;
  monthlySubscriptions: number;
  yearlySubscriptions: number;
  compSubscriptions: number;
  freeCodeSignups: number;
  totalGalleries: number;
  newGalleries30d: number;
  revenueUsd: number;
  /** Major units per currency; other currencies are listed next to the USD figure, never added to it. */
  revenueByCurrency?: Record<string, number>;
  /** Exact minor-unit totals per currency (absent in numbers stored before S8-04). */
  revenueMinor?: Record<string, number>;
  paymentCount: number;
  expiringSoonCount: number;
  planCount: number;
  publicPlanCount: number;
};

type ExpiringUser = {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  expiresAt: number | null;
  daysLeft: number;
  planName: string | null;
};

type RecentUser = {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  createdAt: number | string | null;
  subscriptionActive: boolean;
};

function formatDate(ts: number | string | null | undefined) {
  if (!ts) return "—";
  const d = new Date(typeof ts === "number" ? ts : ts);
  return d.toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" });
}

function Avatar({ src, name }: { src?: string | null; name: string }) {
  const initials = name?.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={name} className="w-6 h-6 rounded-full ring-1 ring-line object-cover" />;
  }
  return (
    <div className="w-6 h-6 rounded-full bg-accent-deep/20 flex items-center justify-center text-[10px] font-bold text-accent ring-1 ring-accent-deep/20">
      {initials}
    </div>
  );
}

function StatCard({
  label,
  value,
  sub,
  icon,
  tone,
}: {
  label: string;
  value: string | number;
  sub?: string;
  icon: string;
  tone?: "ok" | "warn" | "info";
}) {
  const toneClasses =
    tone === "ok"
      ? "bg-emerald-500/[0.06] border-emerald-500/20"
      : tone === "warn"
        ? "bg-amber-500/[0.06] border-amber-500/20"
        : tone === "info"
          ? "bg-accent-deep/[0.08] border-accent-deep/25"
          : "bg-surface border-line";
  const iconClasses =
    tone === "ok" ? "text-success-bright bg-emerald-500/10" : tone === "warn" ? "text-amber-400 bg-amber-500/10" : tone === "info" ? "text-accent bg-accent-deep/10" : "text-fg-muted bg-surface-2";
  return (
    <div className={`border rounded-card p-5 ${toneClasses}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-2xl font-bold text-fg" style={{ fontFamily: "var(--font-brand), sans-serif" }}>
            {value}
          </div>
          <div className="text-xs text-fg-muted mt-1">{label}</div>
        </div>
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconClasses}`}>
          <svg width={18} height={18} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d={icon} />
          </svg>
        </div>
      </div>
      {sub && <div className="text-[11px] text-fg-muted mt-2">{sub}</div>}
    </div>
  );
}

const EXPIRING_SHOWN = 8;

export default function AdminOverviewPage() {
  const { user } = useAuth();
  const [stats, setStats] = useState<Stats | null>(null);
  const [expiringSoon, setExpiringSoon] = useState<ExpiringUser[]>([]);
  const [recentUsers, setRecentUsers] = useState<RecentUser[]>([]);
  const [computedAt, setComputedAt] = useState<number | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState<boolean | string>(false);
  const [now, setNow] = useState(() => Date.now());
  const attention = useAttention();

  const load = useCallback(async (refresh: boolean) => {
    if (!user) return;
    setFailed(false);
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/admin/stats${refresh ? "?refresh=1" : ""}`, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) { const body = await res.json().catch(() => ({})); throw new Error(body?.code === "index_missing" ? body.error : String(res.status)); }
      const data = await res.json();
      setStats(data.stats);
      setExpiringSoon(data.expiringSoon ?? []);
      setRecentUsers(data.recentUsers ?? []);
      setComputedAt(typeof data.computedAt === "number" ? data.computedAt : null);
      setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
      setNow(Date.now());
    } catch (e) { setFailed(e instanceof Error && /index/i.test(e.message) ? e.message : true); }
  }, [user]);

  useEffect(() => { void load(false); }, [load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);

  async function refresh() {
    setRefreshing(true);
    await load(true);
    setRefreshing(false);
  }

  if (!stats && failed) {
    return (
      <div className="py-24 text-center">
        <p className="text-fg-muted mb-4">{typeof failed === "string" ? failed : "The overview could not be loaded."}</p>
        <Button variant="outline" size="sm" onClick={() => load(false)}>Try again</Button>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="w-5 h-5 border-2 border-fg-muted/30 border-t-white rounded-full animate-spin" />
      </div>
    );
  }

  const revenue = revenueRows(stats.revenueMinor, stats.revenueByCurrency);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-fg" style={{ fontFamily: "var(--font-brand), sans-serif" }}>
            Overview
          </h1>
          <p className="text-sm text-fg-muted mt-1">
            Your store at a glance{computedAt ? <> · numbers updated <span data-testid="overview-age">{ageLabel(computedAt, now)}</span></> : null}.
          </p>
        </div>
        <Button variant="outline" size="sm" loading={refreshing} onClick={refresh}>Refresh numbers</Button>
      </div>

      {warnings.length > 0 && (
        <p role="status" data-ui="overview-warnings" className="mb-6 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-sm text-amber-200">
          Some numbers could not be read ({warnings.join(", ")}) and show as 0 until they can. The server log has the exact reason; a missing database index is the usual cause: deploy <code className="font-mono text-xs">firestore.indexes.json</code>.
        </p>
      )}

      {/* Needs attention: live, not part of the stored numbers */}
      {attention && (
        <section aria-labelledby="needs-attention" className="mb-8">
          <h2 id="needs-attention" className="sr-only">Needs attention</h2>
          {attention.payments + attention.supportUnread === 0 ? (
            <p className="rounded-card border border-line bg-surface px-5 py-3 text-sm text-fg-muted">Nothing needs your attention right now.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {attention.payments > 0 && (
                <Link href="/dashboard/admin/payments" className="rounded-card border border-amber-500/30 bg-amber-500/[0.06] px-5 py-3 text-sm text-fg hover:border-amber-500/60 transition-colors">
                  <strong className="tabular-nums">{attention.payments}</strong> payment{attention.payments === 1 ? "" : "s"} to review <span aria-hidden>→</span>
                </Link>
              )}
              {attention.supportUnread > 0 && (
                <Link href="/dashboard/admin/support" className="rounded-card border border-amber-500/30 bg-amber-500/[0.06] px-5 py-3 text-sm text-fg hover:border-amber-500/60 transition-colors">
                  <strong className="tabular-nums">{attention.supportUnread}</strong> unread support message{attention.supportUnread === 1 ? "" : "s"} <span aria-hidden>→</span>
                </Link>
              )}
            </div>
          )}
        </section>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 mb-8">
        <StatCard
          label="Total users"
          value={stats.totalUsers}
          sub={`+${stats.newUsers7d} this week · +${stats.newUsers30d} this month`}
          icon="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z"
        />
        <StatCard
          label="Active subscriptions"
          value={stats.activeSubscriptions}
          tone="ok"
          sub={`${stats.monthlySubscriptions} monthly · ${stats.yearlySubscriptions} yearly · ${stats.compSubscriptions} comp`}
          icon="M4.5 12.75l6 6 9-13.5"
        />
        <StatCard
          label="Galleries"
          value={stats.totalGalleries}
          sub={`+${stats.newGalleries30d} in last 30 days`}
          icon="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
        />
        <StatCard
          label="Revenue (all time)"
          value={revenue.length ? formatMoney(revenue[0].minor, revenue[0].currency) : formatMoney(0, "usd")}
          tone="ok"
          sub={`${stats.paymentCount} payment${stats.paymentCount === 1 ? "" : "s"} recorded · ${stats.freeCodeSignups} free-code signup${stats.freeCodeSignups === 1 ? "" : "s"}${revenue.slice(1).map((r) => ` · ${formatMoney(r.minor, r.currency)}`).join("")}`}
          icon="M12 6v12m-3-2.818l.879.659c1.171.879 3.07.879 4.242 0 1.172-.879 1.172-2.303 0-3.182C13.536 12.219 12.768 12 12 12c-.725 0-1.45-.22-2.003-.659-1.106-.879-1.106-2.303 0-3.182s2.9-.879 4.006 0l.415.33M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
        />
        <StatCard
          label="Expiring < 30 days"
          value={stats.expiringSoonCount}
          tone={stats.expiringSoonCount > 0 ? "warn" : undefined}
          sub={stats.expiringSoonCount > 0 ? "Needs a renewal nudge" : "Nothing expiring soon"}
          icon="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z"
        />
        <StatCard
          label="Payment plans"
          value={stats.planCount}
          tone="info"
          sub={`${stats.publicPlanCount} public · ${stats.planCount - stats.publicPlanCount} private/inactive`}
          icon="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 00-1.883 2.542l.857 6a2.25 2.25 0 002.227 1.932H19.05a2.25 2.25 0 002.227-1.932l.857-6a2.25 2.25 0 00-1.883-2.542m-16.5 0V6A2.25 2.25 0 016 3.75h3.879a1.5 1.5 0 011.06.44l2.122 2.12a1.5 1.5 0 001.06.44H18A2.25 2.25 0 0120.25 9v.776"
        />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        {/* Expiring soon */}
        <div className="border border-line rounded-card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-fg" style={{ fontFamily: "var(--font-brand), sans-serif" }}>
              Expiring soon
            </h2>
            <span className="text-xs text-fg-muted">≤ 30 days</span>
          </div>
          {expiringSoon.length === 0 ? (
            <p className="text-sm text-fg-muted py-6 text-center">No subscriptions expiring soon.</p>
          ) : (
            <div className="space-y-2">
              {expiringSoon.slice(0, EXPIRING_SHOWN).map((u) => (
                <div key={u.uid} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm">
                  <div className="min-w-0 flex items-center gap-2">
                    <Avatar src={u.photoURL} name={u.displayName || u.email} />
                    <span className="text-fg truncate">{u.displayName || u.email}</span>
                    <span className="text-fg-muted truncate hidden sm:inline">· {u.email}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    {u.planName && <span className="text-xs text-fg-muted hidden sm:inline">{u.planName}</span>}
                    <span className={`font-semibold tabular-nums ${u.daysLeft <= 7 ? "text-danger" : "text-amber-400"}`}>
                      {u.daysLeft === 0 ? "expires today" : `in ${u.daysLeft}d`}
                    </span>
                    <Link href={`/dashboard/admin/users?q=${encodeURIComponent(u.email)}`} className="text-xs px-2.5 py-1 rounded-lg border border-line text-fg-soft hover:text-fg hover:border-fg-muted/30 transition-colors">
                      Open account<span className="sr-only"> of {u.displayName || u.email}</span>
                    </Link>
                    <a href={`mailto:${u.email}`} className="text-xs px-2.5 py-1 rounded-lg border border-line text-fg-soft hover:text-fg hover:border-fg-muted/30 transition-colors">
                      Email<span className="sr-only"> {u.displayName || u.email}</span>
                    </a>
                  </div>
                </div>
              ))}
              {stats.expiringSoonCount > Math.min(expiringSoon.length, EXPIRING_SHOWN) && (
                <p className="pt-1 text-xs text-fg-muted">+{stats.expiringSoonCount - Math.min(expiringSoon.length, EXPIRING_SHOWN)} more in the next 30 days. <Link href="/dashboard/admin/users" className="text-accent underline underline-offset-2">See users</Link></p>
              )}
            </div>
          )}
        </div>

        {/* Recent sign-ups */}
        <div className="border border-line rounded-card p-5">
          <h2 className="text-sm font-semibold text-fg mb-4" style={{ fontFamily: "var(--font-brand), sans-serif" }}>
            Recent sign-ups
          </h2>
          {recentUsers.length === 0 ? (
            <p className="text-sm text-fg-muted py-6 text-center">No users yet.</p>
          ) : (
            <div className="space-y-2">
              {recentUsers.map((u) => (
                <div key={u.uid} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 text-sm">
                  <div className="min-w-0 flex items-center gap-2">
                    <Avatar src={u.photoURL} name={u.displayName || u.email} />
                    <span className="text-fg truncate">{u.displayName || "—"}</span>
                    <span className="text-fg-muted truncate hidden sm:inline">· {u.email}</span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {u.subscriptionActive ? (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-success-bright border border-emerald-500/20">Active</span>
                    ) : (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-surface text-fg-muted border border-line">Free</span>
                    )}
                    <span className="text-xs text-fg-muted tabular-nums">{formatDate(u.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
          <Link href="/dashboard/admin/users" className="inline-block text-xs text-accent hover:underline mt-4">
            Manage users →
          </Link>
        </div>
      </div>
    </div>
  );
}
