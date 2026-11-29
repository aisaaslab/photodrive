"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useLanguage } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { Logo } from "@/components/ui/Logo";
import { cn, focusRing } from "@/lib/ui/cn";
import { LanguageMenu } from "./LanguageMenu";

const LINKS = [
  { href: "#how", key: "howItWorks" },
  { href: "#features", key: "features" },
  { href: "#pricing", key: "pricing" },
  { href: "#faq", key: "faq" },
] as const;

const SECTION_IDS = LINKS.map((l) => l.href.slice(1));

/**
 * The landing navigation (client island: it knows whether the visitor is signed in, and owns the language menu and the phone menu).
 * A floating glass bar, fixed to the top of the window while scrolling: see-through over the hero, denser with a shadow once the page has
 * moved. The link of the section being read is highlighted. From `lg` it shows the logo, four links, language, Log in and Get started;
 * below that the links move into a menu opened by a button with `aria-expanded`, which closes on Escape and when a link is chosen.
 */
export function NavBar() {
  const { t } = useLanguage();
  const { user, profile, loading } = useAuth();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const initial = (profile?.name || user?.displayName || user?.email || "U")[0]?.toUpperCase();
  const photo = profile?.photoURL || user?.photoURL;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Highlight the link of the section that holds the middle of the window (none while between sections or near the top).
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const mid = window.innerHeight / 2;
      let found: string | null = null;
      for (const id of SECTION_IDS) {
        const r = document.getElementById(id)?.getBoundingClientRect();
        if (r && r.top <= mid && r.bottom >= mid) { found = id; break; }
      }
      setActive(found);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    schedule();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => { window.removeEventListener("scroll", schedule); window.removeEventListener("resize", schedule); if (frame) cancelAnimationFrame(frame); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const account = !loading && (user ? (
    <Link href="/dashboard" aria-label="Dashboard" className={cn("rounded-full", focusRing)}>
      {photo
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={photo} alt="" className="size-9 rounded-full object-cover" referrerPolicy="no-referrer" />
        : <span className="grid size-9 place-items-center rounded-full bg-surface-2 text-sm font-bold text-fg">{initial}</span>}
    </Link>
  ) : (
    <>
      <Link href="/login" className={cn("hidden rounded-pill px-2 py-1 text-[15px] font-semibold text-fg-soft transition-colors hover:text-fg sm:inline", focusRing)}>{t.landing.nav.login}</Link>
      <Button href="/login" size="sm" className="shadow-[0_8px_20px_rgba(46,171,224,0.35)] sm:h-[42px] sm:px-[22px] sm:text-[15px]">{t.nav.start}</Button>
    </>
  ));

  return (
    <header className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-6 sm:pt-4">
      <nav
        aria-label={t.landing.nav.primary}
        data-scrolled={scrolled}
        className={cn(
          "mx-auto flex max-w-[1240px] items-center justify-between gap-4 rounded-pill border py-2 pl-5 pr-2.5 transition-[background-color,border-color,box-shadow] duration-300 motion-reduce:transition-none sm:pl-6",
          scrolled ? "border-line bg-canvas/85 shadow-chip backdrop-blur-xl" : "border-white/10 bg-canvas/35 backdrop-blur-md",
        )}
      >
        <Link href="/" className={cn("shrink-0 rounded-tile", focusRing)}><Logo priority /></Link>
        <ul className="hidden items-center gap-1 text-[15px] font-medium lg:flex">
          {LINKS.map((l) => {
            const on = active === l.href.slice(1);
            return (
              <li key={l.key}>
                <a
                  href={l.href} aria-current={on ? "location" : undefined}
                  className={cn("block rounded-pill px-4 py-2 transition-colors", on ? "bg-accent-soft text-accent" : "text-fg-soft hover:bg-white/[0.06] hover:text-fg", focusRing)}
                >{t.nav[l.key]}</a>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-2 sm:gap-4">
          <div className="hidden sm:block"><LanguageMenu /></div>
          {account}
          <button
            type="button" aria-expanded={open} aria-controls="landing-menu" aria-label={open ? t.landing.nav.closeMenu : t.landing.nav.menu}
            onClick={() => setOpen((v) => !v)}
            className={cn("grid size-10 place-items-center rounded-full text-fg hover:bg-white/[0.08] lg:hidden", focusRing)}
          >
            {open ? <X aria-hidden className="size-6" /> : <Menu aria-hidden className="size-6" />}
          </button>
        </div>
      </nav>
      {open && (
        <div id="landing-menu" className="mx-auto mt-2 max-w-[1240px] rounded-[24px] border border-line bg-canvas/95 p-3 shadow-chip backdrop-blur-xl lg:hidden">
          <ul className="flex flex-col">
            {LINKS.map((l) => (
              <li key={l.key}>
                <a href={l.href} onClick={() => setOpen(false)} className={cn("block rounded-tile px-4 py-3 text-base font-semibold text-fg-soft hover:bg-glass hover:text-fg", focusRing)}>{t.nav[l.key]}</a>
              </li>
            ))}
            {!loading && !user && <li><Link href="/login" onClick={() => setOpen(false)} className={cn("block rounded-tile px-4 py-3 text-base font-semibold text-fg-soft hover:bg-glass hover:text-fg sm:hidden", focusRing)}>{t.landing.nav.login}</Link></li>}
          </ul>
          <div className="mt-1 border-t border-line px-3 pt-3 sm:hidden"><LanguageMenu variant="footer" direction="down" align="left" /></div>
        </div>
      )}
    </header>
  );
}
