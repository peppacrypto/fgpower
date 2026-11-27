import type { CSSProperties, ReactNode } from "react";
import { OG } from "./theme";

/**
 * Building blocks of the share images (next/og → Satori): inline styles
 * only, and every element with more than one child is display:flex — Satori
 * throws otherwise.
 */

/**
 * A line of text in pixels, sentence case. Only the bundled weights: Satori
 * would pick the nearest face for any other, silently.
 */
export function text(size: number, weight: 400 | 600 | 800 = 400, color: string = OG.MUTED, extra: CSSProperties = {}): CSSProperties {
  return { fontFamily: "Inter", fontWeight: weight, fontSize: size, lineHeight: 1.3, color, ...extra };
}

/** The 1200×630 cards' frame: a white panel on the page background, as the app's `.panel` (inner box 1028×498). */
export function OgFrame({ children }: { children: ReactNode }) {
  return (
    <div style={{ width: "100%", height: "100%", display: "flex", background: OG.BG, padding: 28, fontFamily: "Inter", color: OG.FG }}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          flex: 1,
          background: OG.SURFACE,
          border: `2px solid ${OG.RULE}`,
          borderRadius: 40,
          padding: "36px 56px",
        }}
      >
        {children}
      </div>
    </div>
  );
}

/** The FG tile and "FGPOWER" with POWER in accent. */
export function OgWordmark({ size, tile }: { size: number; tile: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: size * 0.4 }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Satori renders plain <img> */}
      <img src={tile} width={size * 1.6} height={size * 1.6} style={{ borderRadius: size * 0.35 }} alt="" />
      <div style={{ display: "flex", fontFamily: "Inter", fontWeight: 800, fontSize: size, color: OG.FG, letterSpacing: -0.5 }}>
        FG<span style={{ color: OG.ACCENT }}>POWER</span>
      </div>
    </div>
  );
}

/** The accent "PR" / "2 PRs" tag. */
export function PrTag({ text: label, size }: { text: string; size: number }) {
  return (
    <div
      style={{
        ...text(size, 600, OG.ACCENT_INK),
        background: OG.ACCENT,
        padding: `${size * 0.3}px ${size * 0.6}px`,
        borderRadius: size * 0.5,
      }}
    >
      {label}
    </div>
  );
}

/** A person's initials in a circle, where no avatar can be drawn. */
export function InitialsAvatar({ name, size }: { name: string; size: number }) {
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "?";
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: size / 2,
        background: OG.ACCENT_SOFT,
        color: OG.ACCENT,
        fontFamily: "Inter",
        fontWeight: 600,
        fontSize: size * 0.4,
      }}
    >
      {initials}
    </div>
  );
}
