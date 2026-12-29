import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { CAT_FACES, MOUSE_FACES } from "../../shared/domain/pawn-styles";
import { CHROME } from "./chrome.mjs";
import {
  FACE_PATHS,
  composePawn,
  inlinePawn,
  isFaceFile,
  newComposePage,
  pawnOf,
  spotOf,
} from "./pawn-layers.mjs";
import { testTmp } from "./test-tmp";

/** This file's temp dirs, removed after its tests (cb84d862). */
const TEST_TMP = testTmp({ processTmp: true });

/** The message a promise rejects with, or null when it resolves. */
const errorOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return (err as Error).message;
  }
  return null;
};

const ORIGIN = "https://wallgame.io";
const INJECTION = `x" onerror="document.title='pwn'" x="`;

describe("pawnOf", () => {
  test("reads the piece and the colour of every calm pawn file the site ships", () => {
    // Not the faces: the capture blocks their files, so a page shows it only calm
    // pawns, and the tool draws the faces itself.
    const faces = [...CAT_FACES, ...MOUSE_FACES];
    const files = readdirSync(
      join(import.meta.dir, "../../frontend/public/pawns"),
    ).filter((f) => !faces.some((face) => f.includes(`-${face}-`)));
    expect(files).toHaveLength(80);
    expect(
      files.filter((f) => !pawnOf(`${ORIGIN}/pawns/${f}`, ORIGIN)),
    ).toEqual([]);
    expect(pawnOf(`${ORIGIN}/pawns/mouse-blue.svg`, ORIGIN)).toEqual({
      type: "mouse",
      color: "blue",
    });
    // A bot's own cat is a cat.
    expect(pawnOf(`${ORIGIN}/pawns/cat-ruthless-red.svg`, ORIGIN)).toEqual({
      type: "cat",
      coat: "ruthless",
      color: "red",
    });
  });

  test("every face file of the site is known, and a page's pawn is a calm one", () => {
    const faces = readdirSync(
      join(import.meta.dir, "../../frontend/public/pawns"),
    ).filter((f) => !pawnOf(`${ORIGIN}/pawns/${f}`, ORIGIN));
    expect(faces.map((f) => `/pawns/${f}`).sort()).toEqual(
      [...FACE_PATHS].sort(),
    );
    expect(isFaceFile(new URL(`${ORIGIN}/pawns/mouse-red.svg`))).toBe(false);
    expect(isFaceFile(new URL(`${ORIGIN}/pawns/mouse-caught-red.svg`))).toBe(
      true,
    );
  });

  test("an image of another host, folder or form is no pawn", () => {
    const refused = [
      "https://attacker.example/pawns/cat-red.svg",
      "http://wallgame.io/pawns/cat-red.svg",
      "https://wallgame.io.attacker.example/pawns/cat-red.svg",
      "https://user@wallgame.io/pawns/cat-red.svg",
      "https://wallgame.io/pawns/cat-red.svg?x=1",
      "https://wallgame.io/pawns/cat/cat3.svg",
      "https://wallgame.io/pawns/../api/cat-red.svg",
      "https://wallgame.io/api/games/x",
      "data:image/svg+xml;base64,PHN2Zy8+",
      INJECTION,
      "not a url",
    ];
    expect(refused.filter((s) => pawnOf(s, ORIGIN))).toEqual([]);
  });
});

describe("inlinePawn", () => {
  const src = `${ORIGIN}/pawns/cat-red.svg`;
  const reply =
    (type: string, size = 10) =>
    () =>
      Promise.resolve(
        new Response(new Uint8Array(size), {
          headers: { "content-type": type },
        }),
      );

  test("an off-site image is refused before any fetch", async () => {
    let fetched = 0;
    const fetchImpl = () => {
      fetched += 1;
      return reply("image/svg+xml")();
    };
    const off = "https://attacker.example/pawns/cat-red.svg";
    expect(await errorOf(inlinePawn(off, ORIGIN, fetchImpl))).toStartWith(
      "refused an image",
    );
    expect(fetched).toBe(0);
  });

  test("only an SVG reply of a pawn's size is inlined", async () => {
    expect(
      await inlinePawn(src, ORIGIN, reply("image/svg+xml; charset=utf-8")),
    ).toStartWith("data:image/svg+xml;base64,");
    for (const type of [INJECTION, "text/html", 'image/svg+xml" x="']) {
      expect(await errorOf(inlinePawn(src, ORIGIN, reply(type)))).toContain(
        "its type is not",
      );
    }
    expect(
      await errorOf(
        inlinePawn(src, ORIGIN, reply("image/svg+xml", 1024 * 1024)),
      ),
    ).toContain("bytes");
  });

  test("the fetch follows no redirect", async () => {
    let init: RequestInit | undefined;
    await inlinePawn(src, ORIGIN, (_url: string, i: RequestInit) => {
      init = i;
      return reply("image/svg+xml")();
    });
    expect(init?.redirect).toBe("error");
  });
});

/*
  The audit's own case (b2a19d62), in a real Chromium: a server whose
  Content-Type closes the src attribute and adds onerror. The site's
  storyboard runs this Chrome on auntie; a box without it skips.
*/
describe.skipIf(!existsSync(CHROME))("composePawn in Chromium", () => {
  /** Compose a pawn from a server that answers with `type`. */
  const compose = async (type: string) => {
    const requests: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (req) => {
        requests.push(new URL(req.url).pathname);
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>',
          { headers: { "content-type": type } },
        );
      },
    });
    const browser = await chromium.launch({ executablePath: CHROME });
    const dir = TEST_TMP.dir("pawn-layers-");
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      const page = await newComposePage(browser, {
        viewport: { width: 30, height: 30 },
      });
      const out = join(dir, "out.png");
      const error = await errorOf(
        composePawn(page, `${origin}/pawns/cat-red.svg`, out, {
          origin,
          size: 30,
        }),
      );
      // The network is off on this page, whatever asks for it.
      await page.evaluate(
        (url) => fetch(url).catch(() => undefined),
        `${origin}/leak`,
      );
      return {
        error,
        requests,
        made: existsSync(out),
        title: await page.title(),
      };
    } finally {
      await browser.close();
      void server.stop(true);
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test("draws the pawn, and its page makes no request", async () => {
    expect(await compose("image/svg+xml")).toEqual({
      error: null,
      requests: ["/pawns/cat-red.svg"],
      made: true,
      title: "",
    });
  }, 30000);

  test("a hostile Content-Type stops the render; no script runs", async () => {
    const run = await compose(INJECTION);
    expect(run.error).toContain("its type is not");
    expect(run).toMatchObject({ made: false, title: "" });
  }, 30000);
});

/*
  Chromium's own sandbox stays on where the render opens a public page or
  composes a pawn (b2a19d62): Playwright passes --no-sandbox unless
  chromiumSandbox is true.
*/
test("the render's Chromium keeps its sandbox", () => {
  for (const file of ["render-game-video.mjs", "verify-shake-guard.mjs"]) {
    const src = readFileSync(join(import.meta.dir, file), "utf8");
    expect(src).not.toContain("--no-sandbox");
    expect(src).toContain("chromiumSandbox: true");
  }
});

describe("spotOf", () => {
  const cat = { type: "cat", color: "blue" };
  const mouse = { type: "mouse", color: "red" };

  test("a new capture: by the picture, in whatever order the page drew it", () => {
    // At a catch the site draws the cat first, whoever's cat it is.
    const here = [
      { x: 1, type: "cat", color: "blue" },
      { x: 2, type: "mouse", color: "red" },
    ];
    // Player 1's mouse is the first in the state's list, player 2's cat the second.
    expect(spotOf(here, mouse, 0)?.x).toBe(2);
    expect(spotOf(here, cat, 1)?.x).toBe(1);
    // Two cats on a cell: the colour says which.
    const cats = [{ x: 3, type: "cat", color: "red" }, here[0]];
    expect(spotOf(cats, cat, 0)?.x).toBe(1);
    expect(spotOf(here, { type: "dog", color: "red" }, 0)).toBeUndefined();
  });

  test("a capture from before: by the order of the state's list", () => {
    const here: { x: number; type?: string; color?: string }[] = [
      { x: 1 },
      { x: 2 },
    ];
    expect(spotOf(here, mouse, 0)?.x).toBe(1);
    expect(spotOf(here, cat, 1)?.x).toBe(2);
  });
});
