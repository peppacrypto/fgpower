"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { describeActionFailure, OFFLINE_ERROR } from "@/components/social/run-action";
import { ActionErrorText } from "@/components/social/session-expired";
import { editFinishedWorkout, type FinishedSetEdit } from "@/lib/actions/workouts";
import { isSessionExpiredError } from "@/lib/auth/session-expired";
import { formatSet, parseDecimalInput } from "@/lib/training/set-plan";
import { leavesNoWorkingSet, validateEditRow, type RowError } from "@/lib/training/edit-set-validation";
import { cn } from "@/lib/utils/cn";
import { SetKindSheet } from "../../set-kind-sheet";

export interface EditableExercise {
  logId: string;
  name: string;
  /** A hold: the reps are seconds. */
  timed: boolean;
  sets: {
    id: string;
    label: string;
    name: string;
    /** A warm-up the user marked (it can be counted again). */
    warmup: boolean;
    /** The set as saved: "40 kg × 10". */
    detail: string;
    weight: string;
    reps: string;
    rir: string;
  }[];
}

/** `warmup`: the kind it will have once saved (staged with the row number's sheet). */
type Row = { weight: string; reps: string; rir: string; removed: boolean; warmup: boolean };

const GRID = "grid grid-cols-[2.25rem_minmax(0,1fr)_minmax(0,1fr)_3rem_3rem] items-center gap-1.5";

/** A Next.js navigation thrown through an action (the save's redirect to the summary). */
function isNavigation(err: unknown) {
  try {
    unstable_rethrow(err);
    return false;
  } catch {
    return true;
  }
}

/**
 * The finished workout's counted sets as boxes — the workout screen's grid —
 * to correct, take out, or (from the row number) mark as a warm-up or count
 * again. Only what changed is sent; the server checks the window, the rows
 * and that a working set is left.
 */
export function EditSetsForm({
  sessionId,
  exercises,
  summaryHref,
}: {
  sessionId: string;
  exercises: EditableExercise[];
  summaryHref: string;
}) {
  const initial = Object.fromEntries(
    exercises.flatMap((ex) =>
      ex.sets.map((s) => [s.id, { weight: s.weight, reps: s.reps, rir: s.rir, removed: false, warmup: s.warmup }]),
    ),
  ) as Record<string, Row>;
  const [rows, setRows] = useState<Record<string, Row>>(initial);
  const [invalid, setInvalid] = useState<Map<string, RowError>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [kindSheet, setKindSheet] = useState<{ id: string; name: string; detail: string | null } | null>(null);

  const change = (id: string, patch: Partial<Row>) => {
    setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));
    if (invalid.has(id)) {
      const next = new Map(invalid);
      next.delete(id);
      setInvalid(next);
    }
  };

  function save() {
    setError(null);
    const edits: FinishedSetEdit[] = [];
    const bad = new Map<string, RowError>();
    for (const [id, row] of Object.entries(rows)) {
      const before = initial[id];
      if (row.removed) {
        edits.push({ setLogId: id, weightKg: null, reps: null, rir: null, remove: true });
        continue;
      }
      const kindChanged = row.warmup !== before.warmup;
      // Still a warm-up (staged to count, edited, then marked again): nothing of it counts, and the server takes
      // no values for a warm-up row, so sending them would refuse the whole save.
      if (row.warmup && before.warmup) continue;
      if (!kindChanged && row.weight === before.weight && row.reps === before.reps && row.rir === before.rir) continue;
      const problem = validateEditRow(row);
      if (problem) {
        bad.set(id, problem);
        continue;
      }
      edits.push({
        setLogId: id,
        weightKg: parseDecimalInput(row.weight)!,
        reps: Math.round(parseDecimalInput(row.reps)!),
        rir: parseDecimalInput(row.rir),
        ...(kindChanged ? { warmup: row.warmup } : {}),
      });
    }
    setInvalid(bad);
    if (bad.size > 0) {
      setError("Corrija os valores destacados nas séries marcadas — ou tire a série.");
      return;
    }
    if (leavesNoWorkingSet(Object.values(rows))) {
      setError("Sem nenhuma série o treino não existe: para isso, use “Excluir treino” no resumo.");
      return;
    }
    if (edits.length === 0) {
      setError("Nada mudou.");
      return;
    }
    startTransition(async () => {
      try {
        const r = await editFinishedWorkout(sessionId, edits);
        setError(
          r.reason === "EXPIRED"
            ? "O prazo para corrigir este treino acabou (24 h depois de finalizado)."
            : r.reason === "EMPTY"
              ? "Sem nenhuma série o treino não existe: para isso, use “Excluir treino” no resumo."
              : "Não foi possível salvar. Atualize a página e tente de novo.",
        );
      } catch (err) {
        // Saved: the action is opening the summary.
        if (isNavigation(err)) return;
        if (unstable_isUnrecognizedActionError(err)) {
          window.location.reload();
          return;
        }
        // Nothing was saved. Offline, the login gone ("Entrar" back to this page), or a retry.
        const { error: why } = await describeActionFailure();
        setError(
          isSessionExpiredError(why)
            ? `${why} Nada foi alterado.`
            : why === OFFLINE_ERROR
              ? "Sem conexão — nada foi alterado. Tente de novo quando o sinal voltar."
              : "Não foi possível salvar agora — nada foi alterado. Tente de novo.",
        );
      }
    });
  }

  return (
    <div className="mt-6 flex flex-col gap-6">
      {exercises.map((ex) => (
        <section key={ex.logId} aria-labelledby={`edit-${ex.logId}`}>
          <div className="flex items-baseline gap-3">
            <h2 id={`edit-${ex.logId}`} className="min-w-0 flex-1 text-base font-semibold leading-snug wrap-break-word">
              {ex.name}
            </h2>
          </div>
          <div className={cn(GRID, "px-1 pb-1 pt-2 text-xs font-medium text-muted")}>
            <span className="text-center">Série</span>
            <span className="text-center">kg</span>
            <span className="text-center">{ex.timed ? "seg" : "reps"}</span>
            <span className="text-center">RIR</span>
            <span aria-hidden />
          </div>
          <div className="flex flex-col gap-1.5">
            {ex.sets.map((s) => {
              const row = rows[s.id];
              const reason = invalid.get(s.id);
              const msgId = `edit-msg-${s.id}`;
              const kindChanged = row.warmup !== s.warmup;
              // A warm-up's boxes are locked (it doesn't count), unless they hold an error to fix.
              const locked = row.removed || pending || (row.warmup && !reason);
              const typed = validateEditRow(row) === null;
              const fieldBad = (field: "weight" | "reps" | "rir") =>
                reason === "value" ? field !== "rir" : reason === "rir" ? field === "rir" : false;
              const box = (field: "weight" | "reps" | "rir", label: string, inputMode: "decimal" | "numeric") => (
                <input
                  type="text"
                  inputMode={inputMode}
                  autoComplete="off"
                  aria-label={`${s.name} — ${label}`}
                  aria-invalid={fieldBad(field) ? true : undefined}
                  aria-describedby={fieldBad(field) ? msgId : undefined}
                  disabled={locked}
                  value={row[field]}
                  placeholder={field === "rir" ? "–" : undefined}
                  onChange={(e) => change(s.id, { [field]: e.target.value })}
                  className={cn(
                    "h-12 w-full min-w-0 rounded-[var(--radius-md)] border bg-surface px-1 text-center text-lg font-semibold tabular-nums placeholder:font-normal placeholder:text-muted disabled:opacity-40",
                    field === "rir" && "text-base",
                    fieldBad(field) ? "border-2 border-warning" : "border-field",
                  )}
                />
              );
              return (
                <div key={s.id} data-edit-row={s.id}>
                  <div className={cn(GRID, "rounded-[var(--radius-md)] px-1 py-1", row.removed && "bg-surface-2")}>
                    <button
                      type="button"
                      disabled={pending || row.removed}
                      aria-haspopup="dialog"
                      aria-label={`${s.name} — opções`}
                      onClick={() =>
                        setKindSheet({
                          id: s.id,
                          name: s.name,
                          detail: typed
                            ? formatSet(parseDecimalInput(row.weight), Math.round(parseDecimalInput(row.reps)!), { timed: ex.timed })
                            : s.detail,
                        })
                      }
                      className={cn(
                        // 44 × 48 px to tap: the 36 px column, widened to the left (the grid stays the workout screen's).
                        "-ml-2 flex min-h-12 w-[calc(100%+0.5rem)] items-center justify-center text-center text-[15px] font-semibold tabular-nums underline decoration-dotted underline-offset-2",
                        row.warmup ? "text-muted" : s.label.startsWith("E") ? "text-warning" : "text-foreground",
                        row.removed && "line-through opacity-50",
                      )}
                    >
                      {row.warmup && !s.warmup ? "A" : s.label}
                    </button>
                    {box("weight", "kg", "decimal")}
                    {box("reps", ex.timed ? "segundos" : "repetições", "numeric")}
                    {box("rir", "RIR", "decimal")}
                    <button
                      type="button"
                      disabled={pending || row.warmup}
                      onClick={() => change(s.id, { removed: !row.removed })}
                      aria-pressed={row.removed}
                      aria-label={row.removed ? `Manter ${s.name.toLowerCase()}` : `Tirar ${s.name.toLowerCase()}`}
                      className={cn(
                        "flex size-12 items-center justify-center rounded-[var(--radius-md)] border transition-colors",
                        row.removed ? "border-accent text-accent" : "border-border text-muted hover:border-danger hover:text-danger",
                      )}
                    >
                      {row.removed ? <Undo2 className="size-4" /> : <Trash2 className="size-4" />}
                    </button>
                  </div>
                  {row.removed ? (
                    <p className="px-1 pt-0.5 text-[13px] font-medium text-muted">
                      Sai do treino ao salvar
                    </p>
                  ) : reason ? (
                    <p id={msgId} className="px-1 pt-0.5 text-[13px] font-medium text-warning">
                      {reason === "rir" ? "RIR inválido" : "Falta kg ou reps"}
                    </p>
                  ) : kindChanged ? (
                    <p className="px-1 pt-0.5 text-[13px] font-medium text-muted">
                      {row.warmup ? "Vira aquecimento ao salvar" : "Volta a contar ao salvar"}
                    </p>
                  ) : row.warmup ? (
                    <p className="px-1 pt-0.5 text-[13px] font-medium text-muted">Aquecimento · não conta</p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ))}

      {kindSheet ? (
        <SetKindSheet
          name={kindSheet.name}
          detail={kindSheet.detail}
          warmup={rows[kindSheet.id].warmup}
          onPick={(warmup) => {
            change(kindSheet.id, { warmup });
            setKindSheet(null);
          }}
          onClose={() => setKindSheet(null)}
        />
      ) : null}
      {error ? (
        <p role="alert" className="rounded-[var(--radius-md)] bg-danger-soft px-3 py-2.5 text-[13px] font-medium text-danger">
          <ActionErrorText error={error} />
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button size="lg" variant="strong" className="w-full sm:w-auto" disabled={pending} onClick={save}>
          {pending ? "Salvando…" : "Salvar correções"}
        </Button>
        <Button size="lg" variant="ghost" className="w-full sm:w-auto" disabled={pending} asChild>
          <Link href={summaryHref}>Cancelar</Link>
        </Button>
      </div>
    </div>
  );
}
