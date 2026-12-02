/**
 * Board 456de365: the BreadcrumbList on a puzzle page. Board c69ad0f8: the
 * canonical path the same lookup gives the page. Board 299b63c8: its title,
 * description and heading.
 *
 * No database: the puzzle list is passed in, which is also how the
 * database-fault case is reached. tests/integration/puzzle-votes.test.ts runs
 * the same lookup against a real table.
 */

import { describe, it, expect, spyOn } from "bun:test";
import {
  homeStructuredData,
  puzzleBreadcrumbList,
  pageHeadForPath,
  serializeJsonLd,
} from "../server/routes/structured-data";
import type { EnabledSavedPuzzle } from "../server/routes/seo";
import {
  CANONICAL_PATHS,
  DEFAULT_PAGE_META,
  PAGE_HEADINGS,
  pageMetaForPath,
} from "../shared/domain/page-metadata";

const PUZZLES: EnabledSavedPuzzle[] = [
  {
    id: "rowid-one",
    displayName: "Puzzle 1",
    author: "synthetic",
    difficulty: null,
    variant: "standard",
  },
  {
    id: "rowid-seven",
    displayName: "Puzzle 7",
    author: "Nilo",
    difficulty: 4,
    variant: "classic",
  },
  {
    id: "rowid-unnumbered",
    displayName: "Corner trap",
    author: "Tim",
    difficulty: null,
    variant: "classic",
  },
];

const load = () => Promise.resolve(PUZZLES);

describe("puzzleBreadcrumbList", () => {
  it("is Wall Game > Puzzles > the puzzle, with absolute URLs", () => {
    expect(puzzleBreadcrumbList(PUZZLES[1])).toEqual({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Wall Game",
          item: "https://wallgame.io/",
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Puzzles",
          item: "https://wallgame.io/puzzles",
        },
        {
          "@type": "ListItem",
          position: 3,
          name: "Puzzle 7",
          item: "https://wallgame.io/puzzles/7",
        },
      ],
    });
  });

  it("links a puzzle with no number by its row id, as the app does", () => {
    const last = puzzleBreadcrumbList(PUZZLES[2]).itemListElement[2];
    expect(last.item).toBe("https://wallgame.io/puzzles/rowid-unnumbered");
  });
});

describe("homeStructuredData", () => {
  it("is a WebSite and a VideoGame at the site's root", () => {
    const [site, game] = homeStructuredData()["@graph"];

    expect(site).toEqual({
      "@type": "WebSite",
      "@id": "https://wallgame.io/#website",
      name: "Wall Game",
      url: "https://wallgame.io/",
    });
    expect(game).toMatchObject({
      "@type": "VideoGame",
      name: "Wall Game",
      url: "https://wallgame.io/",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    });
  });

  it("describes the game in the home page's own meta description", () => {
    const [, game] = homeStructuredData()["@graph"];
    expect(game.description).toBe(pageMetaForPath("/").description);
  });

  it("claims no rating, review or search", () => {
    const json = JSON.stringify(homeStructuredData());
    for (const claim of [
      "aggregateRating",
      "review",
      "potentialAction",
      "SearchAction",
    ]) {
      expect(json).not.toContain(claim);
    }
  });
});

describe("serializeJsonLd", () => {
  it("cannot close its script element, and still means the same JSON", () => {
    const hostile = { name: "</script><script>alert(1)</script><!--" };

    const json = serializeJsonLd(hostile);

    expect(json).not.toContain("<");
    expect(JSON.parse(json)).toEqual(hostile);
  });
});

/** The JSON-LD half of a page's head, as the tests below read it. */
const structuredDataForPath = async (
  ...args: Parameters<typeof pageHeadForPath>
) => (await pageHeadForPath(...args)).structuredData;

describe("pageHeadForPath: structured data", () => {
  it("describes a puzzle page by number", async () => {
    const json = await structuredDataForPath("/puzzles/7", load);
    expect(JSON.parse(json!)).toEqual(puzzleBreadcrumbList(PUZZLES[1]));
  });

  it("treats a trailing slash as the same page", async () => {
    expect(await structuredDataForPath("/puzzles/7/", load)).toBe(
      await structuredDataForPath("/puzzles/7", load),
    );
  });

  it("names the numbered address when the link uses the row id", async () => {
    const json = await structuredDataForPath("/puzzles/rowid-seven", load);
    const parsed = JSON.parse(json!) as ReturnType<typeof puzzleBreadcrumbList>;
    expect(parsed.itemListElement[2].item).toBe(
      "https://wallgame.io/puzzles/7",
    );
  });

  it("describes the home page without querying", async () => {
    let queries = 0;
    const counting = () => {
      queries += 1;
      return load();
    };

    for (const path of ["/", "//"]) {
      const json = await structuredDataForPath(path, counting);
      expect(JSON.parse(json!)).toEqual(homeStructuredData());
    }
    expect(queries).toBe(0);
  });

  it("gives nothing for a puzzle that is not in the enabled list", async () => {
    for (const path of ["/puzzles/8", "/puzzles/no-such-row"]) {
      expect(await structuredDataForPath(path, load)).toBeUndefined();
    }
  });

  it("gives nothing, and never queries, on every other page", async () => {
    let queries = 0;
    const counting = () => {
      queries += 1;
      return load();
    };

    for (const path of [
      "/play",
      "/puzzles",
      "/puzzles/",
      "/puzzles/7/extra",
      "/puzzle/game/abc123/4",
      "/solo-campaign/1",
      "/game/abc123",
    ]) {
      expect(await structuredDataForPath(path, counting)).toBeUndefined();
    }
    expect(queries).toBe(0);
  });

  it("fails open on a stalled database: the page waits only so long", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const started = performance.now();
      const json = await structuredDataForPath(
        "/puzzles/7",
        () => new Promise<EnabledSavedPuzzle[]>(() => undefined),
        20,
      );
      expect(json).toBeUndefined();
      expect(performance.now() - started).toBeLessThan(1000);
      expect(quiet).toHaveBeenCalledTimes(1);
    } finally {
      quiet.mockRestore();
    }
  });

  it("fails open: a database fault costs the markup, not the page", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const json = await structuredDataForPath("/puzzles/7", () =>
        Promise.reject(new Error("connection refused")),
      );
      expect(json).toBeUndefined();
      expect(quiet).toHaveBeenCalledTimes(1);
    } finally {
      quiet.mockRestore();
    }
  });
});

describe("pageHeadForPath: canonical path", () => {
  const canonical = async (...args: Parameters<typeof pageHeadForPath>) =>
    (await pageHeadForPath(...args)).canonicalPath;

  it("names a puzzle page by number, whichever slug opened it", async () => {
    for (const path of ["/puzzles/7", "/puzzles/7/", "/puzzles/rowid-seven"]) {
      expect(await canonical(path, load)).toBe("/puzzles/7");
    }
  });

  it("keeps the row id for a puzzle whose name has no number", async () => {
    // The sitemap lists it by row id too (savedPuzzlePath), so the two agree.
    expect(await canonical("/puzzles/rowid-unnumbered", load)).toBe(
      "/puzzles/rowid-unnumbered",
    );
  });

  it("keeps the requested path for a puzzle not in the enabled list", async () => {
    for (const path of ["/puzzles/8", "/puzzles/no-such-row"]) {
      expect(await canonical(path, load)).toBe(path);
    }
  });

  it("keeps the requested path on every other page", async () => {
    for (const path of ["/", "//", "/play", "/puzzles", "/game/abc123"]) {
      expect(await canonical(path, load)).toBe(path);
    }
  });

  it("keeps the requested path when the database fails", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(
        await canonical("/puzzles/rowid-seven", () =>
          Promise.reject(new Error("connection refused")),
        ),
      ).toBe("/puzzles/rowid-seven");
    } finally {
      quiet.mockRestore();
    }
  });
});

describe("pageHeadForPath: title, description and heading", () => {
  it("builds a puzzle's copy only from what its page shows", async () => {
    const seven = await pageHeadForPath("/puzzles/rowid-seven", load);
    expect(seven.meta).toEqual({
      title: "Puzzle 7 - Wall Game puzzles",
      description: "Puzzle 7 by Nilo. Difficulty: 4/5. Variant: Classic.",
    });
    expect(seven.heading).toBe("Puzzle 7");

    // A generated puzzle shows no byline and no difficulty on its card.
    const one = await pageHeadForPath("/puzzles/1", load);
    expect(one.meta).toEqual({
      title: "Puzzle 1 - Wall Game puzzles",
      description: "Puzzle 1. Variant: Standard.",
    });

    // An authored puzzle with no difficulty shows its byline only.
    expect(
      (await pageHeadForPath("/puzzles/rowid-unnumbered", load)).meta
        .description,
    ).toBe("Corner trap by Tim. Variant: Classic.");
  });

  it("leaves out the variant when the row's config has none, and still serves the page", async () => {
    const head = await pageHeadForPath("/puzzles/7", () =>
      Promise.resolve([{ ...PUZZLES[1], variant: null }]),
    );
    expect(head.meta).toEqual({
      title: "Puzzle 7 - Wall Game puzzles",
      description: "Puzzle 7 by Nilo. Difficulty: 4/5.",
    });
    expect(head.heading).toBe("Puzzle 7");
  });

  it("gives a puzzle not in the enabled list the generic copy and no heading", async () => {
    const head = await pageHeadForPath("/puzzles/8", load);
    expect(head.meta).toEqual(DEFAULT_PAGE_META);
    expect(head.heading).toBeUndefined();
  });

  it("gives the generic copy and no heading when the database fails", async () => {
    const quiet = spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const head = await pageHeadForPath("/puzzles/7", () =>
        Promise.reject(new Error("connection refused")),
      );
      expect(head.meta).toEqual(DEFAULT_PAGE_META);
      expect(head.heading).toBeUndefined();
    } finally {
      quiet.mockRestore();
    }
  });

  it("gives every sitemap page but the home page its heading, and the route's copy", async () => {
    for (const path of CANONICAL_PATHS) {
      const head = await pageHeadForPath(path, load);
      expect(head.meta).toEqual(pageMetaForPath(path));
      expect(head.heading).toBe(path === "/" ? undefined : PAGE_HEADINGS[path]);
    }
    expect((await pageHeadForPath("/game/abc123", load)).heading).toBe(
      undefined,
    );
  });
});
