import { OgFrame, OgWordmark, text } from "./parts";
import { OG } from "./theme";

/**
 * The fallback preview (1200×630): a revoked link, a missing profile or a
 * failed render still shows the brand — never a broken image.
 */
export function BrandOgCard({ tile, kicker }: { tile: string; kicker?: string }) {
  return (
    <OgFrame>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "space-between" }}>
        <OgWordmark size={34} tile={tile} />
        <div style={{ display: "flex", flexDirection: "column" }}>
          {kicker ? <div style={text(24, 600, OG.ACCENT)}>{kicker}</div> : null}
          <div style={text(80, 800, OG.FG, { lineHeight: 1.04, letterSpacing: -1.6, marginTop: kicker ? 16 : 0 })}>Treine com um motivo.</div>
          <div style={text(28, 400, OG.MUTED, { marginTop: 24 })}>Grátis · sem cartão · musculação com evidência</div>
        </div>
      </div>
    </OgFrame>
  );
}
