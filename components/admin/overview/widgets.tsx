import Link from "next/link";
import { ArrowRight, CircleCheck, Clock, Image as ImageIcon, Mail, TriangleAlert, Users as UsersIcon, Wallet } from "lucide-react";
import { Avatar } from "@/components/admin/admin-format";
import { formatMoney } from "@/lib/shared/money";
import type { RevenueRow } from "@/lib/shared/admin-overview";
import { cn } from "@/lib/ui/cn";

/** The pieces of the admin Overview (S8-04 redesign). Presentational: the page owns the data. */

export const Panel = ({ className, children, ...rest }: React.HTMLAttributes<HTMLElement>) => (
  <section className={cn("rounded-card border border-line bg-surface p-5 sm:p-6", className)} {...rest}>{children}</section>
);

const Eyebrow = ({ children }: { children: React.ReactNode }) => <p className="text-xs font-bold uppercase tracking-[0.12em] text-fg-muted">{children}</p>;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The headline number of the business: revenue, per currency (never added together), with the free sign-ups beside it. */
export function RevenueCard({ rows, paymentCount, freeSignups }: { rows: RevenueRow[]; paymentCount: number; freeSignups: number }) {
  const [main, ...others] = rows;
  return (
    <Panel className="relative isolate flex flex-col overflow-hidden bg-gradient-to-br from-accent-deep/30 via-surface to-surface lg:col-span-5">
      <div aria-hidden className="absolute -right-16 -top-16 -z-10 size-56 rounded-full bg-accent/15 blur-3xl" />
      <div className="flex items-start justify-between gap-3">
        <Eyebrow>Revenue · all time</Eyebrow>
        <span aria-hidden className="grid size-10 place-items-center rounded-xl bg-accent/15 text-accent"><Wallet className="size-5" /></span>
      </div>
      <p className="mt-4 text-4xl font-extrabold tracking-tight tabular-nums text-fg sm:text-5xl" data-ui="revenue-main">
        {main ? formatMoney(main.minor, main.currency) : formatMoney(0, "usd")}
      </p>
      <p className="mt-2 text-sm text-fg-soft">from {plural(paymentCount, "payment")}, one figure per currency</p>
      {others.length > 0 && (
        <ul className="mt-5 flex flex-wrap gap-2" aria-label="Other currencies" data-ui="revenue-others">
          {others.map((r) => (
            <li key={r.currency} className="rounded-pill border border-line bg-canvas/50 px-3 py-1.5 text-sm font-semibold tabular-nums text-fg">{formatMoney(r.minor, r.currency)}</li>
          ))}
        </ul>
      )}
      <div className="mt-auto pt-6">
        <dl className="grid grid-cols-2 gap-4 border-t border-line pt-4">
          <div><dt className="text-xs text-fg-muted">Paid</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-fg">{plural(paymentCount, "payment")}</dd></div>
          <div><dt className="text-xs text-fg-muted">Free-code sign-ups</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-fg">{freeSignups.toLocaleString("en-US")}</dd></div>
        </dl>
        <Link href="/dashboard/admin/payments" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-accent underline-offset-4 hover:underline">
          View payments <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
    </Panel>
  );
}

/** Active subscriptions as one number and one bar that shows how they split (monthly, yearly, complimentary, other). */
export function SubscriptionsCard({ active, monthly, yearly, comp, expiringSoon }: { active: number; monthly: number; yearly: number; comp: number; expiringSoon: number }) {
  const other = Math.max(0, active - monthly - yearly - comp);
  const parts = [
    { label: "Monthly", n: monthly, cls: "bg-accent" },
    { label: "Yearly", n: yearly, cls: "bg-accent-deep" },
    { label: "Complimentary", n: comp, cls: "bg-amber-400" },
    { label: "Other", n: other, cls: "bg-fg-muted" },
  ].filter((p) => p.n > 0);
  return (
    <Panel className="flex flex-col lg:col-span-4">
      <div className="flex items-start justify-between gap-3">
        <Eyebrow>Active subscriptions</Eyebrow>
        <span aria-hidden className="grid size-10 place-items-center rounded-xl bg-emerald-500/10 text-success-bright"><CircleCheck className="size-5" /></span>
      </div>
      <p className="mt-4 text-4xl font-extrabold tracking-tight tabular-nums text-fg sm:text-5xl">{active.toLocaleString("en-US")}</p>
      <div role="img" aria-label={parts.length ? parts.map((p) => `${p.n} ${p.label.toLowerCase()}`).join(", ") : "No active subscriptions"} className="mt-5 flex h-3 overflow-hidden rounded-full bg-surface-2">
        {parts.map((p) => <span key={p.label} className={cn("h-full", p.cls)} style={{ width: `${(p.n / Math.max(1, active)) * 100}%` }} />)}
      </div>
      <ul className="mt-4 mb-6 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {[{ label: "Monthly", n: monthly, cls: "bg-accent" }, { label: "Yearly", n: yearly, cls: "bg-accent-deep" }, { label: "Complimentary", n: comp, cls: "bg-amber-400" }].map((p) => (
          <li key={p.label} className="flex items-center gap-2 text-fg-soft"><span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", p.cls)} />{p.label}<span className="ml-auto font-semibold tabular-nums text-fg">{p.n}</span></li>
        ))}
      </ul>
      <p className={cn("mt-auto inline-flex w-fit items-center gap-2 rounded-pill border px-3 py-1.5 text-sm font-semibold", expiringSoon > 0 ? "border-amber-500/30 bg-amber-500/10 text-amber-200" : "border-line bg-canvas/50 text-fg-soft")}>
        <Clock aria-hidden className="size-4" />
        {expiringSoon > 0 ? `${plural(expiringSoon, "plan")} expiring in 30 days` : "Nothing expiring in 30 days"}
      </p>
    </Panel>
  );
}

/** A small number with its recent change: users, galleries. */
export function MiniStat({ label, value, icon, children }: { label: string; value: number; icon: "users" | "galleries"; children: React.ReactNode }) {
  const Icon = icon === "users" ? UsersIcon : ImageIcon;
  return (
    <Panel className="flex flex-1 flex-col justify-between gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <Eyebrow>{label}</Eyebrow>
        <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-surface-2 text-fg-soft"><Icon className="size-[18px]" /></span>
      </div>
      <div>
        <p className="text-3xl font-extrabold tabular-nums text-fg">{value.toLocaleString("en-US")}</p>
        <p className="mt-1.5 text-sm text-fg-soft">{children}</p>
      </div>
    </Panel>
  );
}

const urgency = (days: number) => days <= 7 ? { text: "text-danger", bar: "bg-danger", chip: "border-red-500/30 bg-red-500/10" } : days <= 14 ? { text: "text-amber-300", bar: "bg-amber-400", chip: "border-amber-500/30 bg-amber-500/10" } : { text: "text-fg-soft", bar: "bg-accent", chip: "border-line bg-surface-2" };

export type ExpiringRow = { uid: string; email: string; displayName: string; photoURL: string | null; daysLeft: number; planName: string | null };

/** Plans about to run out, soonest first, with a bar that shows how close each one is (full bar = ending now). */
export function ExpiringList({ rows, total, shown }: { rows: ExpiringRow[]; total: number; shown: number }) {
  return (
    <Panel className="lg:col-span-7">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-bold text-fg">Expiring soon</h2>
        <span className="text-xs text-fg-muted">next 30 days</span>
      </div>
      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <span aria-hidden className="grid size-11 place-items-center rounded-full bg-emerald-500/10 text-success-bright"><CircleCheck className="size-6" /></span>
          <p className="text-sm text-fg-soft">No subscriptions expiring soon.</p>
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {rows.slice(0, shown).map((u) => {
            const tone = urgency(u.daysLeft);
            const who = u.displayName || u.email;
            return (
              <li key={u.uid} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3.5 first:pt-0 last:pb-0">
                <div className="flex min-w-0 flex-1 basis-40 items-center gap-3">
                  <Avatar src={u.photoURL} name={who} size={36} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-fg">{who}</p>
                    <p className="truncate text-xs text-fg-muted">{u.email}{u.planName ? ` · ${u.planName}` : ""}</p>
                  </div>
                </div>
                <div className="w-24 shrink-0">
                  <p className={cn("text-sm font-bold tabular-nums", tone.text)}>{u.daysLeft === 0 ? "expires today" : `in ${u.daysLeft}d`}</p>
                  <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2"><div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${Math.max(6, 100 - (Math.min(30, u.daysLeft) / 30) * 100)}%` }} /></div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Link href={`/dashboard/admin/users?q=${encodeURIComponent(u.email)}`} className="rounded-pill border border-line px-2.5 py-1.5 text-xs font-semibold text-fg-soft transition-colors hover:border-fg-muted/40 hover:text-fg">
                    Open account<span className="sr-only"> of {who}</span>
                  </Link>
                  <a href={`mailto:${u.email}`} className="inline-flex items-center gap-1.5 rounded-pill border border-line px-2.5 py-1.5 text-xs font-semibold text-fg-soft transition-colors hover:border-fg-muted/40 hover:text-fg">
                    <Mail aria-hidden className="size-3.5" />Email<span className="sr-only"> {who}</span>
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {total > Math.min(rows.length, shown) && (
        <p className="pt-3 text-xs text-fg-muted">+{total - Math.min(rows.length, shown)} more in the next 30 days. <Link href="/dashboard/admin/users" className="text-accent underline underline-offset-2">See users</Link></p>
      )}
    </Panel>
  );
}

export type SignupRow = { uid: string; email: string; displayName: string; photoURL: string | null; createdAt: number | string | null; subscriptionActive: boolean };

const rtf = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
/** "today", "yesterday", "3 days ago", then the date for anything older than a month. */
export function sinceLabel(ts: number | string | null | undefined, now: number): string {
  if (!ts) return "—";
  const t = new Date(ts).getTime();
  if (!Number.isFinite(t)) return "—";
  const days = Math.floor((now - t) / 86_400_000);
  if (days < 0) return "today";
  if (days < 31) return rtf.format(-days, "day");
  return new Date(t).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });
}

export function RecentSignups({ rows, now }: { rows: SignupRow[]; now: number }) {
  return (
    <Panel className="lg:col-span-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-bold text-fg">Recent sign-ups</h2>
        <Link href="/dashboard/admin/users" className="text-xs font-semibold text-accent underline-offset-4 hover:underline">Manage users</Link>
      </div>
      {rows.length === 0 ? <p className="py-8 text-center text-sm text-fg-muted">No users yet.</p> : (
        <ul className="divide-y divide-line">
          {rows.map((u) => {
            const who = u.displayName || u.email;
            return (
              <li key={u.uid} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <Avatar src={u.photoURL} name={who} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-fg">{u.displayName || "—"}</p>
                  <p className="truncate text-xs text-fg-muted">{u.email}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className={cn("rounded-full border px-2.5 py-0.5 text-xs font-semibold", u.subscriptionActive ? "border-emerald-500/20 bg-emerald-500/10 text-success-bright" : "border-line bg-surface-2 text-fg-soft")}>{u.subscriptionActive ? "Active" : "Free"}</span>
                  <span className="text-xs tabular-nums text-fg-muted">{sinceLabel(u.createdAt, now)}</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** What needs doing right now (live counts): one row of actions when something is waiting, one quiet line when not. */
export function AttentionBar({ payments, unread }: { payments: number; unread: number }) {
  if (payments + unread === 0) {
    return (
      <p className="flex items-center gap-3 rounded-card border border-line bg-surface px-5 py-3.5 text-sm text-fg-soft">
        <CircleCheck aria-hidden className="size-5 shrink-0 text-success-bright" />Nothing needs your attention right now.
      </p>
    );
  }
  const item = "group flex flex-1 items-center gap-3 rounded-card border border-amber-500/30 bg-amber-500/[0.07] px-5 py-3.5 text-sm text-fg transition-colors hover:border-amber-500/60";
  return (
    <div className="flex flex-col gap-3 sm:flex-row">
      {payments > 0 && (
        <Link href="/dashboard/admin/payments" className={item}>
          <TriangleAlert aria-hidden className="size-5 shrink-0 text-amber-300" />
          <span><strong className="tabular-nums">{payments}</strong> payment{payments === 1 ? "" : "s"} to review</span>
          <ArrowRight aria-hidden className="ml-auto size-4 text-fg-muted transition-transform group-hover:translate-x-0.5" />
        </Link>
      )}
      {unread > 0 && (
        <Link href="/dashboard/admin/support" className={item}>
          <Mail aria-hidden className="size-5 shrink-0 text-amber-300" />
          <span><strong className="tabular-nums">{unread}</strong> unread support message{unread === 1 ? "" : "s"}</span>
          <ArrowRight aria-hidden className="ml-auto size-4 text-fg-muted transition-transform group-hover:translate-x-0.5" />
        </Link>
      )}
    </div>
  );
}

/** Shortcuts to the places an owner goes next. */
export function QuickLinks({ items }: { items: { href: string; title: string; text: string; icon: React.ReactNode; badge?: number }[] }) {
  return (
    <nav aria-label="Shortcuts" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((i) => (
        <Link key={i.href} href={i.href} className="group flex items-center gap-4 rounded-card border border-line bg-surface p-4 transition-colors hover:border-accent/50 hover:bg-surface-2">
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">{i.icon}</span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-sm font-bold text-fg">{i.title}{i.badge ? <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-canvas">{i.badge}<span className="sr-only"> waiting</span></span> : null}</span>
            <span className="block truncate text-xs text-fg-muted">{i.text}</span>
          </span>
          <ArrowRight aria-hidden className="size-4 shrink-0 text-fg-muted transition-transform group-hover:translate-x-0.5" />
        </Link>
      ))}
    </nav>
  );
}
