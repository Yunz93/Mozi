import { useEffect, useState } from "react";
import { applyDocumentSessionEdit } from "../../services/documents/documentSession";
import { applyTextEdits } from "../../services/documents/textDiff";
import { useTextDiff } from "../../hooks/useTextDiff";
import { recordBeforeAI } from "../../services/documents/localHistory";
import { selectDocumentSession } from "../../services/documents/sessionSnapshot";
import { Dialog } from "../ui/Dialog";
import { TextDiffView } from "../ui/TextDiffView";
import { useAppStore } from "../../store/appStore";
import type { PendingAiResult } from "../../store/uiStore";
import { useI18n } from "../../hooks/useI18n";

interface Review {
  result: PendingAiResult;
  excluded: Set<number>;
  full: boolean;
  stale: boolean;
}

export function AiResultReviewDialog() {
  const { t } = useI18n();
  const pending = useAppStore((state) => state.pendingAiResult);
  const [review, setReview] = useState<Review | null>(null);

  const edits = useTextDiff(
    pending?.previousContent,
    pending?.newContent,
    pending?.insertion,
  );
  useEffect(() => {
    setReview(
      pending
        ? { result: pending, excluded: new Set(), full: false, stale: false }
        : null,
    );
  }, [pending]);

  if (!pending) return null;
  const { previousContent: before, newContent: after } = pending;
  const current = review?.result === pending ? review : null;

  const selected = edits?.filter((_, i) => !current?.excluded.has(i));
  const close = () => {
    const state = useAppStore.getState();
    if (state.pendingAiResult === pending) state.setPendingAiResult(null);
  };
  const apply = (all: boolean) => {
    if (
      !current ||
      current.stale ||
      useAppStore.getState().pendingAiResult !== pending
    )
      return;
    const changes = (all ? edits : selected) ?? [
      { from: 0, to: before.length, insert: after },
    ];
    const content = all ? after : applyTextEdits(before, changes);
    if (content === before) return;
    const original = selectDocumentSession(useAppStore.getState());
    if (
      !applyDocumentSessionEdit({
        fileId: pending.fileId,
        content,
        previousContent: before,
        source: pending.source,
        edits: changes,
      })
    ) {
      setReview({ ...current, stale: true, full: true });
      return;
    }
    if (original) recordBeforeAI(original);
    close();
    useAppStore
      .getState()
      .showNotification(t("notifications_aiEnhanced"), "success");
  };
  const button =
    "rounded-lg px-3 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40";
  return (
    <Dialog
      isOpen
      onClose={close}
      title={t("ai_reviewTitle")}
      className="max-w-3xl"
      contentScroll={false}
      contentClassName="flex flex-col"
    >
      <div className="flex min-h-0 flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {current && edits?.length ? (
            <div className="flex rounded-lg bg-black/5 p-1 dark:bg-white/10">
              {[false, true].map((full) => (
                <button
                  key={String(full)}
                  aria-pressed={current.full === full}
                  className="rounded-md px-3 py-1 aria-pressed:bg-white aria-pressed:shadow-sm dark:aria-pressed:bg-gray-700"
                  onClick={() => setReview({ ...current, full })}
                >
                  {t(full ? "ai_reviewFull" : "ai_reviewDiff")}
                </button>
              ))}
            </div>
          ) : (
            <span>
              {!current || edits === undefined
                ? t("ai_reviewLoading")
                : edits
                  ? t("ai_reviewUnchanged")
                  : t("ai_reviewFallback")}
            </span>
          )}
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {t("ai_reviewLengthChange", {
              before: before.length,
              after: after.length,
            })}
          </span>
        </div>
        {current?.stale && (
          <p
            role="alert"
            className="text-sm text-amber-700 dark:text-amber-300"
          >
            {t("notifications_aiApplyStale")}
          </p>
        )}
        <div className="min-h-0 max-h-[52vh] overflow-auto">
          {current && !current.full && edits?.length ? (
            <TextDiffView
              before={before}
              edits={edits}
              excluded={current.excluded}
              onToggle={(index) => {
                const excluded = new Set(current.excluded);
                if (excluded.has(index)) excluded.delete(index);
                else excluded.add(index);
                setReview({ ...current, excluded });
              }}
            />
          ) : (
            <pre className="select-text whitespace-pre-wrap break-words rounded-xl border border-black/10 bg-black/[0.03] p-4 font-mono text-sm dark:border-white/10 dark:bg-black/20">
              {after}
            </pre>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {edits && edits.length > 0 && (
            <span className="mr-auto text-xs" aria-live="polite">
              {t("ai_reviewCount", {
                count: selected?.length ?? 0,
                total: edits.length,
              })}
            </span>
          )}
          <button onClick={close} className={button}>
            {t("ai_reviewDiscard")}
          </button>
          {current &&
            edits !== undefined &&
            !current.stale &&
            before !== after && (
              <>
                {current.excluded.size > 0 && (
                  <button className={button} onClick={() => apply(true)}>
                    {t("ai_reviewAll")}
                  </button>
                )}
                <button
                  disabled={selected?.length === 0}
                  onClick={() => apply(!current.excluded.size)}
                  className="rounded-lg bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-black"
                >
                  {t(
                    current.excluded.size
                      ? "ai_reviewSelected"
                      : "ai_reviewAll",
                  )}
                </button>
              </>
            )}
        </div>
      </div>
    </Dialog>
  );
}
