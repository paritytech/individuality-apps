// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * The card gallery: every look drawn with the real materials, through the
 * same WebGL renderer as the app's card (`card-looks/webgl.ts`), at rest and
 * tilted, and its flat face beside the one at rest, in one contact sheet. It
 * is how a change to a look is seen before a phone: run it, open the sheet.
 *
 * The flat column is the face a host without materials draws
 * (`pocket/humanity-face.ts`), laid out as the DOM the way the Android host
 * lays it out (`card-gallery/flat-face.ts`), in the dark theme, with the
 * archive's PNGs from `apps/humanity-worker/public/` (`npm run
 * humanity:pocket:images`).
 *
 *   npm run humanity:card:gallery
 *   npm run humanity:card:gallery -- --explorer .card-explorer-ref/explorer.html
 *
 * Writes `apps/humanity-app/.card-gallery/cards.png` (gitignored), and each
 * shot on its own under `.card-gallery/shots/` (the flat one as `<look>-flat.png`). With
 * `--explorer` and a copy of the card explorer, the explorer's rendering of
 * the same look is added after each of ours, to compare against the picks.
 *
 * It serves `scripts/card-gallery/` with Vite and drives it in headless
 * Chromium on SwiftShader, so it needs no GPU.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, type Page } from "playwright";
import { createServer } from "vite";

import { TENURE_RANKS, tenureRank, type TenureRankId } from "../../../packages/humanity-shared/src/card-looks/tenure.ts";
import type { PocketFace, PocketFaceState } from "../../../packages/humanity-shared/src/pocket/humanity-face.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const OUT = resolve(HERE, "../.card-gallery");
const WIDTH = 363;
const SCALE = 2;
const NAME = "alice.01";

/** The poses each look is shot in, by file key and column title: `sl_tilt`, `(gamma / 90, beta / 90)`. */
const POSES: [string, string, [number, number]][] = [
  ["rest", "at rest", [0, 40 / 90]],
  ["tilt", "tilted up-left", [-0.25, 0.25]],
  ["catch", "tilted right (the catch)", [0.32, 40 / 90]],
];

interface Scenario {
  label: string;
  state: PocketFaceState;
  /** The same look in the explorer (`ST.cardFor`), where it has one. */
  explorer?: { card: string; state: string; badge: string };
}

const member = (id: TenureRankId, kind: "member" | "at-risk" | "suspended" = "member"): Scenario => {
  const games = tenureRank(id).fromGames;
  const state: PocketFaceState =
    kind === "suspended"
      ? { stage: "suspended", tenureGames: games, restoring: false }
      : { stage: "member", tenureGames: games, mark: kind === "at-risk" ? "at-risk" : null };
  return {
    label: kind === "member" ? id : `${id}, ${kind}`,
    state,
    // The explorer names the tab's look by the word it was drawn under.
    explorer: { card: id, state: kind === "at-risk" ? "caution" : kind, badge: kind === "at-risk" ? "tab" : "none" },
  };
};

const CANDIDATE_CARDS = ["spark", "ignition", "flame", "fire", "blaze"];
const SCENARIOS: Scenario[] = [
  { label: "device", state: { stage: "new" } },
  ...[0, 0.25, 0.5, 0.75, 1].map((p, i) => ({
    label: `candidate ${p}`,
    state: { stage: "candidate", score: p * 8, threshold: 8 } as PocketFaceState,
    explorer: { card: CANDIDATE_CARDS[i]!, state: "member", badge: "none" },
  })),
  ...TENURE_RANKS.map((rank) => member(rank.id)),
  member("fresh", "at-risk"),
  member("strong", "at-risk"),
  member("veteran", "at-risk"),
  member("returning", "suspended"),
  member("enduring", "suspended"),
  member("veteran", "suspended"),
];

/** Writes a PNG data URL under the gallery's folder, and answers its path. */
function png(path: string, dataUrl: string): string {
  const file = resolve(OUT, path);
  mkdirSync(resolve(file, ".."), { recursive: true });
  writeFileSync(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64"));
  return file;
}

const argument = (flag: string) => {
  const at = process.argv.indexOf(flag);
  return at < 0 ? null : (process.argv[at + 1] ?? null);
};

async function explorerShots(page: Page, scenario: Scenario): Promise<string[]> {
  const spec = scenario.explorer;
  if (spec === undefined) return POSES.map(() => "");
  return Promise.all(
    POSES.map(([, , tilt]) =>
      page.evaluate(
        ({ spec, tilt, scale }) => {
          const explorer = (0, eval)("({ ST, lab })") as {
            ST: { cardFor(options: object): { shader: object } };
            lab: { renderShader(card: object, options: object): Promise<string> };
          };
          const card = explorer.ST.cardFor({ ...spec, ink: "satin", scheme: "print", finish: "printed", grey: false, tone: true });
          return explorer.lab.renderShader(card.shader, { scale, tilt });
        },
        { spec, tilt, scale: SCALE },
      ),
    ),
  );
}

const server = await createServer({
  root: resolve(HERE, "card-gallery"),
  // The worker's archive, where the flat face's images are: `pocket/mark.png` is served at `/pocket/mark.png`.
  publicDir: resolve(HERE, "../../humanity-worker/public"),
  configFile: false,
  logLevel: "error",
  define: { global: "globalThis" },
  server: { port: 0, host: "127.0.0.1" },
});
await server.listen();
const url = server.resolvedUrls?.local[0];
if (url === undefined) throw new Error("the gallery's server has no address");

const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  // Two device pixels per CSS pixel, so the flat shots match the materials shots' `SCALE`.
  const page = await browser.newPage({ deviceScaleFactor: SCALE, viewport: { width: 1280, height: 800 } });
  page.on("pageerror", (error) => console.error("gallery page:", error.message));
  await page.goto(url);
  await page.waitForFunction(() => document.title === "ready", null, { timeout: 120_000 });

  const explorerPath = argument("--explorer");
  const explorer = explorerPath === null ? null : await browser.newPage();
  if (explorer !== null && explorerPath !== null) {
    // npm runs this in the app's folder; the path is from where the command was typed.
    await explorer.goto(`file://${resolve(process.env["INIT_CWD"] ?? process.cwd(), explorerPath)}`);
    // The explorer's `ST` is a script's top-level const: a global binding, not a property of `window`.
    await explorer.waitForFunction("typeof ST !== 'undefined' && typeof lab !== 'undefined'");
    await explorer.evaluate(() => (globalThis as unknown as { lab: { loadFont(): Promise<void> } }).lab.loadFont());
  }

  const rows: { label: string; shots: string[] }[] = [];
  for (const scenario of SCENARIOS) {
    const face: PocketFace = { name: NAME, state: scenario.state };
    const ours: string[] = [];
    for (const [, , tilt] of POSES) {
      ours.push(
        await page.evaluate(
          ({ face, tilt, width, scale }) =>
            (globalThis as unknown as { gallery: { shot(...args: unknown[]): Promise<string> } }).gallery.shot(face, tilt, width, scale),
          { face, tilt, width: WIDTH, scale: SCALE },
        ),
      );
    }
    await page.evaluate(
      ({ face, width }) => (globalThis as unknown as { gallery: { flat(...args: unknown[]): Promise<void> } }).gallery.flat(face, width),
      { face, width: WIDTH },
    );
    const flat = `data:image/png;base64,${(await page.locator("#flat").screenshot({ omitBackground: true })).toString("base64")}`;
    const theirs = explorer === null ? [] : await explorerShots(explorer, scenario);
    const slug = scenario.label.replaceAll(/[^a-z0-9.]+/g, "-");
    png(`shots/${slug}-flat.png`, flat);
    for (const [i, [key]] of POSES.entries()) {
      const name = `${slug}-${key}`;
      png(`shots/${name}.png`, ours[i]!);
      if (theirs[i]) png(`shots/${name}-explorer.png`, theirs[i]!);
    }
    const shots = explorer === null ? ours : ours.flatMap((shot, i) => [shot, theirs[i] ?? ""]);
    // The flat card goes right after the materials card at rest: the pose it stands for.
    shots.splice(explorer === null ? 1 : 2, 0, flat);
    rows.push({ label: scenario.label, shots });
    console.log(`drew ${scenario.label}`);
  }

  const columns = POSES.flatMap(([, name]) => (explorer === null ? [name] : [name, `${name}, explorer`]));
  columns.splice(explorer === null ? 1 : 2, 0, "flat (no materials)");
  const sheet = await page.evaluate(
    ({ columns, rows, cell }) =>
      (globalThis as unknown as { gallery: { sheet(...args: unknown[]): Promise<string> } }).gallery.sheet(columns, rows, cell),
    { columns, rows, cell: { width: WIDTH, height: 234 } },
  );
  console.log(`wrote ${png("cards.png", sheet)}`);
} finally {
  await browser.close();
  await server.close();
}
