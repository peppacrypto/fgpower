"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Info, Plus, Trash2, Undo2 } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { formatDecimal, type SetKind } from "@/lib/training/set-plan";
import { formatKg, plural } from "@/lib/utils/format";

export type DraftField = "weight" | "reps" | "rir";

export interface SetTableRowModel {
  id: string;
  kind: SetKind;
  ordinal: number;
  values: Record<DraftField, string>;
  suggestion: { weightKg: number | null; reps: number | null };
  done: boolean;
  /**
   * The row's trip to the server: "sending" until the server confirms it
   * (also while queued behind another save), "pending" once a send failed —
   * it is kept on this device and resent by itself (never "tap ✓ again") —
   * and "held" while the login has expired: it waits for the user to sign in.
   */
  sync: "sending" | "pending" | "held" | null;
  error: string | null;
  /** Only kg or only reps typed: the empty box, flagged — the row won't count. */
  missing: "weight" | "reps" | null;
  /** A ✓'d set that beats the user's record (pr-moment): the row's square "PR" mark. */
  record?: boolean;
  /** A warm-up the user marked (was a working row): shown with the warm-ups, with its undo under it. */
  marked?: boolean;
  /** Its kind change is on its way to the server: the row's kind controls wait. */
  kindBusy?: boolean;
}

/** Accessible names of the boxes ("Série 2 — kg"). */
export const FIELD_LABEL: Record<DraftField, string> = { weight: "kg", reps: "repetições", rir: "RIR" };

/** A box's accessible name word; a timed hold's reps box holds seconds ("Série 1 — segundos"). */
export function fieldLabel(field: DraftField, timed = false): string {
  return field === "reps" && timed ? "segundos" : FIELD_LABEL[field];
}

/** Série · kg · reps · RIR · ✓ — kg and reps take the room; the ✓ is a full 48px target. Mirrored by loading.tsx. */
const GRID = "grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_3rem_3rem] items-center gap-1.5";

/**
 * Every set the program prescribes is an open row of boxes (kg · reps · RIR ·
 * ✓), so the whole exercise can be filled at a glance. Warm-ups are optional:
 * folded into one line with their suggested loads until the user opens them
 * to log them. Sets beyond the prescription live in a separate, clearly
 * labelled "Séries extras" block and are only created on demand.
 */
export function SetTable({
  warmups,
  prescribed,
  extras,
  prescribedCount,
  hint,
  onChange,
  onBlurRow,
  onToggle,
  onRemoveExtra,
  onAddExtra,
  addingExtra,
  warmupsOpen,
  onToggleWarmups,
  onExplainRir,
  timed = false,
  flashRowId = null,
  loadCheck = null,
  onConfirmLoad,
  onFixLoad,
  onMarkWarmup,
  onRowMenu,
  onUnmarkWarmup,
}: {
  warmups: SetTableRowModel[];
  prescribed: SetTableRowModel[];
  extras: SetTableRowModel[];
  prescribedCount: number;
  /**
   * What the grey numbers are. `shown`: explained above the rows; `folded`:
   * behind an (i) once the user has used them a few times (`open` while
   * unfolded); `none`: a first time, explained by the callout above instead.
   * Decided outside of typing: it must not appear or vanish under the finger.
   */
  hint: { mode: "shown" | "folded" | "none"; source: "progression" | "last-time"; open: boolean; onToggle: () => void };
  onChange: (id: string, field: DraftField, value: string) => void;
  onBlurRow: (id: string) => void;
  onToggle: (id: string) => void;
  onRemoveExtra: (id: string) => void;
  onAddExtra: () => void;
  addingExtra: boolean;
  warmupsOpen: boolean;
  onToggleWarmups: () => void;
  /** The RIR column header explains RIR (a sheet with the 0–4 scale). */
  onExplainRir: () => void;
  /** A hold: the reps column holds seconds ("seg"). */
  timed?: boolean;
  /** The row whose "PR" mark was just earned: it pops in (once per tap). */
  flashRowId?: { id: string; n: number } | null;
  /**
   * A ✓ held back because its load is far from the reference ("225 kg? Último: 22,5 kg").
   * `warmup`: it may be a warm-up typed in a working row — "É aquecimento" is offered too.
   */
  loadCheck?: { id: string; text: string; warmup?: boolean } | null;
  onConfirmLoad?: (id: string) => void;
  onFixLoad?: (id: string) => void;
  /** "É aquecimento" on the load question. */
  onMarkWarmup?: (id: string) => void;
  /** The number of a prescribed or extra row was tapped: its menu (mark as warm-up). */
  onRowMenu?: (id: string) => void;
  /** "Contar como série do treino" under a row the user marked as warm-up. */
  onUnmarkWarmup?: (id: string) => void;
}) {
  const rowProps = { onChange, onBlurRow, onToggle, timed, flashRowId, loadCheck, onConfirmLoad, onFixLoad, onMarkWarmup, onRowMenu };
  // The fold (Registrar/Ocultar, the one-line ramp) is the program's warm-ups'; rows the user marked always show.
  const { program: programWarmups, marked } = splitWarmups(warmups);
  // Rows holding something stay open: a logged warm-up is never hidden.
  const warmupsHaveData = programWarmups.some((r) => r.done || r.values.weight.trim() !== "" || r.values.reps.trim() !== "");
  const showWarmupRows = programWarmups.length > 0 && (warmupsOpen || warmupsHaveData);
  const warmupRowsShown = showWarmupRows || marked.length > 0;
  const ramp = programWarmups
    .filter((r) => r.suggestion.weightKg !== null && r.suggestion.reps !== null)
    .map((r) => `~${formatKg(r.suggestion.weightKg)} × ${r.suggestion.reps}`);
  const hintText = (
    <p className="mb-2 text-[13px] leading-snug text-muted">
      Números em cinza <span className="italic">em itálico</span> são sugestões
      {hint.source === "progression" ? " (a progressão de hoje)" : " (último treino / série de cima)"}. Toque ✓ para
      usá-los ou digite os seus.
    </p>
  );
  // The column names sit right above the first rows on screen.
  const columns = (
    <div className={cn(GRID, "px-1 pb-1 text-xs font-medium text-muted")}>
      <span className="text-center">Série</span>
      <span className="text-center">kg</span>
      <span className="text-center">{timed ? "seg" : "reps"}</span>
      <button
        type="button"
        onClick={onExplainRir}
        aria-haspopup="dialog"
        aria-label="O que é RIR?"
        className="-my-3 inline-flex items-center justify-center gap-0.5 py-3 underline decoration-dotted underline-offset-2 hover:text-foreground"
      >
        RIR <Info className="size-3" />
      </button>
      <span className="text-center" aria-hidden>
        ✓
      </span>
    </div>
  );
  return (
    <div className="flex flex-col">
      {hint.mode === "shown" ? hintText : null}

      {warmups.length > 0 ? (
        <section aria-label="Aquecimento" className="mb-3">
          <div className="flex items-center justify-between gap-3">
            <p className="eyebrow">
              Aquecimento
              {programWarmups.length > 0 ? (
                <>
                  {" "}
                  · <span className="font-normal">opcional</span>
                </>
              ) : null}
            </p>
            {warmupsHaveData || programWarmups.length === 0 ? null : (
              <button
                type="button"
                onClick={onToggleWarmups}
                aria-expanded={showWarmupRows}
                aria-label={showWarmupRows ? "Ocultar aquecimento" : "Registrar aquecimento"}
                className="-my-3 inline-flex min-h-11 shrink-0 items-center gap-1 px-1 text-[13px] font-semibold text-accent"
              >
                {showWarmupRows ? "Ocultar" : "Registrar"}
                <ChevronDown className={cn("size-3.5 transition-transform", showWarmupRows && "rotate-180")} />
              </button>
            )}
          </div>
          {showWarmupRows || programWarmups.length === 0 ? null : (
            // One quiet line (12px keeps it to one line on a 390px phone): the sets come first.
            <p className="text-xs leading-5 text-muted tabular-nums">
              {plural(programWarmups.length, "série leve", "séries leves")}
              {ramp.length > 0 ? (
                <>
                  : <span className="text-foreground">{ramp.join(" · ")}</span>
                </>
              ) : (
                " antes da 1ª série — sem registrar, se preferir"
              )}
            </p>
          )}
          {warmupRowsShown ? (
            <div className="mt-1.5">
              {columns}
              <div className="flex flex-col gap-1.5">
                {showWarmupRows
                  ? programWarmups.map((row) => <SetRowInputs key={row.id} row={row} {...rowProps} />)
                  : null}
                {marked.map((row) => (
                  <div key={row.id}>
                    <SetRowInputs row={row} {...rowProps} />
                    <UnmarkWarmupButton row={row} onUnmark={() => onUnmarkWarmup?.(row.id)} />
                  </div>
                ))}
              </div>
              {marked.length > 0 ? (
                <p className="mt-1 px-1 text-xs leading-snug text-muted">Não conta para recordes, volume nem próxima carga.</p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <section aria-label="Séries prescritas">
        <div className="flex items-start justify-between gap-2">
          <BlockLabel>
            Séries do treino <span className="font-normal text-muted">· {prescribedCount}</span>
          </BlockLabel>
          {hint.mode === "folded" ? (
            <button
              type="button"
              onClick={hint.onToggle}
              aria-expanded={hint.open}
              aria-label="Como funcionam os números em cinza"
              className="-my-3 -mr-2 flex size-11 shrink-0 items-center justify-center text-muted hover:text-foreground"
            >
              <Info className="size-4" />
            </button>
          ) : null}
        </div>
        {hint.mode === "folded" && hint.open ? hintText : null}
        {warmupRowsShown ? null : columns}
        <div className="flex flex-col gap-1.5">
          {prescribed.map((row) => (
            <SetRowInputs key={row.id} row={row} {...rowProps} />
          ))}
        </div>
      </section>

      {extras.length > 0 ? (
        <section aria-label="Séries extras" className="mt-5">
          <BlockLabel>
            Séries extras <span className="tag tag--spec ml-1 align-middle font-medium text-muted">além do prescrito</span>
          </BlockLabel>
          <div className="flex flex-col gap-2.5">
            {extras.map((row) => (
              <div key={row.id}>
                <SetRowInputs row={row} {...rowProps} />
                <RemoveExtraButton row={row} onRemove={() => onRemoveExtra(row.id)} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Optional, so a calm ghost button: the next step below is the strong one. */}
      <button
        type="button"
        onClick={onAddExtra}
        disabled={addingExtra}
        className="mt-3 flex min-h-11 w-full flex-wrap items-center justify-center gap-x-2 rounded-[var(--radius-md)] px-3 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-surface-2 disabled:opacity-50"
      >
        <Plus className="size-4 text-accent" />
        {addingExtra ? "Adicionando…" : "Adicionar série extra"}
        <span className="font-normal text-muted">
          · {prescribedCount === 1 ? "além da série do treino" : `além das ${prescribedCount} do treino`}
        </span>
      </button>
    </div>
  );
}

/**
 * Left-aligned, away from the ✓ column; a row with values asks once more
 * ("Remover?") so a tap that lands low on ✓ can't delete a logged set.
 */
function RemoveExtraButton({ row, onRemove }: { row: SetTableRowModel; onRemove: () => void }) {
  const [armed, setArmed] = useState(false);
  // Spoken for SR users: the armed state and its 4 s expiry aren't otherwise announced.
  const [note, setNote] = useState("");
  const hasValues = row.values.weight.trim() !== "" || row.values.reps.trim() !== "";
  // A-080: once armed, disarm after 4 s and tell SR users it was cancelled. The
  // armed prompt itself is announced from the click handler below — setting it
  // synchronously in the effect body would cascade renders — so the effect owns
  // only the timeout, whose setState runs from a later callback, not inline.
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => {
      setArmed(false);
      setNote("Remoção cancelada.");
    }, 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <div className="mt-1 flex justify-start">
      <button
        type="button"
        onClick={() => {
          if (hasValues && !armed) {
            setArmed(true);
            setNote(`Remover extra ${row.ordinal}? Toque de novo para confirmar.`);
          } else onRemove();
        }}
        disabled={row.sync === "sending"}
        className={cn(
          "inline-flex min-h-11 items-center gap-1 px-1 text-xs disabled:opacity-40",
          armed ? "font-semibold text-danger" : "text-muted hover:text-danger",
        )}
      >
        <Trash2 className="size-3.5" />
        {armed ? `Remover extra ${row.ordinal}? Toque de novo` : `Remover extra ${row.ordinal}`}
      </button>
      <span aria-live="assertive" className="sr-only">
        {note}
      </span>
    </div>
  );
}

/**
 * Counts a marked warm-up again: one tap (the row's values stay as they are),
 * left-aligned under the row, away from the ✓ column. Takes focus after a
 * mark, so the undo is right there and no keyboard pops up.
 */
function UnmarkWarmupButton({ row, onUnmark }: { row: SetTableRowModel; onUnmark: () => void }) {
  return (
    <div className="mt-1 flex justify-start">
      <button
        type="button"
        data-kind-undo={row.id}
        onClick={onUnmark}
        disabled={row.sync === "sending" || row.kindBusy === true}
        aria-label={`${rowName(row)} — contar como série do treino`}
        className="inline-flex min-h-11 items-center gap-1 px-1 text-xs text-muted hover:text-foreground disabled:opacity-40"
      >
        <Undo2 className="size-3.5" />
        Contar como série do treino
      </button>
    </div>
  );
}

/** The program's warm-ups (they ramp and fold) and the rows the user marked as warm-up, each in order. */
export function splitWarmups<R extends Pick<SetTableRowModel, "marked">>(warmups: R[]): { program: R[]; marked: R[] } {
  return { program: warmups.filter((r) => !r.marked), marked: warmups.filter((r) => r.marked) };
}

/** The number button's accessible name: its menu, and the record it holds (the visible "PR" is inside it). */
export function rowMenuLabel(row: Pick<SetTableRowModel, "kind" | "ordinal" | "record">): string {
  return `${rowName(row)} — opções${row.record ? " · recorde pessoal" : ""}`;
}

function BlockLabel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn("mb-1.5 text-[15px] font-semibold leading-snug text-foreground", className)}>
      {children}
    </p>
  );
}

function rowLabel(row: SetTableRowModel) {
  if (row.kind === "WARMUP") return `A${row.ordinal}`;
  if (row.kind === "EXTRA") return `E${row.ordinal}`;
  return String(row.ordinal);
}

export function rowName(row: Pick<SetTableRowModel, "kind" | "ordinal">) {
  if (row.kind === "WARMUP") return `Aquecimento ${row.ordinal}`;
  if (row.kind === "EXTRA") return `Série extra ${row.ordinal}`;
  return `Série ${row.ordinal}`;
}

function SetRowInputs({
  row,
  onChange,
  onBlurRow,
  onToggle,
  timed,
  flashRowId,
  loadCheck,
  onConfirmLoad,
  onFixLoad,
  onMarkWarmup,
  onRowMenu,
}: {
  row: SetTableRowModel;
  onChange: (id: string, field: DraftField, value: string) => void;
  onBlurRow: (id: string) => void;
  onToggle: (id: string) => void;
  timed: boolean;
  flashRowId: { id: string; n: number } | null;
  loadCheck: { id: string; text: string; warmup?: boolean } | null;
  onConfirmLoad?: (id: string) => void;
  onFixLoad?: (id: string) => void;
  onMarkWarmup?: (id: string) => void;
  onRowMenu?: (id: string) => void;
}) {
  const name = rowName(row);
  const missingId = useId();
  /**
   * The row has focus: its "Falta reps" line waits until the user leaves it —
   * typing kg and moving on to reps must not push the rows below up and down.
   */
  const [focused, setFocused] = useState(false);
  const checking = loadCheck?.id === row.id ? loadCheck : null;
  const repsRef = useRef<HTMLInputElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);
  const flashN = flashRowId?.id === row.id ? flashRowId.n : null;
  // The record just earned: the mark pops in (a still mark under reduced motion).
  useEffect(() => {
    const el = markRef.current;
    if (flashN === null || !el || typeof el.animate !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.animate(
      [
        { transform: "scale(0.3)", opacity: 0 },
        { transform: "scale(1.35)", opacity: 1, offset: 0.55 },
        { transform: "scale(1)", opacity: 1 },
      ],
      { duration: 480, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" },
    );
  }, [flashN]);
  /**
   * Keyboard flow: "next" on kg jumps to reps; "done" on reps (or RIR)
   * completes the row like ✓ and closes the keyboard, so the rest starts.
   */
  const onEnter = (f: DraftField) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (f === "weight") {
      repsRef.current?.focus();
      return;
    }
    if (!row.done) onToggle(row.id);
    e.currentTarget.blur();
  };
  const field = (f: DraftField, label: string, placeholder: string, inputMode: "decimal" | "numeric") => (
    <input
      ref={f === "reps" ? repsRef : undefined}
      type="text"
      inputMode={inputMode}
      autoComplete="off"
      enterKeyHint={f === "weight" ? "next" : "done"}
      aria-label={`${name} — ${label}`}
      value={row.values[f]}
      placeholder={placeholder}
      onChange={(e) => onChange(row.id, f, e.target.value)}
      onBlur={() => onBlurRow(row.id)}
      onKeyDown={onEnter(f)}
      // Only kg or only reps: the empty box is flagged in words too (W-170), not by its border alone.
      aria-invalid={row.missing === f || (f === "weight" && checking !== null) ? true : undefined}
      aria-describedby={row.missing === f && !row.error ? missingId : undefined}
      className={cn(
        "h-12 w-full min-w-0 rounded-[var(--radius-md)] border bg-surface px-1 text-center text-lg font-semibold tabular-nums transition-colors placeholder:font-normal placeholder:italic placeholder:text-muted",
        // RIR is optional and narrow: a notch smaller than kg and reps.
        f === "rir" && "text-base",
        row.done
          ? "border-accent"
          : row.missing === f || (f === "weight" && checking)
            ? "border-2 border-warning"
            : "border-field",
      )}
    />
  );

  // What the empty box means: ✓ fills it with the grey suggestion when there is one; otherwise the set won't count.
  const missingText =
    row.missing === "weight"
      ? row.suggestion.weightKg !== null
        ? `Falta kg · ✓ preenche ${formatKg(row.suggestion.weightKg)}`
        : "Falta kg · a série não conta"
      : row.missing === "reps"
        ? row.suggestion.reps !== null
          ? `Falta ${timed ? "segundos" : "reps"} · ✓ preenche ${formatDecimal(row.suggestion.reps)}`
          : `Falta ${timed ? "segundos" : "reps"} · a série não conta`
        : null;
  const labelClass = cn(
    "flex flex-col items-center justify-center gap-1 text-center text-[15px] font-semibold leading-none tabular-nums",
    row.kind === "WARMUP" ? "text-muted" : row.kind === "EXTRA" ? "text-warning" : "text-foreground",
  );
  const prMark = row.record ? (
    <span
      ref={markRef}
      data-pr-mark
      className="inline-flex items-center justify-center rounded-[var(--radius-sm)] bg-accent px-1 py-0.5 text-xs font-bold leading-none text-accent-foreground"
    >
      PR<span className="sr-only"> · recorde pessoal</span>
    </span>
  ) : null;
  return (
    <div
      data-set-row={row.id}
      // Brought into view with its load question (W-088): clear of the floating rest bar.
      className="scroll-mb-40"
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div
        className={cn(
          GRID,
          "rounded-[var(--radius-md)] px-1 py-1 transition-colors",
          row.done ? "bg-accent-soft" : row.kind === "EXTRA" ? "bg-surface-2" : "",
        )}
      >
        {row.kind !== "WARMUP" && onRowMenu ? (
          // The row's menu (mark as warm-up) from its number: no sixth column at 390px. The
          // dotted underline is the RIR header's "tap me"; 44 × 48 px, reaching into the row's padding.
          <button
            type="button"
            onClick={() => onRowMenu(row.id)}
            disabled={row.kindBusy === true}
            aria-haspopup="dialog"
            aria-label={rowMenuLabel(row)}
            className={cn(
              labelClass,
              "-ml-2 min-h-12 w-[calc(100%+0.5rem)] rounded-[var(--radius-md)] hover:bg-surface-2 disabled:opacity-40",
            )}
          >
            <span className="underline decoration-dotted underline-offset-2">{rowLabel(row)}</span>
            {prMark}
          </button>
        ) : (
          <span className={labelClass}>
            {rowLabel(row)}
            {prMark}
          </span>
        )}
        {field("weight", FIELD_LABEL.weight, formatDecimal(row.suggestion.weightKg), "decimal")}
        {field("reps", fieldLabel("reps", timed), formatDecimal(row.suggestion.reps), "numeric")}
        {field("rir", "RIR", "–", "decimal")}
        <button
          type="button"
          onClick={() => onToggle(row.id)}
          aria-pressed={row.done}
          aria-label={row.done ? `${name} feita — toque para desfazer` : `Concluir ${name.toLowerCase()}`}
          data-sync={row.sync ?? undefined}
          className={cn(
            "flex size-12 items-center justify-center rounded-[var(--radius-md)] transition-colors",
            row.done
              ? "bg-accent text-accent-foreground hover:bg-accent-hover"
              : "border-2 border-field bg-surface text-muted hover:border-accent hover:text-accent",
          )}
        >
          <Check className={cn("size-5", row.sync === "sending" ? "animate-pulse" : "")} strokeWidth={3} />
        </button>
      </div>
      {checking ? (
        // A load far from the reference (a typo: "225" for 22,5) is asked about before it counts (W-088).
        // With "É aquecimento" (a warm-up typed in a working row?), the question takes its own
        // line and the three buttons the line below: beside them it would be squeezed to ~60px.
        <div role="alert" className="mt-1 flex flex-wrap items-center gap-x-3 rounded-[var(--radius-md)] bg-warning-soft px-3 py-1 text-[13px]">
          <span className={cn("min-w-0 font-semibold text-foreground", checking.warmup ? "basis-full pt-1.5" : "flex-1")}>
            {checking.text}
          </span>
          <span className="flex shrink-0 gap-1">
            <button
              type="button"
              onClick={() => onFixLoad?.(row.id)}
              className="min-h-11 px-2 font-semibold text-accent underline underline-offset-2"
            >
              Corrigir
            </button>
            {checking.warmup ? (
              <button
                type="button"
                onClick={() => onMarkWarmup?.(row.id)}
                className="min-h-11 px-2 font-semibold text-foreground underline underline-offset-2"
              >
                É aquecimento
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onConfirmLoad?.(row.id)}
              className="min-h-11 px-2 font-semibold text-foreground underline underline-offset-2"
            >
              Está certo
            </button>
          </span>
        </div>
      ) : row.error ? (
        <p role="alert" className="px-1 pt-1 text-[13px] font-medium text-danger">
          {row.error}
        </p>
      ) : row.sync === "pending" || row.sync === "held" ? (
        <p className="px-1 pt-1 text-[13px] font-medium text-warning">
          {row.sync === "held" ? "Pendente · entre de novo" : "Pendente · reenviando"}
        </p>
      ) : null}
      {/* Always in the DOM for aria-describedby; shown once the user leaves the half-filled row. */}
      {missingText && !row.error && !checking ? (
        <p
          id={missingId}
          className={cn("px-1 pt-1 text-[13px] font-medium text-warning", focused && "sr-only")}
        >
          {missingText}
        </p>
      ) : null}
    </div>
  );
}
