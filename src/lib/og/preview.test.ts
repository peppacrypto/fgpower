import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PROFILE_FIXTURES, WORKOUT_FIXTURES } from "./fixtures";
import { brandTile } from "./fonts";
import { ProfileOgCard } from "./profile-card";
import { brandCardPng, renderPng } from "./render";
import { OG } from "./theme";
import { StoryImage, WorkoutOgCard } from "./workout-images";

/**
 * Renders every share image from the fixtures, through the functions the
 * routes call. To look at them (no dev server, no database, no network):
 *   OG_PREVIEW_DIR=/tmp/fgpower-og npx vitest run src/lib/og/preview.test.ts
 * Without the variable nothing is written; the assertions run either way.
 */
const CARD = { width: 1200, height: 630 };
const STORY = { width: 1080, height: 1920 };
/** Instagram covers a story above y 250 and below y 1670. */
const STORY_SAFE = { top: 250, bottom: 1670 };

const background = [1, 3, 5].map((i) => parseInt(OG.BG.slice(i, i + 2), 16));
const outDir = process.env.OG_PREVIEW_DIR;

async function avatar(): Promise<string> {
  const png = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#7a8f84" } })
    .png()
    .toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** True when every pixel of the rows [top, bottom) is the page background. */
async function isBlank(png: Buffer, top: number, bottom: number): Promise<boolean> {
  const { data, info } = await sharp(png)
    .extract({ left: 0, top, width: STORY.width, height: bottom - top })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i] !== background[0] || data[i + 1] !== background[1] || data[i + 2] !== background[2]) return false;
  }
  return true;
}

describe("share image previews", () => {
  // A glyph no bundled font has would make Satori download one mid-render.
  // (next/og loads its own wasm with fetch("data:…"): in memory, let through.)
  const realFetch = globalThis.fetch;
  const requested: string[] = [];
  let tile: string;

  beforeAll(async () => {
    vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.startsWith("data:")) return realFetch(input, init);
      requested.push(url);
      return Promise.reject(new Error("a share image tried to reach the network"));
    });
    tile = await brandTile();
    if (outDir) mkdirSync(outDir, { recursive: true });
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    expect(requested).toEqual([]);
  });

  async function check(name: string, png: Buffer, size: { width: number; height: number }) {
    if (outDir) writeFileSync(join(outDir, `${name}.png`), png);
    const image = sharp(png);
    expect(await image.metadata()).toMatchObject({ format: "png", ...size });
    // The light page background in the corner: the retired dark style fails here.
    const corner = await image.extract({ left: 4, top: 4, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
    expect([...corner]).toEqual(background);
  }

  it("brand card", async () => {
    await check("brand-card", await brandCardPng(), CARD);
  });

  for (const [name, data] of Object.entries(WORKOUT_FIXTURES)) {
    it(`workout card: ${name}`, async () => {
      await check(`workout-card--${name}`, await renderPng(WorkoutOgCard({ data, tile }), CARD), CARD);
    });

    it(`story: ${name}, inside the safe area`, async () => {
      const png = await renderPng(StoryImage({ data, tile }), STORY);
      await check(`story--${name}`, png, STORY);
      expect(await isBlank(png, 0, STORY_SAFE.top)).toBe(true);
      expect(await isBlank(png, STORY_SAFE.bottom, STORY.height)).toBe(true);
    });
  }

  it("profile card: full", async () => {
    const data = { ...PROFILE_FIXTURES.full, avatar: await avatar() };
    await check("profile--full", await renderPng(ProfileOgCard({ data, tile }), CARD), CARD);
  });

  it("profile card: private-initials", async () => {
    const data = PROFILE_FIXTURES["private-initials"];
    await check("profile--private-initials", await renderPng(ProfileOgCard({ data, tile }), CARD), CARD);
  });
});
