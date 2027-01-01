import type { Page } from "playwright";

/** The tap areas of a game's bars reach a little over the bars. */
const OVERLAP_PX = 3;

/**
 * What a player reads or taps and what lies under the clock (the first `top`
 * pixels), or, at the end of the page, under the home bar (the last `bottom`
 * pixels). Both lists must be empty.
 */
export const coveredAt = (page: Page, edges: { top: number; bottom: number }) =>
  page.evaluate(
    ({ top, bottom }) => {
      const inBand = (from: number, to: number) =>
        [...document.querySelectorAll("a, button, input, img, h1, h2, h3, p")]
          .filter((element) => element.checkVisibility())
          .filter((element) => {
            const box = element.getBoundingClientRect();
            return (
              box.width > 1 &&
              box.height > 1 &&
              box.top < to &&
              box.bottom > from
            );
          })
          .map(
            (element) =>
              element.getAttribute("aria-label") ??
              (element.textContent.trim() || element.tagName),
          );
      const atTop = inBand(0, top);
      window.scrollTo(0, document.documentElement.scrollHeight);
      const atBottom = inBand(innerHeight - bottom, innerHeight);
      window.scrollTo(0, 0);
      return { atTop, atBottom };
    },
    {
      top: Math.max(0, edges.top - OVERLAP_PX),
      bottom: Math.max(0, edges.bottom - OVERLAP_PX),
    },
  );
