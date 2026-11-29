"use client";

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { Button } from "@/components/ui/Button";
import { ageLabel, revenueRows } from "@/lib/shared/admin-overview";
import { CreditCard, LifeBuoy, Package, Tag } from "lucide-react";
import { useAttention } from "@/components/admin/useAttention";
import { AttentionBar, ExpiringList, MiniStat, QuickLinks, RecentSignups, RevenueCard, SubscriptionsCard } from "@/components/admin/overview/widgets";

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
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-fg" style={{ fontFamily: "var(--font-brand), sans-serif" }}>Overview</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Your store at a glance{computedAt ? <> · numbers updated <span data-testid="overview-age">{ageLabel(computedAt, now)}</span></> : null}.
          </p>
        </div>
        <Button variant="outline" size="sm" loading={refreshing} onClick={refresh}>Refresh numbers</Button>
      </div>

      {warnings.length > 0 && (
        <p role="status" data-ui="overview-warnings" className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-sm text-amber-200">
          Some numbers could not be read ({warnings.join(", ")}) and show as 0 until they can. The server log has the exact reason; a missing database index is the usual cause: deploy <code className="font-mono text-xs">firestore.indexes.json</code>.
        </p>
      )}

      {/* Needs attention: live, not part of the stored numbers */}
      <section aria-label="Needs attention">
        {attention ? <AttentionBar payments={attention.payments} unread={attention.supportUnread} /> : <div className="h-[52px] rounded-card border border-line bg-surface" />}
      </section>

      {/* The numbers that matter most */}
      <div className="grid gap-4 lg:grid-cols-12">
        <RevenueCard rows={revenue} paymentCount={stats.paymentCount} freeSignups={stats.freeCodeSignups} />
        <SubscriptionsCard active={stats.activeSubscriptions} monthly={stats.monthlySubscriptions} yearly={stats.yearlySubscriptions} comp={stats.compSubscriptions} expiringSoon={stats.expiringSoonCount} />
        <div className="flex flex-col gap-4 sm:flex-row lg:col-span-3 lg:flex-col">
          <MiniStat label="Users" value={stats.totalUsers} icon="users">
            <span className="font-semibold text-success-bright">+{stats.newUsers7d}</span> this week · <span className="font-semibold text-fg">+{stats.newUsers30d}</span> this month
          </MiniStat>
          <MiniStat label="Galleries" value={stats.totalGalleries} icon="galleries">
            <span className="font-semibold text-success-bright">+{stats.newGalleries30d}</span> in the last 30 days
          </MiniStat>
        </div>
      </div>

      {/* Who needs a nudge, who just arrived */}
      <div className="grid gap-4 lg:grid-cols-12">
        <ExpiringList rows={expiringSoon} total={stats.expiringSoonCount} shown={EXPIRING_SHOWN} />
        <RecentSignups rows={recentUsers} now={now} />
      </div>

      <QuickLinks
        items={[
          { href: "/dashboard/admin/payments", title: "Payments", text: "Refunds, disputes, review queue", icon: <CreditCard className="size-5" />, badge: attention?.payments },
          { href: "/dashboard/admin/support", title: "Support", text: "Messages from the contact form", icon: <LifeBuoy className="size-5" />, badge: attention?.supportUnread },
          { href: "/dashboard/admin/plans", title: "Plans", text: `${stats.publicPlanCount} public · ${stats.planCount - stats.publicPlanCount} private or inactive`, icon: <Package className="size-5" /> },
          { href: "/dashboard/admin/promo-codes", title: "Promo codes", text: "Free-access codes and who used them", icon: <Tag className="size-5" /> },
        ]}
      />
    </div>
  );
}
