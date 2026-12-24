import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, Ellipsis, Plus, X } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { useI18n } from "../../hooks/useI18n";
import type { TranslationKey } from "../../utils/i18n";
import type { RetrieveHit } from "../../types/vaultIndex";
import {
  flushActiveEditorPendingChanges,
  getActiveEditorSelection,
  getActiveEditorView,
  undoInActiveEditor,
} from "../../utils/editorSelectionBridge";
import { formatShortcutForDisplay } from "../../utils/shortcuts";
import { isImeComposingEvent } from "../../utils/imeKeyboard";
import { applyDocumentSessionEdit } from "../../services/documents/documentSession";
import { recordBeforeAI } from "../../services/documents/localHistory";
import {
  matchesDocumentSession,
  captureDocumentSession,
  selectDocumentSession,
  type DocumentSessionToken,
} from "../../services/documents/sessionSnapshot";
import { destination, verifyHits } from "./useVaultQuery";
import type { VaultFiles } from "./vaultNavigation";
import {
  actions,
  writingTarget,
  writingBlocker,
  stillCurrent,
  propose,
  proposedFields,
  type Analyze,
  type WritingMode,
  type WritingTone,
  type WritingTarget,
  type Proposal,
} from "./writing";
import { WritingReview } from "./WritingReview";
import type { TextEdit } from "../../services/documents/textDiff";

const actionHints: Record<WritingMode, TranslationKey> = {
  write: "writing_helpWrite",
  polish: "writing_helpEdit",
  continue: "writing_helpContinue",
  shorten: "writing_helpShorten",
  expand: "writing_helpExpand",
  full: "writing_helpFull",
};

export type WritingIntent =
  | { mode: "write"; reference: RetrieveHit }
  | { mode: "full" };
type Review = { target: WritingTarget; result: Proposal };
interface Props {
  visible: boolean;
  analyze: Analyze;
  intent?: WritingIntent;
  received: () => void;
  files: VaultFiles;
  ask: () => void;
  recipient: string;
  ready: boolean;
}
export function WritingPanel({
  visible,
  analyze,
  intent,
  received,
  files,
  ask,
  recipient,
  ready,
}: Props) {
  const { t } = useI18n();
  const [choice, setChoice] = useState<WritingMode>();
  const [tone, setTone] = useState<WritingTone>("original");
  const [drafts, setDrafts] = useState<Partial<Record<WritingMode, string>>>(
    {},
  );
  const [more, setMore] = useState(false);
  const [reference, setReference] = useState<RetrieveHit>();
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState<TranslationKey>();
  const [undo, setUndo] = useState<DocumentSessionToken>();
  const [busy, setBusy] = useState(false);
  const shortcut = useAppStore((s) => s.settings.shortcuts.aiAnalyze);
  const analyzing = useAppStore((s) => s.isAnalyzing);
  const path = useAppStore((s) => s.currentFilePath);
  const viewMode = useAppStore((s) => s.viewMode);
  const root = useAppStore((s) => s.rootFolderPath);
  const blocked = useAppStore(writingBlocker);
  const currentReview = useAppStore(
    (s) =>
      !review ||
      (matchesDocumentSession(s, review.target.token, true) &&
        s.fileContents[review.target.token.documentId] ===
          review.target.content),
  );
  const canUndo = useAppStore(
    (s) => !!undo && matchesDocumentSession(s, undo, true),
  );
  const [range, setRange] = useState<{ from: number; to: number }>();
  const menu = useRef<HTMLDivElement>(null);
  const generation = useRef(0);
  useLayoutEffect(() => {
    generation.current++;
    setBusy(false);
    setError(undefined);
  }, [path, root, viewMode, blocked]);
  useLayoutEffect(() => {
    if (review && (blocked || !currentReview)) {
      setReview(undefined);
      if (!blocked) setError("writing_recheck");
    }
  }, [review, blocked, currentReview]);
  const selected = range && range.from !== range.to;
  const mode = choice ?? (selected ? "polish" : "write");
  const secondaryMode = actions.indexOf(mode) >= 3;
  const draft = drafts[mode] ?? "";
  const source = mode === "write" ? reference : undefined;
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useLayoutEffect(() => {
    if (!visible || review) return;
    const refresh = () => {
      const next = getActiveEditorSelection();
      setRange((prev) =>
        prev?.from === next?.from && prev?.to === next?.to
          ? prev
          : (next ?? undefined),
      );
    };
    refresh();
    document.addEventListener("selectionchange", refresh);
    document.addEventListener("pointerup", refresh);
    document.addEventListener("keyup", refresh);
    return () => {
      document.removeEventListener("selectionchange", refresh);
      document.removeEventListener("pointerup", refresh);
      document.removeEventListener("keyup", refresh);
    };
  }, [visible, path, viewMode, review]);
  // 用独立高亮保留失焦时的写作选区，不修改编辑器的光标或选区。
  useLayoutEffect(() => {
    if (
      !visible ||
      !selected ||
      !["polish", "shorten", "expand"].includes(mode) ||
      typeof Highlight === "undefined" ||
      !globalThis.CSS?.highlights
    )
      return;
    const highlights = CSS.highlights;
    const key = "mozi-writing";
    const refresh = () => {
      highlights.delete(key);
      const view = getActiveEditorView();
      const selection = getActiveEditorSelection();
      if (
        !view ||
        view.hasFocus ||
        !selection ||
        selection.tabId !== useAppStore.getState().activeTabId ||
        view.state.selection.ranges.length !== 1 ||
        selection.from === selection.to ||
        (review &&
          (selection.tabId !== review.target.token.documentId ||
            selection.from !== review.target.from ||
            selection.to !== review.target.to))
      )
        return;
      const from = view.domAtPos(selection.from, 1);
      const to = view.domAtPos(selection.to, -1);
      const mark = document.createRange();
      mark.setStart(from.node, from.offset);
      mark.setEnd(to.node, to.offset);
      highlights.set(key, new Highlight(mark));
    };
    refresh();
    document.addEventListener("focusin", refresh);
    return () => {
      highlights.delete(key);
      document.removeEventListener("focusin", refresh);
    };
  }, [visible, selected, mode, path, range, review, viewMode]);

  useLayoutEffect(() => {
    if (!intent || !visible) return;
    if (review || busy) setError("writing_reviewPending");
    else {
      setChoice(intent.mode);
      setMore(false);
      setError(undefined);
      if (intent.mode === "write") setReference(intent.reference);
    }
    received();
  }, [intent, received, visible, busy, review]);
  useEffect(() => {
    if (!more || !visible) return;
    const close = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) setMore(false);
    };
    document.addEventListener("pointerdown", close, true);
    document.addEventListener("focusin", close);
    return () => {
      document.removeEventListener("pointerdown", close, true);
      document.removeEventListener("focusin", close);
    };
  }, [more, visible]);

  const scope =
    mode === "full"
      ? "writing_body"
      : mode === "write"
        ? source
          ? "writing_refScope"
          : "writing_prompt"
        : mode === "continue"
          ? "writing_preceding"
          : selected
            ? "writing_selection"
            : "writing_paragraph";
  const canRun =
    !blocked &&
    !analyzing &&
    !busy &&
    (mode !== "write" || !!draft.trim() || !!source);
  async function run() {
    if (!canRun || useAppStore.getState().isAnalyzing) return;
    flushActiveEditorPendingChanges();
    const target = writingTarget(mode);
    if (!target.token) {
      setError(target.error);
      return;
    }
    const provider = JSON.stringify(
      destination(useAppStore.getState().settings),
    );
    const id = ++generation.current;
    setErrored(undefined);
    setBusy(true);
    setChoice(mode);
    setMore(false);
    function setErrored(key?: TranslationKey) {
      if (generation.current === id) setError(key);
    }
    try {
      const result = await analyze(async (settings) => {
        if (generation.current !== id) return;
        if (
          source &&
          (!root ||
            !(await verifyHits([source], files, root).catch(() => false)))
        ) {
          setErrored("askVault_sourcesStale");
          return;
        }
        if (generation.current !== id) return;
        const latest = writingTarget(mode);
        if (
          JSON.stringify(destination(settings)) !== provider ||
          JSON.stringify(destination(useAppStore.getState().settings)) !==
            provider ||
          !latest.token ||
          latest.from !== target.from ||
          latest.to !== target.to ||
          !stillCurrent(target)
        ) {
          setErrored("writing_recheck");
          return;
        }
        return propose(
          target,
          settings,
          draft.trim(),
          tone,
          source?.chunk.text,
        );
      });
      if (generation.current !== id || !result) return;
      if (
        (typeof result.optimizedMarkdown !== "string" ||
          !result.optimizedMarkdown.trim()) &&
        (mode !== "full" || !Object.keys(proposedFields(result)).length)
      ) {
        setError("writing_invalid");
        return;
      }
      setReview({ target, result });
    } finally {
      if (generation.current === id) setBusy(false);
    }
  }
  function apply({ edits, content }: { edits: TextEdit[]; content: string }) {
    if (!review) return;
    const target = review.target;
    const view = getActiveEditorView();
    if (
      !view ||
      view.state.readOnly ||
      view.composing ||
      !stillCurrent(target)
    ) {
      setReview(undefined);
      setError("writing_recheck");
      return;
    }
    const before = selectDocumentSession(useAppStore.getState());
    if (
      !before ||
      !applyDocumentSessionEdit({
        fileId: target.token.documentId,
        source: target.token,
        previousContent: target.content,
        content,
        edits,
      })
    ) {
      setReview(undefined);
      setError("writing_recheck");
      return;
    }
    recordBeforeAI(before);
    setUndo(captureDocumentSession(useAppStore.getState()));
    setReview(undefined);
    setError(undefined);
  }
  function revert() {
    flushActiveEditorPendingChanges();
    if (
      !undo ||
      !matchesDocumentSession(useAppStore.getState(), undo, true) ||
      getActiveEditorSelection()?.tabId !== undo.documentId ||
      getActiveEditorView()?.composing ||
      !undoInActiveEditor()
    )
      setError("writing_undoStale");
    else {
      flushActiveEditorPendingChanges();
      setError(undefined);
    }
    setUndo(undefined);
  }
  const action = (id: WritingMode) => (
    <button
      key={id}
      title={
        id === "full"
          ? t("writing_full") + " · " + formatShortcutForDisplay(shortcut)
          : undefined
      }
      disabled={busy}
      aria-pressed={mode === id}
      onClick={() => {
        setChoice(id);
        setMore(false);
        setError(undefined);
      }}
    >
      {t(`writing_${id}`)}
    </button>
  );
  return (
    <section
      className="xz-scroll xw-writing"
      hidden={!visible}
      onKeyDown={(event) => {
        if (event.key === "Escape" && more && !isImeComposingEvent(event)) {
          event.stopPropagation();
          setMore(false);
        }
      }}
    >
      {error && !blocked && (
        <p className="xw-error" role="alert">
          {t(error)}
        </p>
      )}
      {review ? (
        <WritingReview
          review={review}
          apply={apply}
          back={() => {
            setReview(undefined);
            setError(undefined);
          }}
        />
      ) : (
        <>
          {canUndo && !blocked && (
            <div className="xz-row xw-applied">
              <span>{t("writing_applied")}</span>
              <button onClick={revert}>{t("settings_undo")}</button>
            </div>
          )}
          <div className="xw-actions">
            {actions.slice(0, 3).map(action)}
            <div ref={menu} className="xw-more">
              <button
                type="button"
                className="xw-more-trigger"
                aria-pressed={secondaryMode}
                aria-expanded={more}
                aria-label={
                  secondaryMode
                    ? t(`writing_${mode}`) + " · " + t("writing_more")
                    : t("writing_more")
                }
                title={t("writing_more")}
                disabled={busy}
                onClick={() => setMore(!more)}
              >
                {secondaryMode ? (
                  <>
                    <span>{t(`writing_${mode}`)}</span>
                    <ChevronDown size={13} aria-hidden />
                  </>
                ) : (
                  <Ellipsis size={17} />
                )}
              </button>
              {more && (
                <div className="xw-popup">{actions.slice(3).map(action)}</div>
              )}
            </div>
          </div>
          <p className="xw-hint mb-3" role="status">
            {t(blocked ?? actionHints[mode])}
          </p>
          <div className="xz-composer xw-input">
            {!blocked && scope !== "writing_prompt" && (
              <div className="xw-scope">
                {scope === "writing_selection" && range
                  ? t("writing_scope", {
                      scope: t(scope),
                      count: range.to - range.from,
                    })
                  : t(scope)}
              </div>
            )}
            <textarea
              rows={3}
              disabled={busy || !!blocked}
              value={draft}
              aria-label={t("writing_input")}
              placeholder={t(
                mode === "write" ? "writing_subject" : "writing_optional",
              )}
              onChange={(event) => {
                setError(undefined);
                setDrafts({ ...drafts, [mode]: event.target.value });
              }}
              onKeyDown={(e) => {
                if (
                  (e.metaKey || e.ctrlKey) &&
                  e.key === "Enter" &&
                  !isImeComposingEvent(e)
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!e.repeat && ready) void run();
                }
              }}
            />
            {source && (
              <div className="xz-row xw-reference">
                <span title={source.chunk.text}>
                  {source.chunk.relPath} · L{source.chunk.startLine}–
                  {source.chunk.endLine}
                </span>
                <button
                  aria-label={t("writing_remove")}
                  onClick={() => setReference(undefined)}
                  disabled={busy}
                >
                  <X size={14} />
                </button>
              </div>
            )}
            <div className="xz-row">
              {mode === "polish" && (
                <select
                  aria-label={t("writing_tone")}
                  value={tone}
                  disabled={busy}
                  onChange={(e) => setTone(e.target.value as WritingTone)}
                >
                  {(["original", "gentle", "formal"] as const).map((key) => (
                    <option key={key} value={key}>
                      {t(`writing_${key}`)}
                    </option>
                  ))}
                </select>
              )}
              {!blocked && mode === "write" && root && !source && (
                <button className="xz-row" onClick={ask} disabled={busy}>
                  <Plus size={13} />
                  {t("writing_reference")}
                </button>
              )}
              {busy ? (
                <button
                  className="xw-run"
                  onClick={() => {
                    generation.current++;
                    setBusy(false);
                    setError(undefined);
                  }}
                >
                  {t("writing_cancel")}
                </button>
              ) : ready ? (
                <button
                  className="xz-primary xw-run"
                  aria-keyshortcuts="Meta+Enter Control+Enter"
                  title={
                    t(
                      error === "writing_recheck"
                        ? "writing_retry"
                        : "writing_preview",
                    ) +
                    " · " +
                    formatShortcutForDisplay("Ctrl+Enter")
                  }
                  disabled={!canRun}
                  onClick={() => void run()}
                >
                  {t(
                    error === "writing_recheck"
                      ? "writing_retry"
                      : "writing_preview",
                  )}
                </button>
              ) : (
                <button
                  className="xz-primary xw-run"
                  onClick={() =>
                    useAppStore.getState().setSettingsOpen(true, "ai")
                  }
                >
                  {t("askVault_openAiSettings")}
                </button>
              )}
            </div>
          </div>
          {ready && !blocked && (
            <div className="xz-notice xw-privacy">
              {busy
                ? t("writing_running")
                : t("writing_helpPrivacy", { name: recipient })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
