"use client";

import { useState } from "react";

/** Photos shown when a gallery opens: few enough to load fast on a phone. */
export const FIRST_PAGE = 20;
/** Photos added by each tap of "Load more". */
export const NEXT_PAGE = 40;

/**
 * Progressive rendering (S5-08, changed 2026-11-29). A gallery opens with its first 20 photos and a "Load more" button adds the next 40, so
 * a big gallery does not make a phone fetch and decode hundreds of images up front (and nothing loads by itself while scrolling). The
 * window resets whenever `key` changes (a new filter, folder, search or sort), keyed so no effect is needed to reset it.
 */
export function useProgressiveLimit<T>(items: T[], key: string) {
  const [limitState, setLimitState] = useState({ key, n: FIRST_PAGE });
  const limit = limitState.key === key ? limitState.n : FIRST_PAGE;
  const shown = items.slice(0, limit);
  const hasMore = items.length > shown.length;
  const remaining = items.length - shown.length;

  function showMore() {
    setLimitState((st) => ({ key, n: (st.key === key ? st.n : FIRST_PAGE) + NEXT_PAGE }));
  }

  return { shown, hasMore, remaining, showMore, next: Math.min(NEXT_PAGE, remaining) };
}
