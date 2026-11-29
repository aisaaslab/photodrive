"use client";

import { useEffect, useRef, useState } from "react";
import { Play, RotateCcw } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { cn, focusRing } from "@/lib/ui/cn";

const POSTER = "/landing/video-poster.webp";

function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Tutorial video (not in the Figma file; designed from its tokens, D14). The still frame is the poster, so the player never shows a black
 * box; one large play button (the whole frame is the target) with a soft pulse and the running time. Once started, the native controls
 * take over (keyboard, captions, full screen); pausing shows them, not the overlay. At the end a replay button comes back. Only the
 * video's metadata is loaded up front.
 */
export function Video({ webm = "/photodrive_homepage_video.webm", mp4 = "/photodrive_homepage_video.mp4" }: { webm?: string; mp4?: string }) {
  const { t } = useLanguage();
  const v = t.landing.video;
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [duration, setDuration] = useState<number | null>(null);
  const overlay = !started || ended;

  // The metadata can arrive before this component has hydrated, so read it once on mount as well as on the event.
  useEffect(() => {
    const el = ref.current;
    if (el && el.readyState >= 1 && Number.isFinite(el.duration)) setDuration(el.duration);
  }, []);

  function play() {
    const el = ref.current;
    if (!el) return;
    if (ended) { el.currentTime = 0; setEnded(false); }
    setStarted(true);
    void el.play();
  }

  return (
    <section aria-labelledby="video-title" className="scroll-mt-4">
      <div className="mx-auto flex max-w-[1040px] flex-col items-center gap-10 px-4 pb-20 sm:px-8 lg:gap-12 lg:pb-[120px]">
        <SectionHeader eyebrow={v.label} title={<span id="video-title">{v.title}</span>} />
        <div className="relative w-full">
          {/* the glow under the frame */}
          <div aria-hidden className="pointer-events-none absolute -inset-x-3 -bottom-10 top-10 sm:-inset-x-6 -z-10 rounded-[48px] bg-accent/20 blur-3xl" />
          <div className="relative aspect-video w-full overflow-hidden rounded-[20px] border border-white/10 bg-surface shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)] ring-1 ring-accent/15 sm:rounded-[28px]">
            <video
              ref={ref} playsInline controls={started} preload="metadata" poster={POSTER} aria-label={v.aria} className="block size-full bg-canvas object-cover"
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
              onPlay={() => { setStarted(true); setEnded(false); }}
              onEnded={() => setEnded(true)}
            >
              <source src={webm} type="video/webm" />
              <source src={mp4} type="video/mp4" />
            </video>
            {overlay && (
              <button
                type="button" onClick={play} aria-label={ended ? v.replay : v.play}
                className={cn("group absolute inset-0 flex items-center justify-center bg-gradient-to-t from-canvas/80 via-canvas/10 to-canvas/30 text-fg", focusRing)}
              >
                <span className="relative grid size-[72px] place-items-center sm:size-24">
                  <span aria-hidden className="animate-ring-pulse absolute inset-0 rounded-full bg-accent" />
                  <span className="relative grid size-full place-items-center rounded-full bg-accent text-canvas shadow-[0_12px_40px_rgba(46,171,224,0.55)] transition-transform duration-200 group-hover:scale-105 group-active:scale-95">
                    {ended ? <RotateCcw aria-hidden className="size-8 sm:size-10" /> : <Play aria-hidden className="size-8 translate-x-0.5 fill-current sm:size-10" />}
                  </span>
                </span>
                <span className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 px-5 pb-4 sm:px-8 sm:pb-6">
                  <span className="rounded-pill border border-white/15 bg-canvas/60 px-4 py-2 text-sm font-bold backdrop-blur-md">{ended ? v.replay : v.play}</span>
                  {duration ? <span className="rounded-pill border border-white/15 bg-canvas/60 px-3 py-2 text-sm font-semibold tabular-nums text-fg-soft backdrop-blur-md">{clock(duration)}</span> : null}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
