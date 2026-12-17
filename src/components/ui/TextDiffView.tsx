import type { TextEdit } from "../../services/documents/textDiff";
import { useI18n } from "../../hooks/useI18n";

interface Props {
  before: string;
  edits: readonly TextEdit[];
  excluded?: ReadonlySet<number>;
  onToggle?: (index: number) => void;
}

export function TextDiffView({ before, edits, excluded, onToggle }: Props) {
  const { t } = useI18n();
  let line = 1;
  let cursor = 0;
  return (
    <div className="space-y-3">
      {edits.map(({ from, to, insert }, index) => {
        line += before.slice(cursor, from).split("\n").length - 1;
        cursor = from;
        const removed = before.slice(from, to);
        const context = before
          .slice(Math.max(edits[index - 1]?.to ?? 0, from - 100), from)
          .trimEnd()
          .split("\n")
          .at(-1);
        return (
          <section
            key={index}
            className="overflow-hidden rounded-lg border border-black/10 dark:border-white/15"
          >
            <label className="flex items-center gap-2 px-3 py-2 text-xs font-medium">
              {onToggle && (
                <input
                  type="checkbox"
                  checked={!excluded?.has(index)}
                  onChange={() => onToggle(index)}
                />
              )}
              {t("diff_changeLine", { index: index + 1, line })}
            </label>
            {context && (
              <div className="truncate px-3 pb-1 text-xs text-gray-500 dark:text-gray-400">
                {context}
              </div>
            )}
            {removed && (
              <pre className="whitespace-pre-wrap break-words bg-red-50 px-3 py-2 font-mono text-sm text-red-900 dark:bg-red-950/40 dark:text-red-200">
                − {removed}
              </pre>
            )}
            {insert && (
              <pre className="whitespace-pre-wrap break-words bg-emerald-50 px-3 py-2 font-mono text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                + {insert}
              </pre>
            )}
          </section>
        );
      })}
    </div>
  );
}
