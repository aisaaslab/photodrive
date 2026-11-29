"use client";

import Image from "next/image";
import { ArrowRight, Link2, ShieldCheck } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { useDemoCreate } from "@/components/demo/useDemoCreate";
import { Button } from "@/components/ui/Button";
import { Pill } from "@/components/ui/Pill";
import { cn, focusRing } from "@/lib/ui/cn";

// Six tiles that fill a 6 x 4 grid exactly (no gaps): [image, grid placement].
const SHOTS: [string, string][] = [
  ["gallery-3", "col-span-4 row-span-2"],
  ["gallery-1", "col-span-2 row-span-1"],
  ["gallery-5", "col-span-2 row-span-2"],
  ["gallery-2", "col-span-2 row-span-2"],
  ["gallery-4", "col-span-2 row-span-2"],
  ["gallery-8", "col-span-2 row-span-1"],
];

/**
 * "Try it now": paste a Google Drive folder link and open a 10-minute demo gallery (the existing demo flow, restyled to Concept B). From
 * `lg` it is a split panel: the copy and the form on the left, a decorative preview of a gallery in a window on the right, so the visitor
 * sees what they are about to get. Not in the Figma file; designed in code from its tokens (D14). The hero's "View live demo" button
 * scrolls here when no demo gallery URL is configured.
 */
export function TryIt() {
  const { t } = useLanguage();
  const d = t.demo;
  const { driveUrl, setDriveUrl, loading, error, submit } = useDemoCreate();
  return (
    <section id="try-it" aria-labelledby="try-it-title" className="scroll-mt-4">
      <div className="mx-auto max-w-[1440px] px-4 pb-20 pt-16 sm:px-8 sm:pt-20 lg:pb-[120px] lg:pt-28 xl:px-20">
        <div className="relative isolate overflow-hidden rounded-panel border border-line bg-surface-2/60">
          <div aria-hidden className="absolute -right-24 -top-24 -z-10 size-[420px] rounded-full bg-accent/20 blur-[100px]" />
          <div aria-hidden className="absolute -bottom-32 -left-20 -z-10 size-[320px] rounded-full bg-accent-deep/25 blur-[100px]" />
          <div className="grid items-center gap-10 p-6 sm:p-10 lg:grid-cols-[1.05fr_1fr] lg:gap-14 lg:p-14">
            <div className="flex flex-col items-center gap-5 text-center lg:items-start lg:text-left">
              <Pill>{d.label}</Pill>
              <h2 id="try-it-title" className="text-h2-compact max-w-[16ch] font-extrabold text-fg text-balance">{d.title}</h2>
              <p className="text-lead max-w-[32rem] text-fg-muted">{d.subtitle}</p>
              <form onSubmit={submit} className="mt-2 w-full max-w-[560px]">
                <label className="sr-only" htmlFor="try-it-url">{t.landing.tryIt.fieldLabel}</label>
                <div className={cn("flex flex-col gap-2 rounded-[28px] border bg-canvas p-2 sm:flex-row sm:items-center sm:rounded-pill sm:p-1.5", error ? "border-danger" : "border-line focus-within:border-accent")}>
                  <span className="relative flex min-w-0 flex-1 items-center">
                    <Link2 aria-hidden className="pointer-events-none absolute left-5 size-5 text-fg-muted" />
                    <input
                      id="try-it-url" type="text" required value={driveUrl} onChange={(e) => setDriveUrl(e.target.value)}
                      placeholder="https://drive.google.com/drive/folders/…" autoComplete="off" inputMode="url"
                      aria-invalid={error ? true : undefined} aria-describedby={error ? "try-it-error" : "try-it-hint"}
                      className={cn("h-12 w-full min-w-0 rounded-pill bg-transparent pl-13 pr-4 text-[15px] text-fg placeholder:text-fg-muted", focusRing)}
                    />
                  </span>
                  <Button type="submit" size="lg" loading={loading} iconRight={<ArrowRight aria-hidden className="size-5" />} className="h-12 w-full sm:w-auto sm:shrink-0">
                    {loading ? d.loading : d.cta.replace(/\s*→\s*$/, "")}
                  </Button>
                </div>
              </form>
              {error
                ? <p id="try-it-error" role="alert" className="text-sm text-danger">{error}</p>
                : <p id="try-it-hint" className="inline-flex items-center gap-2 text-sm text-fg-muted"><ShieldCheck aria-hidden className="size-4 shrink-0 text-accent" />{d.hint}</p>}
            </div>

            {/* decorative preview of a gallery */}
            <div aria-hidden className="relative mx-auto w-full max-w-[560px] lg:max-w-none">
              <div className="overflow-hidden rounded-[20px] border border-white/10 bg-canvas shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
                <div className="flex items-center gap-2 border-b border-line bg-surface px-4 py-3">
                  <span className="size-2.5 rounded-full bg-white/15" /><span className="size-2.5 rounded-full bg-white/15" /><span className="size-2.5 rounded-full bg-white/15" />
                  <span className="ml-3 h-5 flex-1 rounded-pill bg-white/[0.06]" />
                </div>
                <div className="grid grid-cols-6 grid-rows-[repeat(4,minmax(0,1fr))] gap-2 p-2.5 sm:gap-2.5 sm:p-3" style={{ aspectRatio: "4 / 3" }}>
                  {SHOTS.map(([n, place]) => (
                    <span key={n} className={cn("relative overflow-hidden rounded-[10px]", place)}>
                      <Image src={`/landing/${n}.webp`} alt="" fill sizes="(min-width: 1024px) 280px, 60vw" className="object-cover" />
                    </span>
                  ))}
                </div>
              </div>
              <span className="absolute -bottom-3 left-1/2 hidden h-6 w-2/3 -translate-x-1/2 rounded-full bg-accent/30 blur-2xl sm:block" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
