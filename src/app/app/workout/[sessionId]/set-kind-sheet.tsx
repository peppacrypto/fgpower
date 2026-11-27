"use client";

import { Flame, Undo2 } from "lucide-react";
import { ActionSheet, SheetItem } from "@/components/ui/action-sheet";
import { useRestoreFocus } from "@/components/ui/use-restore-focus";

/** What a warm-up does not count for: said in the sheet, under marked rows and in the edit screen. */
export const WARMUP_CONSEQUENCE = "Aquecimento não conta para recordes, volume nem próxima carga.";

/**
 * A set row's menu, opened from its number (the workout screen and "Editar
 * séries"): mark a row that counts as a warm-up, or count a marked warm-up
 * again. One item; `onPick` gets the kind asked for (true = warm-up). The
 * parent unmounts it to close, after `onPick` too. Focus goes back to the row
 * number unless the pick moved it on purpose (the undo button under a marked row).
 */
export function SetKindSheet({
  name,
  detail,
  warmup,
  onPick,
  onClose,
}: {
  /** The row's name, the sheet's title: "Série 1", "Série extra 1", "Aquecimento 1". */
  name: string;
  /** The typed set when filled ("40 kg × 10", see formatSet), else null. */
  detail?: string | null;
  /** The row is a marked warm-up now. */
  warmup: boolean;
  onPick: (warmup: boolean) => void;
  onClose: () => void;
}) {
  useRestoreFocus();
  return (
    <ActionSheet
      title={name}
      labelledBy="set-kind-sheet-title"
      subtitle={
        <>
          {detail ? <span className="block font-medium tabular-nums text-foreground">{detail}</span> : null}
          <span className="block">{WARMUP_CONSEQUENCE}</span>
        </>
      }
      onClose={onClose}
    >
      {warmup ? (
        <SheetItem icon={<Undo2 />} onClick={() => onPick(false)}>
          Contar como série do treino
        </SheetItem>
      ) : (
        <SheetItem icon={<Flame />} onClick={() => onPick(true)}>
          Marcar como aquecimento
        </SheetItem>
      )}
    </ActionSheet>
  );
}
