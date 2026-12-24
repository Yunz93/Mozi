import { GuideButton } from "../FeatureGuide";
import { useEffect, useState } from "react";
import type { TranslationKey } from "../../utils/i18n";
import { useI18n } from "../../hooks/useI18n";
import { useTextDiff } from "../../hooks/useTextDiff";
import {
  listHistory,
  readHistory,
  restoreHistory,
  type Version,
  type HistoryTarget,
} from "../../services/documents/localHistory";
import { useAppStore } from "../../store/appStore";
import { Dialog } from "../ui/Dialog";
import { TextDiffView } from "../ui/TextDiffView";

export function LocalHistoryDialog({
  origin,
  onClose,
}: {
  origin: HistoryTarget;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const enabled = useAppStore((s) => s.settings.localHistoryEnabled);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const [versions, setVersions] = useState<Version[]>();
  const [id, setId] = useState("");
  const [loaded, setLoaded] = useState<{ id: string; content: string }>();
  const [full, setFull] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [includePrevious, setIncludePrevious] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const content = loaded?.id === id ? loaded.content : undefined;
  const edits = useTextDiff(origin.content, content);
  useEffect(() => {
    let active = true;
    listHistory(origin, includePrevious)
      .then((items) => {
        if (!active) return;
        setVersions(items);
        setId(items[0]?.id ?? "");
      })
      .catch((e) => {
        if (active)
          setError(
            String(e) === "different_document"
              ? "history_mismatch"
              : "history_loadError",
          );
      });
    return () => {
      active = false;
    };
  }, [origin, includePrevious]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    readHistory(origin, id)
      .then((text) => {
        if (active) setLoaded({ id, content: text });
      })
      .catch(() => {
        if (active) setError("history_loadError");
      });
    return () => {
      active = false;
    };
  }, [id, origin]);
  const restore = async () => {
    if (busy || content === undefined) return;
    setBusy(true);
    try {
      await restoreHistory(origin, id, content);
      onClose();
      useAppStore.getState().showNotification(t("history_restored"), "success");
    } catch (e) {
      setError(
        String(e) === "too_large"
          ? "history_tooLarge"
          : e instanceof Error && e.message === "conflict"
            ? "history_conflict"
            : "history_restoreError",
      );
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };
  const plain =
    "rounded-lg px-3 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-40";
  const bodyStyle =
    "select-text whitespace-pre-wrap break-words rounded-lg bg-black/5 p-3 font-mono text-xs dark:bg-white/5";
  return (
    <Dialog
      headerAction={<GuideButton compact topic="privacy" />}
      isOpen
      onClose={onClose}
      closable={!busy}
      title={t("history_title")}
      className="max-w-4xl"
      contentClassName="flex flex-col"
      contentScroll={false}
    >
      <p className="mb-3 truncate text-sm text-gray-500" title={origin.path}>
        {origin.path}
      </p>
      {!enabled && versions && !error && (
        <div className="mb-3 space-y-2 rounded-xl border border-current/15 p-4 text-sm">
          <p>{t("history_disabled")}</p>
          <p>{t("guide_historyNotice")}</p>

          <button
            type="button"
            className={plain}
            onClick={() => updateSettings({ localHistoryEnabled: true })}
          >
            {t("history_setting")}
          </button>
        </div>
      )}
      {error && (
        <p
          className="mb-3 text-sm text-amber-700 dark:text-amber-300"
          role="alert"
        >
          {t(error)}
        </p>
      )}
      {error === "history_mismatch" && (
        <button
          className={plain}
          onClick={() => {
            setError(undefined);
            setIncludePrevious(true);
          }}
        >
          {t("history_previous")}
        </button>
      )}
      {versions?.length ? (
        <>
          <div className="grid min-h-0 h-[49vh] grid-cols-[minmax(10rem,27%)_1fr] gap-4">
            <div className="overflow-auto space-y-1 pr-2">
              {versions.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  disabled={busy}
                  aria-pressed={v.id === id}
                  onClick={() => {
                    setId(v.id);
                    setConfirm(false);
                    setError(undefined);
                    setFull(false);
                  }}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-black/5 aria-pressed:bg-black/10 dark:hover:bg-white/5 dark:aria-pressed:bg-white/10"
                >
                  <time className="block font-medium">
                    {new Date(v.time).toLocaleString(language, {
                      dateStyle: "short",
                      timeStyle: "medium",
                    })}
                  </time>
                  <span className="text-xs opacity-70">
                    {t(`history_reason_${v.reason}`)} ·{" "}
                    {v.size < 1024
                      ? `${v.size} B`
                      : `${(v.size / 1024).toFixed(1)} KiB`}
                  </span>
                </button>
              ))}
            </div>
            <div key={id} className="min-w-0 overflow-auto text-sm">
              {content === undefined ? (
                !error && t("history_loading")
              ) : full ? (
                <pre className={bodyStyle}>{content}</pre>
              ) : edits === undefined ? (
                t("history_loading")
              ) : edits === null ? (
                <>
                  <p className="mb-2">{t("history_current")}</p>
                  <pre className={bodyStyle}>{origin.content}</pre>
                  <p className="my-2">{t("history_full")}</p>
                  <pre className={bodyStyle}>{content}</pre>
                </>
              ) : edits.length ? (
                <>
                  <p className="mb-2 text-xs opacity-70">
                    {t("history_legend")}
                  </p>
                  <TextDiffView before={origin.content} edits={edits} />
                </>
              ) : (
                t("history_same")
              )}
            </div>
          </div>
          <div className="mt-3 flex items-center justify-end gap-2">
            {confirm ? (
              <>
                <p className="mr-auto text-sm">{t("history_confirm")}</p>
                <button
                  className={plain}
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  {t("common_cancel")}
                </button>
              </>
            ) : (
              <button className={plain} onClick={() => setFull(!full)}>
                {t(full ? "ai_reviewDiff" : "history_full")}
              </button>
            )}
            <button
              className="shrink-0 rounded-lg bg-black px-4 py-2 text-sm text-white disabled:opacity-40 dark:bg-white dark:text-black"
              disabled={
                busy ||
                !!error ||
                content === undefined ||
                content === origin.content
              }
              onClick={() => (confirm ? void restore() : setConfirm(true))}
            >
              {t(confirm ? "history_confirmRestore" : "history_restore")}
            </button>
          </div>
        </>
      ) : (
        !error &&
        (!versions || enabled) && (
          <p className="py-6 text-sm">
            {t(versions ? "history_empty" : "history_loading")}
          </p>
        )
      )}
    </Dialog>
  );
}
