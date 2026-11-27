import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OG } from "./theme";

/**
 * The share images repeat the light tokens of globals.css (Satori can't read
 * CSS variables). In October the app moved to the clean light design and the
 * images stayed dark because nothing tied the two: this test does.
 */
const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
const root = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
const token = (name: string) => root.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`))?.[1]?.toLowerCase();

/** WCAG 2.x contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(bl);
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("share image palette", () => {
  it("is the light tokens of globals.css :root", () => {
    expect(OG.BG).toBe(token("background"));
    expect(OG.SURFACE).toBe(token("surface"));
    expect(OG.SURFACE_2).toBe(token("surface-2"));
    expect(OG.RULE).toBe(token("border"));
    expect(OG.FG).toBe(token("foreground"));
    expect(OG.MUTED).toBe(token("muted"));
    expect(OG.ACCENT).toBe(token("accent"));
    expect(OG.ACCENT_INK).toBe(token("accent-foreground"));
    expect(OG.ACCENT_SOFT).toBe(token("accent-soft"));
  });

  it("keeps none of the retired dark style", () => {
    const values = Object.values(OG).map((v) => v.toLowerCase());
    expect(values).not.toContain("#c3ff4d");
    expect(values).not.toContain("#0a0a0b");
  });

  it("reads every text on its background at WCAG AA (4.5:1)", () => {
    const pairs: [string, string][] = [
      [OG.FG, OG.SURFACE],
      [OG.FG, OG.BG],
      [OG.FG, OG.SURFACE_2],
      [OG.FG, OG.ACCENT_SOFT],
      [OG.MUTED, OG.SURFACE],
      [OG.MUTED, OG.BG],
      [OG.MUTED, OG.ACCENT_SOFT],
      [OG.ACCENT, OG.SURFACE],
      [OG.ACCENT, OG.BG],
      [OG.ACCENT, OG.ACCENT_SOFT],
      [OG.ACCENT_INK, OG.ACCENT],
    ];
    for (const [text, bg] of pairs) expect(contrast(text, bg), `${text} on ${bg}`).toBeGreaterThanOrEqual(4.5);
  });
});
