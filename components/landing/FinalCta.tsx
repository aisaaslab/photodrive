import Image from "next/image";
import { Link2, Send, Sparkles } from "lucide-react";
import type { Translations } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { Icon } from "./Icon";

/**
 * Closing call to action. The photo panel and the dark gradient of the design (node 8:286) stay; the layout now uses the whole width: on the
 * left the headline, the line under it and the button, on the right a glass card with the three steps that take a gallery live, so the
 * "60 seconds" is shown, not just claimed. On a phone the card stacks under the copy. The steps reuse the "How it works" wording.
 */
export function FinalCta({ t }: { t: Translations }) {
  const steps = [
    { icon: <Link2 aria-hidden className="size-5" />, title: t.how.step2Title },
    { icon: <Sparkles aria-hidden className="size-5" />, title: t.how.step3Title },
    { icon: <Send aria-hidden className="size-5" />, title: t.how.step4Title },
  ];
  return (
    <section aria-labelledby="cta-title">
      <div className="mx-auto max-w-[1440px] px-4 pb-16 sm:px-8 lg:pb-[100px] xl:px-20">
        <div className="relative isolate overflow-hidden rounded-[28px] border border-line px-6 py-12 sm:px-12 lg:rounded-[36px] lg:px-[72px] lg:py-[72px]">
          <Image src="/landing/gallery-6.webp" alt="" fill sizes="(min-width: 1280px) 1280px, 100vw" className="-z-20 object-cover" />
          <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-canvas/95 via-canvas/75 to-canvas/45 max-lg:from-canvas/90 max-lg:via-canvas/80 max-lg:to-canvas/70" />
          <div className="grid items-center gap-10 lg:grid-cols-[1.1fr_1fr] lg:gap-16">
            <div className="flex flex-col items-start gap-[22px]">
              <h2 id="cta-title" className="text-h2 font-extrabold text-fg">
                {t.cta.title1}<span className="block text-accent">{t.cta.title2}</span>
              </h2>
              <p className="text-lead max-w-[460px] text-fg-soft">{t.cta.subtitle}</p>
              <Button href="/login" size="lg" iconRight={<Icon name="arrow-right-dark-18" size={18} />} className="mt-1 h-[58px] px-8 shadow-[0_10px_20px_rgba(46,171,224,0.45)]">
                {t.landing.hero.ctaPrimary}
              </Button>
            </div>
            <ol className="relative flex flex-col gap-3 rounded-[28px] border border-white/15 bg-canvas/55 p-4 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.9)] backdrop-blur-xl sm:p-5">
              {steps.map((s, i) => (
                <li key={s.title} className="flex items-center gap-4 rounded-[20px] bg-white/[0.05] p-4">
                  <span className="relative grid size-12 shrink-0 place-items-center rounded-[14px] bg-accent-soft text-accent">
                    {s.icon}
                    <span aria-hidden className="absolute -left-2 -top-2 grid size-6 place-items-center rounded-full bg-accent text-xs font-extrabold text-canvas">{i + 1}</span>
                  </span>
                  <span className="text-[17px] font-bold leading-snug text-fg">{s.title}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </section>
  );
}
