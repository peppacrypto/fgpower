/**
 * The share images' palette: the clean light tokens of globals.css `:root`,
 * fixed — a preview looks the same in every app and chat. Satori can't read
 * CSS variables, so the values are repeated here; theme.test.ts keeps them
 * in step.
 */
export const OG = {
  BG: "#f7f8f6",
  SURFACE: "#ffffff",
  SURFACE_2: "#f0f2ef",
  RULE: "#e1e6e1",
  FG: "#17201b",
  MUTED: "#5e6a63",
  ACCENT: "#246b4a",
  ACCENT_INK: "#ffffff",
  ACCENT_SOFT: "#ecf3ed",
} as const;

/** The domain printed on images (the link itself is in the post's text). */
export const OG_DOMAIN = "fgpower.monster";
