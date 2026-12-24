import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useI18n } from "../../hooks/useI18n";
import { useTextDiff } from "../../hooks/useTextDiff";
import type { TextEdit } from "../../services/documents/textDiff";
import { parseFrontmatter } from "../../utils/frontmatter";
import {
  inserting,
  buildWritingEdit,
  proposedFields,
  proposedText,
  properties,
  sentenceEdits,
  type WritingTarget,
  type Proposal,
  type Field,
} from "./writing";

interface Props {
  review: { target: WritingTarget; result: Proposal };
  apply: (change: { edits: TextEdit[]; content: string }) => void;
  back: () => void;
}
export function WritingReview({
  review: { target, result },
  apply,
  back,
}: Props) {
  const { t } = useI18n();
  const { before, mode } = target;
  const after = useMemo(() => proposedText(target, result), [target, result]);
  const compare = mode === "polish" || mode === "full";
  const raw = useTextDiff(
    compare ? before : undefined,
    compare ? after : undefined,
  );
  const edits = useMemo(() => {
    if (before === after) return [];
    if (!compare || raw === null)
      return [{ from: 0, to: before.length, insert: after }];
    if (!raw) return;
    return mode === "polish" ? sentenceEdits(before, raw) : raw;
  }, [before, after, compare, raw, mode]);
  const [excluded, setExcluded] = useState(new Set<number>());
  const [fields, setFields] = useState(new Set<Field>());
  const original = useMemo(
    () =>
      mode === "full" ? parseFrontmatter(target.content).frontmatter : null,
    [mode, target],
  );
  const metadata = mode === "full" ? proposedFields(result) : {};
  const keys = properties.filter(
    (key) =>
      metadata[key] !== undefined &&
      JSON.stringify(metadata[key]) !== JSON.stringify(original?.[key]),
  );
  const selected = edits?.filter((_, index) => !excluded.has(index)) ?? [];
  const count = selected.length + fields.size;
  function confirm() {
    const patch = Object.fromEntries(
      [...fields].map((key) => [key, metadata[key]]),
    );
    apply(buildWritingEdit(target, selected, patch));
  }
  const line = (a: string, b: string) => (
    <div className="xw-lines">
      {a && <del>{a}</del>}
      {b && <ins>{b}</ins>}
    </div>
  );
  return (
    <>
      <div className="xz-row xw-review-title">
        <button onClick={back}>
          <ArrowLeft size={14} />
          {t("xz_back")}
        </button>
        <span>{t(`writing_${mode}`)}</span>
      </div>
      {edits === undefined ? (
        <p role="status">{t("ai_reviewLoading")}</p>
      ) : !edits.length && !keys.length ? (
        <p>{t("ai_reviewUnchanged")}</p>
      ) : (
        <>
          {keys.map((key) => (
            <label className="xw-change" key={key}>
              <input
                type="checkbox"
                checked={fields.has(key)}
                onChange={() => {
                  const next = new Set(fields);
                  if (next.has(key)) next.delete(key);
                  else next.add(key);
                  setFields(next);
                }}
              />
              <div>
                {t(`writing_${key}`)}
                {line(String(original?.[key] ?? ""), String(metadata[key]))}
              </div>
            </label>
          ))}
          {compare ? (
            edits.map(({ from, to, insert }, index) => (
              <label key={index} className="xw-change">
                <input
                  type="checkbox"
                  aria-label={t("writing_change", { index: index + 1 })}
                  checked={!excluded.has(index)}
                  onChange={() => {
                    const next = new Set(excluded);
                    if (next.has(index)) next.delete(index);
                    else next.add(index);
                    setExcluded(next);
                  }}
                />
                {line(before.slice(from, to), insert)}
              </label>
            ))
          ) : (
            <div className="xw-result">{after}</div>
          )}
          <div className="xz-row xw-confirm">
            <button className="xz-primary" disabled={!count} onClick={confirm}>
              {compare
                ? t("writing_apply", { count })
                : inserting(mode)
                  ? t(target.insertAfterSelection ? "xz_after" : "xz_atCursor")
                  : t(
                      target.insertAfterSelection
                        ? "xz_replace"
                        : "writing_replaceParagraph",
                    )}
            </button>
          </div>
        </>
      )}
    </>
  );
}
