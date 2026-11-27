import type { SharedWorkout } from "@/lib/data/share";
import { isWorkoutMilestone } from "@/lib/programming/milestones";
import { exerciseLine, formatShareDate, storyStats, stripEmoji, truncate } from "@/lib/social/public-workout";
import { plural } from "@/lib/utils/format";
import { OgFrame, OgWordmark, PrTag, text } from "./parts";
import { OG, OG_DOMAIN } from "./theme";

/**
 * A shared workout's two images: the link preview (1200×630, /t/<token>'s
 * og:image) and the story (1080×1920, "Compartilhar imagem"). Both show only
 * what the /t page shows — the loads only when the owner shows them — and no
 * emoji (Satori would fetch their glyphs at render time).
 */

export interface WorkoutImageData {
  workoutName: string;
  date: string;
  ordinal: number;
  milestone: boolean;
  stats: { label: string; value: string }[];
  records: { name: string; text: string }[];
  exercises: { name: string; line: string }[];
  author: { name: string; username: string | null };
  caption: string | null;
}

export function workoutImageData(shared: SharedWorkout): WorkoutImageData {
  const clean = (text: string, max: number) => truncate(stripEmoji(text), max);
  return {
    workoutName: clean(shared.view.workoutName, 60) || "Treino",
    date: formatShareDate(shared.finishedAt),
    ordinal: shared.ordinal,
    milestone: isWorkoutMilestone(shared.ordinal),
    stats: storyStats(shared.view, shared.durationSeconds),
    records: shared.view.records.map((r) => ({ name: clean(r.exerciseName, 48), text: r.text })),
    exercises: shared.view.exercises.map((e) => ({ name: clean(e.name, 60), line: exerciseLine(e) })),
    author: { name: clean(shared.author.name, 40) || "Atleta", username: shared.author.username },
    caption: shared.activity.caption ? clean(shared.activity.caption, 120) || null : null,
  };
}

const byline = (a: WorkoutImageData["author"]) => (a.username ? `${a.name} (@${a.username})` : a.name);

/** The /t/<token> link preview, 1200×630. */
export function WorkoutOgCard({ data, tile }: { data: WorkoutImageData; tile: string }) {
  const long = data.workoutName.length > 34;
  return (
    <OgFrame>
      <OgWordmark size={30} tile={tile} />
      <div style={text(24, 600, OG.ACCENT, { marginTop: 28 })}>{`Treino concluído · ${data.date}`}</div>
      <div style={text(long ? 56 : 72, 600, OG.FG, { lineHeight: 1.08, letterSpacing: long ? -1.1 : -1.4, marginTop: 6 })}>
        {data.workoutName}
      </div>
      <div style={{ display: "flex", marginTop: 28, gap: 56 }}>
        {data.stats.map((s) => (
          <div key={s.label} style={{ display: "flex", flexDirection: "column" }}>
            <div style={text(22)}>{s.label}</div>
            <div style={text(44, 600, OG.FG, { lineHeight: 1.15, marginTop: 2, whiteSpace: "nowrap" })}>{s.value}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", flex: 1 }} />
      <div style={{ display: "flex", alignItems: "center", gap: 16, borderTop: `2px solid ${OG.RULE}`, paddingTop: 20 }}>
        {data.records.length > 0 ? <PrTag size={20} text={data.records.length === 1 ? "1 PR" : `${data.records.length} PRs`} /> : null}
        {/* One line whatever the name and handle: a wrapped byline would push the footer out of the panel. */}
        <div style={text(26, 600, OG.FG, { flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" })}>
          {byline(data.author)}
        </div>
      </div>
    </OgFrame>
  );
}

/*
 * The story keeps its content inside Instagram's safe area (y 250–1670): a
 * 1420 px column. What doesn't fit is left out whole (exercises first,
 * then records), never cut through; "+N exercícios" says what's missing.
 */
const SAFE_HEIGHT = 1420;
const PAD_X = 96;
const CONTENT_WIDTH = 1080 - 2 * PAD_X;

function nameStyle(name: string) {
  const size = name.length <= 26 ? 96 : name.length <= 44 ? 80 : 66;
  // ~0.56 em per character, on the wide side for the 600 weight.
  const perLine = Math.max(1, Math.floor(CONTENT_WIDTH / (size * 0.56)));
  const lines = Math.min(4, Math.ceil(name.length / perLine));
  return { size, height: lines * size * 1.08 };
}

/**
 * Lines the caption takes at 34 px, on the safe side: capitals are about a
 * third wider, and wrapping wastes some of every line. The caption is
 * clamped to this, so wider text ends on "…" instead of running into the
 * footer.
 */
function captionLines(caption: string): number {
  const capitals = caption.match(/\p{Lu}/gu)?.length ?? 0;
  const em = capitals * 0.68 + (caption.length + 2 - capitals) * 0.5; // + the quotes
  return Math.ceil((em * 34 * 1.1) / CONTENT_WIDTH);
}

/**
 * What the story shows and how tall it is (`height`, at most SAFE_HEIGHT).
 * The numbers are the blocks' heights as StoryImage draws them, rounded up:
 * change a size or a margin there and change it here (preview.test.ts
 * measures the drawn image against this).
 */
export function storyLayout(data: WorkoutImageData) {
  const name = nameStyle(data.workoutName);
  const caption = data.caption ? captionLines(data.caption) : 0;
  const fixed =
    71 + // wordmark row
    64 + 39 + // eyebrow
    20 + name.height +
    44 + 147 + // stat tiles
    (data.milestone ? 85 : 0) +
    (caption ? 40 + caption * 45 : 0) +
    24 + 112; // clear space above the footer, footer
  let room = SAFE_HEIGHT - fixed;
  const RECORD_ROW = 136;
  const EXERCISE_ROW = 54;
  const SECTION_HEAD = 44 + 39;
  let records = 0;
  if (data.records.length > 0 && room >= SECTION_HEAD + RECORD_ROW) {
    records = Math.min(3, data.records.length, Math.floor((room - SECTION_HEAD) / RECORD_ROW));
    // Leave room for at least two exercises when there are any.
    while (records > 1 && room - SECTION_HEAD - records * RECORD_ROW < SECTION_HEAD + 2 * EXERCISE_ROW) records--;
    room -= SECTION_HEAD + records * RECORD_ROW;
  }
  let exercises = 0;
  if (room >= SECTION_HEAD + EXERCISE_ROW) {
    const rows = Math.floor((room - SECTION_HEAD) / EXERCISE_ROW);
    exercises = data.exercises.length <= rows ? data.exercises.length : Math.max(0, Math.min(6, rows - 1));
    exercises = Math.min(6, exercises);
  }
  const more = data.exercises.length - exercises;
  // The "+N exercícios" line takes a row of its own.
  if (exercises > 0) room -= SECTION_HEAD + (exercises + (more > 0 ? 1 : 0)) * EXERCISE_ROW;
  return { name, captionLines: caption, records, exercises, more, height: SAFE_HEIGHT - room };
}

/** The story image, 1080×1920. */
export function StoryImage({ data, tile }: { data: WorkoutImageData; tile: string }) {
  const layout = storyLayout(data);
  // Only an "h + min" duration is this long; smaller, it stays on one line in its tile.
  const statSize = data.stats.some((s) => s.value.length > 7) ? 40 : 52;
  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        background: OG.BG,
        padding: `250px ${PAD_X}px`,
        fontFamily: "Inter",
        color: OG.FG,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <OgWordmark size={44} tile={tile} />
        <div style={text(26)}>{`Nº ${data.ordinal}`}</div>
      </div>
      <div style={text(30, 600, OG.ACCENT, { marginTop: 64 })}>{`Treino concluído · ${data.date}`}</div>
      <div
        style={text(layout.name.size, 600, OG.FG, {
          lineHeight: 1.08,
          marginTop: 20,
          letterSpacing: -2,
          maxHeight: layout.name.height + 8,
          overflow: "hidden",
        })}
      >
        {data.workoutName}
      </div>
      <div style={{ display: "flex", marginTop: 44, gap: 16 }}>
        {data.stats.map((s) => (
          <div
            key={s.label}
            style={{
              display: "flex",
              flexDirection: "column",
              flex: 1,
              minWidth: 0,
              background: OG.SURFACE,
              border: `3px solid ${OG.RULE}`,
              borderRadius: 28,
              padding: "22px 24px",
              overflow: "hidden",
            }}
          >
            <div style={text(24)}>{s.label}</div>
            <div style={text(statSize, 600, OG.FG, { lineHeight: 1.15, marginTop: 6, whiteSpace: "nowrap" })}>{s.value}</div>
          </div>
        ))}
      </div>
      {data.milestone ? (
        <div style={{ display: "flex", marginTop: 28 }}>
          <div style={text(28, 600, OG.ACCENT, { background: OG.ACCENT_SOFT, borderRadius: 999, padding: "10px 22px" })}>
            {`Dossiê nº ${data.ordinal}`}
          </div>
        </div>
      ) : null}
      {layout.records > 0 ? (
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={text(30, 600, OG.FG, { marginTop: 44 })}>
            {data.records.length > layout.records ? `Recordes · ${data.records.length}` : "Recordes"}
          </div>
          {data.records.slice(0, layout.records).map((r) => (
            <div
              key={r.name}
              style={{ display: "flex", alignItems: "center", marginTop: 14, padding: "20px 24px", background: OG.ACCENT_SOFT, borderRadius: 28 }}
            >
              <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0 }}>
                <div style={text(34, 600, OG.FG, { lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" })}>
                  {r.name}
                </div>
                <div style={text(26, 400, OG.MUTED, { marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" })}>
                  {r.text}
                </div>
              </div>
              <div style={{ display: "flex", marginLeft: 20 }}>
                <PrTag size={24} text="PR" />
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {layout.exercises > 0 ? (
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={text(30, 600, OG.FG, { marginTop: 44 })}>{`Exercícios · ${data.exercises.length}`}</div>
          {data.exercises.slice(0, layout.exercises).map((e, i) => (
            <div key={`${i}-${e.name}`} style={{ display: "flex", alignItems: "baseline", marginTop: 14, gap: 20 }}>
              <div
                style={text(32, 600, OG.FG, {
                  lineHeight: 1.2,
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                  whiteSpace: "nowrap",
                  textOverflow: "ellipsis",
                })}
              >
                {e.name}
              </div>
              <div style={text(26)}>{e.line}</div>
            </div>
          ))}
          {layout.more > 0 ? (
            <div style={text(24, 400, OG.MUTED, { marginTop: 14 })}>{`+${plural(layout.more, "exercício", "exercícios")}`}</div>
          ) : null}
        </div>
      ) : null}
      {data.caption ? (
        <div style={text(34, 400, OG.FG, { display: "block", lineClamp: layout.captionLines, marginTop: 40 })}>{`“${data.caption}”`}</div>
      ) : null}
      <div style={{ display: "flex", flex: 1 }} />
      <div style={{ display: "flex", flexDirection: "column", borderTop: `3px solid ${OG.RULE}`, paddingTop: 28 }}>
        <div style={text(34, 600, OG.FG, { lineHeight: 1.2 })}>Treine com um motivo.</div>
        <div style={text(24, 400, OG.MUTED, { marginTop: 8 })}>
          {data.author.username ? `@${data.author.username} · ${OG_DOMAIN}` : OG_DOMAIN}
        </div>
      </div>
    </div>
  );
}
