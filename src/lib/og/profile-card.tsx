import { stripEmoji, truncate } from "@/lib/social/public-workout";
import { plural } from "@/lib/utils/format";
import { InitialsAvatar, OgFrame, OgWordmark, text } from "./parts";
import { OG, OG_DOMAIN } from "./theme";

/**
 * A public profile's link preview (/u/<handle>, 1200×630): photo, name,
 * handle, bio, counts — the current program only when the owner shows it —
 * and whether the account is private. Nothing a signed-out visitor of /u
 * wouldn't see.
 */
export interface ProfileImageData {
  name: string;
  username: string;
  bio: string | null;
  followers: number;
  following: number;
  program: string | null;
  isPrivate: boolean;
  /** A data URI (fetched through fetchAvatarDataUri), or null for initials. */
  avatar: string | null;
}

export function ProfileOgCard({ data, tile }: { data: ProfileImageData; tile: string }) {
  const name = truncate(stripEmoji(data.name), 40) || `@${data.username}`;
  const bio = data.bio ? truncate(stripEmoji(data.bio).replace(/\s+/g, " "), 120) : null;
  const long = name.length > 24;
  return (
    <OgFrame>
      <div style={{ display: "flex", gap: 40, alignItems: "flex-start" }}>
        {data.avatar ? (
          // eslint-disable-next-line @next/next/no-img-element -- Satori renders plain <img>
          <img src={data.avatar} width={160} height={160} style={{ borderRadius: 80 }} alt="" />
        ) : (
          <InitialsAvatar name={name} size={160} />
        )}
        <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
          <div style={text(long ? 52 : 64, 600, OG.FG, { lineHeight: 1.05, letterSpacing: -1.3 })}>{name}</div>
          <div style={text(26, 400, OG.MUTED, { marginTop: 8 })}>{`@${data.username}`}</div>
          {bio ? <div style={text(28, 400, OG.MUTED, { lineHeight: 1.35, marginTop: 20 })}>{bio}</div> : null}
          <div style={text(24, 600, OG.FG, { marginTop: 20 })}>
            {`${plural(data.followers, "seguidor", "seguidores")} · ${data.following} seguindo`}
          </div>
          <div style={{ display: "flex", gap: 12, marginTop: 20 }}>
            {data.program ? (
              <div style={text(22, 600, OG.ACCENT, { background: OG.ACCENT_SOFT, padding: "8px 16px", borderRadius: 12 })}>
                {`Treinando: ${truncate(stripEmoji(data.program), 30)}`}
              </div>
            ) : null}
            {data.isPrivate ? (
              <div style={text(22, 400, OG.FG, { background: OG.SURFACE_2, padding: "8px 16px", borderRadius: 12 })}>Conta privada</div>
            ) : null}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", flex: 1 }} />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `2px solid ${OG.RULE}`, paddingTop: 20 }}>
        <OgWordmark size={28} tile={tile} />
        <div style={text(22)}>{`${OG_DOMAIN}/u/${data.username}`}</div>
      </div>
    </OgFrame>
  );
}
