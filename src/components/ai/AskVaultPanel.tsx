import type { AppSettings } from "../../types";
import { ensureAIConfiguration } from "../../services/aiService";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useAppStore } from "../../store/appStore";
import { useI18n } from "../../hooks/useI18n";
import {
  answerAskVaultFromHits,
  appendAskVaultHistory,
  citationEditorRange,
  hitsToPreviewItems,
  loadAskVaultHistory,
  previewItemToCitation,
  retrieveAskVaultHits,
  resolveAskVaultSubmitKind,
  type AskVaultHistoryItem,
  type AskVaultPreviewSnippet,
} from "../../services/vault/askVaultService";
import { isFollowUpQuestion } from "../../services/vault/retrieveService";
import { hydrateSensitiveSettingsIntoStore } from "../../services/secureSettingsService";
import { localizeKnownError } from "../../utils/i18n";
import {
  formatAiServiceError,
  isAiServiceError,
} from "../../services/ai/errors";
import { isImeComposingEvent } from "../../utils/imeKeyboard";
import { renderMarkdown } from "../../utils/markdown";
import {
  normalizeAskVaultCitationMarkers,
  renderAskVaultAnswerHtml,
} from "../../utils/askVaultAnswerCitations";
import {
  flushActiveEditorPendingChanges,
  getActiveEditorSelection,
  requestEditorRangeFocus,
} from "../../utils/editorSelectionBridge";
import { captureDocumentSession } from "../../services/documents/sessionSnapshot";
import { requestPreviewHeadingScroll } from "../../utils/previewNavigationBridge";
import { requestVaultLinkIndexRebuild } from "../../services/vault/linkIndexEvents";
import type { AskVaultCitation } from "../../types/vaultIndex";
import type { RetrieveHit } from "../../types/vaultIndex";
import { ViewMode, type FileNode } from "../../types";
import { AppSelect } from "../ui/AppSelect";
import { LAYOUT, clamp, getStoredPanelWidth } from "../../config/layout";

interface AskVaultPanelProps {
  open: boolean;
  onClose: () => void;
  onOpenFile: (file: FileNode) => Promise<void> | void;
  readFile: (file: FileNode) => Promise<string>;
}

type AskScope = "vault" | "folder" | "files";
type PrimaryTab = "ask" | "history";
type SecondaryTab = "answer" | "sources";

function isAiConfigured(settings: AppSettings): boolean {
  try {
    ensureAIConfiguration(settings);
    return true;
  } catch {
    return false;
  }
}

function formatHistoryTime(at: number, language: string): string {
  try {
    return new Date(at).toLocaleString(language === "en" ? "en-US" : "zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export const AskVaultPanel: React.FC<AskVaultPanelProps> = ({
  open,
  onClose,
  onOpenFile,
  readFile,
}) => {
  const { t, language } = useI18n();
  const settings = useAppStore((s) => s.settings);
  const rootFolderPath = useAppStore((s) => s.rootFolderPath);
  const currentFilePath = useAppStore((s) => s.currentFilePath);
  const setPendingAiResult = useAppStore((s) => s.setPendingAiResult);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const showNotification = useAppStore((s) => s.showNotification);
  const linkIndexProgress = useAppStore((s) => s.linkIndexProgress);
  const chunkIndex = useAppStore((s) => s.chunkIndex);
  const semanticReady = useAppStore((s) => s.semanticReady);

  const panelRef = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState(() =>
    getStoredPanelWidth(
      LAYOUT.STORAGE_KEYS.ASK_VAULT_WIDTH,
      LAYOUT.ASK_VAULT.DEFAULT_WIDTH,
      LAYOUT.ASK_VAULT.MIN_WIDTH,
      LAYOUT.ASK_VAULT.MAX_WIDTH,
    ),
  );

  const [primaryTab, setPrimaryTab] = useState<PrimaryTab>("ask");
  const [secondaryTab, setSecondaryTab] = useState<SecondaryTab>("answer");
  const [readinessExpanded, setReadinessExpanded] = useState(false);

  const [question, setQuestion] = useState("");
  const [scope, setScope] = useState<AskScope>("vault");
  const [retrieving, setRetrieving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [pendingHits, setPendingHits] = useState<RetrieveHit[]>([]);
  const [previewItems, setPreviewItems] = useState<AskVaultPreviewSnippet[]>(
    [],
  );
  const [lastPreviewedQuestion, setLastPreviewedQuestion] = useState<
    string | null
  >(null);
  const [lastAnsweredQuestion, setLastAnsweredQuestion] = useState<
    string | null
  >(null);
  const [previewRequestKey, setPreviewRequestKey] = useState<string | null>(
    null,
  );
  const [answerMarkdown, setAnswerMarkdown] = useState("");
  const [citations, setCitations] = useState<AskVaultCitation[]>([]);
  const [history, setHistory] = useState<AskVaultHistoryItem[]>([]);

  const chunkCount = useMemo(
    () =>
      chunkIndex
        ? Object.values(chunkIndex.byPath).reduce(
            (sum, chunks) => sum + chunks.length,
            0,
          )
        : 0,
    [chunkIndex],
  );

  const indexBuilding =
    linkIndexProgress.phase === "building" ||
    linkIndexProgress.phase === "updating";
  const keywordOnly = (settings.embeddingProvider ?? "builtin") === "none";
  const semanticRequired =
    !keywordOnly && settings.searchModeDefault === "semantic";
  const aiReady = isAiConfigured(settings);
  const blocked =
    !rootFolderPath ||
    indexBuilding ||
    chunkCount === 0 ||
    (semanticRequired && !semanticReady);
  const canRetrieve = !blocked && !retrieving && !generating;
  const canAsk = canRetrieve && aiReady;

  const followUpQuestion = useMemo(() => {
    const trimmed = question.trim();
    if (
      !lastAnsweredQuestion ||
      !trimmed ||
      trimmed === lastAnsweredQuestion ||
      !isFollowUpQuestion(trimmed)
    ) {
      return null;
    }
    return lastAnsweredQuestion;
  }, [question, lastAnsweredQuestion]);

  const requestKey = JSON.stringify([
    open,
    rootFolderPath,
    scope,
    scope === "vault" ? null : currentFilePath,
    question.trim(),
  ]);
  const requestKeyRef = useRef(requestKey);
  requestKeyRef.current = requestKey;
  const requestGenerationRef = useRef(0);

  // 范围或问题改变后，旧请求和旧片段都不能用于下一次回答。
  useEffect(() => {
    requestGenerationRef.current += 1;
    setPendingHits([]);
    setPreviewItems([]);
    setLastPreviewedQuestion(null);
    setPreviewRequestKey(null);
    setRetrieving(false);
    setGenerating(false);
  }, [requestKey]);

  useEffect(() => {
    setAnswerMarkdown("");
    setCitations([]);
    setLastAnsweredQuestion(null);
    setHistory([]);
  }, [rootFolderPath]);

  useEffect(
    () => () => {
      requestGenerationRef.current += 1;
    },
    [],
  );

  const isCurrentRequest = useCallback(
    (generation: number, key: string) =>
      requestGenerationRef.current === generation &&
      requestKeyRef.current === key,
    [],
  );

  const canReuseHits =
    previewRequestKey === requestKey &&
    resolveAskVaultSubmitKind({
      question,
      lastPreviewedQuestion,
      pendingHitCount: pendingHits.length,
    }) === "reuseHits";
  const scopeNeedsFile = scope === "folder" || scope === "files";
  const scopeBlocked = scopeNeedsFile && !currentFilePath;
  const showReadinessDetail =
    blocked || readinessExpanded || keywordOnly || !aiReady;

  const answerHtml = useMemo(() => {
    if (!answerMarkdown.trim()) return "";
    return renderAskVaultAnswerHtml(answerMarkdown, (markdown) =>
      renderMarkdown(markdown, {
        themeMode: settings.themeMode,
        markdownStylePreset: settings.markdownStylePreset,
      }),
    );
  }, [answerMarkdown, settings.themeMode, settings.markdownStylePreset]);

  useEffect(() => {
    if (!open) return;
    void hydrateSensitiveSettingsIntoStore();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      LAYOUT.STORAGE_KEYS.ASK_VAULT_WIDTH,
      String(width),
    );
  }, [width]);

  const handleResizeStart = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (window.innerWidth < 768) return;
      event.preventDefault();

      const handlePointerMove = (moveEvent: MouseEvent) => {
        const panelRect = panelRef.current?.getBoundingClientRect();
        const nextWidth =
          (panelRect?.right ?? window.innerWidth) - moveEvent.clientX;
        setWidth(
          clamp(
            nextWidth,
            LAYOUT.ASK_VAULT.MIN_WIDTH,
            LAYOUT.ASK_VAULT.MAX_WIDTH,
          ),
        );
      };

      const handlePointerUp = () => {
        document.removeEventListener("mousemove", handlePointerMove);
        document.removeEventListener("mouseup", handlePointerUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", handlePointerMove);
      document.addEventListener("mouseup", handlePointerUp);
    },
    [],
  );

  const resolveHydratedSettings = useCallback(async () => {
    const hydrated = await hydrateSensitiveSettingsIntoStore();
    return { ...settings, ...hydrated };
  }, [settings]);

  const buildRequest = useCallback(
    (activeSettings: typeof settings) => {
      const folderPath =
        scope === "folder" && currentFilePath
          ? currentFilePath.replace(/[/\\][^/\\]+$/, "")
          : null;
      return {
        question: question.trim(),
        settings: activeSettings,
        scope:
          scope === "files"
            ? ("files" as const)
            : scope === "folder"
              ? ("folder" as const)
              : ("vault" as const),
        folderPath,
        filePaths:
          scope === "files" && currentFilePath ? [currentFilePath] : undefined,
        previousQuestion: followUpQuestion ?? undefined,
      };
    },
    [question, scope, currentFilePath, followUpQuestion],
  );

  const ensureAskConfig = useCallback(
    async (activeSettings: typeof settings) => {
      try {
        const { ensureAIConfiguration } =
          await import("../../services/aiService");
        ensureAIConfiguration(activeSettings);
        return true;
      } catch (error) {
        showNotification(
          isAiServiceError(error)
            ? formatAiServiceError(language, error)
            : error instanceof Error
              ? localizeKnownError(language, error.message)
              : t("notifications_aiConfigFirst"),
          "error",
        );
        setSettingsOpen(true, "ai");
        return false;
      }
    },
    [language, showNotification, setSettingsOpen, t],
  );

  const loadPreviewHits = useCallback(
    async (
      trimmed: string,
      generation: number,
    ): Promise<RetrieveHit[] | null> => {
      const activeSettings = await resolveHydratedSettings();
      if (!isCurrentRequest(generation, requestKey)) return null;
      const hits = await retrieveAskVaultHits(buildRequest(activeSettings));
      if (!isCurrentRequest(generation, requestKey)) return null;
      setPendingHits(hits);
      setPreviewItems(hitsToPreviewItems(hits));
      setLastPreviewedQuestion(trimmed);
      setPreviewRequestKey(requestKey);
      return hits;
    },
    [resolveHydratedSettings, buildRequest, isCurrentRequest, requestKey],
  );

  /** Optional: preview snippets without calling the chat model. */
  const handleRetrieve = useCallback(async () => {
    const trimmed = question.trim();
    if (!trimmed || !rootFolderPath || !canRetrieve || scopeBlocked) return;

    const generation = ++requestGenerationRef.current;
    setRetrieving(true);
    setAnswerMarkdown("");
    setCitations([]);
    setPrimaryTab("ask");
    try {
      const hits = await loadPreviewHits(trimmed, generation);
      if (hits === null) return;
      setSecondaryTab("sources");
      if (hits.length === 0) {
        showNotification(t("askVault_noHits"), "info");
      }
    } catch (error) {
      if (!isCurrentRequest(generation, requestKey)) return;
      showNotification(
        isAiServiceError(error)
          ? formatAiServiceError(language, error)
          : error instanceof Error
            ? localizeKnownError(language, error.message)
            : t("askVault_retrieveFailed"),
        "error",
      );
    } finally {
      if (isCurrentRequest(generation, requestKey)) setRetrieving(false);
    }
  }, [
    question,
    rootFolderPath,
    canRetrieve,
    scopeBlocked,
    loadPreviewHits,
    language,
    showNotification,
    t,
    isCurrentRequest,
    requestKey,
  ]);

  /** Send retrieved snippets to the model and show the answer tab. */
  const handleGenerateFromHits = useCallback(
    async (hits: RetrieveHit[], trimmed: string, generation: number) => {
      if (!rootFolderPath || !isCurrentRequest(generation, requestKey)) return;
      setGenerating(true);
      setPrimaryTab("ask");
      try {
        const activeSettings = await resolveHydratedSettings();
        if (!isCurrentRequest(generation, requestKey)) return;
        if (!(await ensureAskConfig(activeSettings))) return;
        if (!isCurrentRequest(generation, requestKey)) return;
        const result = await answerAskVaultFromHits(
          trimmed,
          hits,
          activeSettings,
          followUpQuestion ?? undefined,
        );
        if (!isCurrentRequest(generation, requestKey)) return;
        setAnswerMarkdown(
          normalizeAskVaultCitationMarkers(result.answerMarkdown),
        );
        setCitations(result.citations);
        setLastAnsweredQuestion(trimmed);
        setSecondaryTab("answer");

        const historyItem: AskVaultHistoryItem = {
          id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) =>
            value.toString(16).padStart(8, "0"),
          ).join(""),
          question: trimmed,
          answer: result,
          at: Date.now(),
        };
        await appendAskVaultHistory(rootFolderPath, historyItem);
        if (!isCurrentRequest(generation, requestKey)) return;
        setHistory((prev) => [historyItem, ...prev].slice(0, 50));
      } catch (error) {
        if (!isCurrentRequest(generation, requestKey)) return;
        showNotification(
          isAiServiceError(error)
            ? formatAiServiceError(language, error)
            : error instanceof Error
              ? localizeKnownError(language, error.message)
              : t("askVault_failed"),
          "error",
        );
        setSettingsOpen(true, "ai");
      } finally {
        if (isCurrentRequest(generation, requestKey)) setGenerating(false);
      }
    },
    [
      rootFolderPath,
      resolveHydratedSettings,
      ensureAskConfig,
      followUpQuestion,
      language,
      showNotification,
      setSettingsOpen,
      t,
      isCurrentRequest,
      requestKey,
    ],
  );

  const handleAsk = useCallback(async () => {
    const trimmed = question.trim();
    if (!trimmed || !rootFolderPath || !canAsk || scopeBlocked) return;

    const generation = ++requestGenerationRef.current;
    if (canReuseHits) {
      await handleGenerateFromHits(pendingHits, trimmed, generation);
      return;
    }

    setRetrieving(true);
    setAnswerMarkdown("");
    setCitations([]);
    setPrimaryTab("ask");
    setSecondaryTab("answer");
    let hits: RetrieveHit[] | null = null;
    try {
      hits = await loadPreviewHits(trimmed, generation);
      if (hits === null) return;
      if (hits.length === 0) {
        setSecondaryTab("sources");
        showNotification(t("askVault_noHits"), "info");
        return;
      }
    } catch (error) {
      if (!isCurrentRequest(generation, requestKey)) return;
      showNotification(
        isAiServiceError(error)
          ? formatAiServiceError(language, error)
          : error instanceof Error
            ? localizeKnownError(language, error.message)
            : t("askVault_failed"),
        "error",
      );
      return;
    } finally {
      if (isCurrentRequest(generation, requestKey)) setRetrieving(false);
    }

    if (!hits || hits.length === 0) return;
    await handleGenerateFromHits(hits, trimmed, generation);
  }, [
    question,
    rootFolderPath,
    canAsk,
    scopeBlocked,
    canReuseHits,
    pendingHits,
    handleGenerateFromHits,
    loadPreviewHits,
    language,
    showNotification,
    t,
    isCurrentRequest,
    requestKey,
  ]);

  const handleOpenCitation = useCallback(
    async (citation: AskVaultCitation) => {
      const originRoot = useAppStore.getState().rootFolderPath;
      const file: FileNode = {
        id: citation.path,
        name: citation.path.split(/[/\\]/).pop() || citation.path,
        type: "file",
        path: citation.path,
      };
      await onOpenFile(file);
      try {
        const openedState = useAppStore.getState();
        if (
          openedState.activeTabId !== file.id ||
          openedState.rootFolderPath !== originRoot
        )
          return;
        // 打开文档后读取新缓冲，避免旧闭包中的空内容算出错误选区。
        const openedContent =
          openedState.fileContents[citation.path] ?? (await readFile(file));
        const state = useAppStore.getState();
        if (
          state.activeTabId !== file.id ||
          state.rootFolderPath !== originRoot
        )
          return;
        const content = state.fileContents[citation.path] ?? openedContent;
        if (state.viewMode === ViewMode.PREVIEW) {
          if (citation.headingAnchor) {
            requestPreviewHeadingScroll(citation.path, citation.headingAnchor);
          }
          return;
        }
        const range = citationEditorRange(
          content,
          citation.startLine,
          citation.endLine,
        );
        requestEditorRangeFocus(citation.path, range.start, range.end, {
          alignTopRatio: 0.25,
        });
      } catch {
        // Opening the file is still useful even if focus fails.
      }
    },
    [onOpenFile, readFile],
  );

  const handleInsertAnswer = useCallback(() => {
    if (!currentFilePath || !answerMarkdown.trim()) {
      showNotification(t("askVault_insertNeedsNote"), "info");
      return;
    }
    flushActiveEditorPendingChanges();
    const state = useAppStore.getState();
    const source = captureDocumentSession(state);
    const previous = state.fileContents[currentFilePath];
    if (
      !source ||
      source.documentId !== currentFilePath ||
      previous === undefined
    ) {
      showNotification(t("askVault_insertNeedsNote"), "info");
      return;
    }
    const selection = getActiveEditorSelection();
    const range = selection?.tabId === currentFilePath ? selection : null;
    const from = range?.from ?? previous.trimEnd().length;
    const to = range?.to ?? previous.length;
    const insert =
      range && from !== to
        ? answerMarkdown.trim()
        : `\n\n${answerMarkdown.trim()}\n`;
    setPendingAiResult({
      fileId: currentFilePath,
      source,
      previousContent: previous,
      newContent: previous.slice(0, from) + insert + previous.slice(to),
      insertion: { from, to, insert },
    });
  }, [
    answerMarkdown,
    currentFilePath,
    setPendingAiResult,
    showNotification,
    t,
  ]);

  const restoreHistoryItem = useCallback((item: AskVaultHistoryItem) => {
    setQuestion(item.question);
    setAnswerMarkdown(
      normalizeAskVaultCitationMarkers(item.answer.answerMarkdown),
    );
    setCitations(item.answer.citations);
    setPreviewItems(
      item.answer.citations.map((citation) => ({
        index: citation.index,
        path: citation.path,
        relPath: citation.relPath,
        titlePath: citation.titlePath,
        headingAnchor: citation.headingAnchor,
        startLine: citation.startLine,
        endLine: citation.endLine,
        snippet: citation.snippet,
      })),
    );
    setLastPreviewedQuestion(item.question);
    setLastAnsweredQuestion(item.question);
    setPendingHits([]);
    setPrimaryTab("ask");
    setSecondaryTab("answer");
  }, []);

  useEffect(() => {
    if (!open || !rootFolderPath) return;
    let cancelled = false;
    void loadAskVaultHistory(rootFolderPath).then((items) => {
      if (cancelled) return;
      setHistory(items);
      const latest = items[0];
      if (latest) restoreHistoryItem(latest);
    });
    return () => {
      cancelled = true;
    };
  }, [open, rootFolderPath, restoreHistoryItem]);

  const handleAnswerClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = (event.target as HTMLElement | null)?.closest(
        "[data-ask-cite]",
      ) as HTMLElement | null;
      if (!target) return;
      event.preventDefault();
      const index = Number(target.dataset.askCite);
      if (!Number.isFinite(index)) return;
      const citation = citations.find((item) => item.index === index);
      if (citation) {
        void handleOpenCitation(citation);
      }
    },
    [citations, handleOpenCitation],
  );

  if (!open) return null;

  const readinessBody = !rootFolderPath ? (
    <p>{t("askVault_needVault")}</p>
  ) : indexBuilding ? (
    <p>
      {t("askVault_indexBuilding", {
        done: linkIndexProgress.done,
        total: Math.max(linkIndexProgress.total, 1),
      })}
    </p>
  ) : chunkCount === 0 ? (
    <p>
      {t("askVault_indexEmpty")}{" "}
      <button
        type="button"
        onClick={() => {
          void requestVaultLinkIndexRebuild().catch(() => {
            setSettingsOpen(true, "index");
          });
        }}
      >
        {t("askVault_rebuildIndex")}
      </button>
    </p>
  ) : semanticRequired && !semanticReady ? (
    <p>
      {t("askVault_needSemantic")}{" "}
      <button type="button" onClick={() => setSettingsOpen(true, "index")}>
        {t("askVault_openIndexSettings")}
      </button>
    </p>
  ) : keywordOnly ? (
    <p>
      {t("askVault_keywordOnly")}{" "}
      <button type="button" onClick={() => setSettingsOpen(true, "index")}>
        {t("askVault_openIndexSettings")}
      </button>
    </p>
  ) : semanticReady ? (
    <p className="ask-vault-ready">{t("askVault_ready")}</p>
  ) : (
    <p>{t("askVault_readyKeyword")}</p>
  );

  const readinessSummary = blocked
    ? t("askVault_statusBlocked")
    : keywordOnly
      ? t("askVault_statusKeyword")
      : semanticReady
        ? t("askVault_statusReady")
        : t("askVault_statusKeyword");

  return (
    <aside
      ref={panelRef}
      className="ask-vault-module ui-scaled"
      style={{ width: `${width}px` }}
      aria-label={t("askVault_title")}
    >
      <div
        className="ask-vault-resize-handle"
        onMouseDown={handleResizeStart}
        role="separator"
        aria-orientation="vertical"
        aria-label={t("askVault_resize")}
      />

      <div className="ask-vault-module-header right-rail-header">
        <p className="ask-vault-brand">{t("askVault_title")}</p>
        <div className="right-rail-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={primaryTab === "ask"}
            className={`right-rail-tab ${primaryTab === "ask" ? "active" : ""}`}
            onClick={() => setPrimaryTab("ask")}
          >
            {t("askVault_tabAsk")}
            {answerMarkdown || pendingHits.length > 0 ? (
              <span className="right-rail-tab-dot" aria-hidden />
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={primaryTab === "history"}
            className={`right-rail-tab ${primaryTab === "history" ? "active" : ""}`}
            onClick={() => setPrimaryTab("history")}
          >
            {t("askVault_history")}
            {history.length > 0 ? (
              <span className="ask-vault-tab-count" aria-hidden>
                {Math.min(history.length, 99)}
              </span>
            ) : null}
          </button>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="ask-vault-close"
          aria-label={t("common_done")}
        >
          ×
        </button>
      </div>

      {primaryTab === "ask" ? (
        <div className="ask-vault-ask-layout">
          <div className="ask-vault-readiness">
            <button
              type="button"
              className="ask-vault-readiness-toggle"
              aria-expanded={showReadinessDetail}
              onClick={() => setReadinessExpanded((v) => !v)}
            >
              <span
                className={`ask-vault-readiness-dot ${blocked ? "is-blocked" : keywordOnly ? "is-warn" : "is-ok"}`}
              />
              <span className="ask-vault-readiness-summary">
                {readinessSummary}
              </span>
              <span className="ask-vault-readiness-chevron" aria-hidden>
                {showReadinessDetail ? "▾" : "▸"}
              </span>
            </button>
            {showReadinessDetail ? (
              <div className="ask-vault-readiness-detail">
                {readinessBody}
                <p>
                  {aiReady
                    ? t("askVault_generationReady")
                    : t("askVault_retrieveWithoutAi")}{" "}
                  {!aiReady ? (
                    <button
                      type="button"
                      onClick={() => setSettingsOpen(true, "ai")}
                    >
                      {t("askVault_openAiSettings")}
                    </button>
                  ) : null}
                </p>
              </div>
            ) : null}
          </div>

          <div className="ask-vault-ask-main">
            <div className="ask-vault-secondary-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={secondaryTab === "answer"}
                className={`ask-vault-secondary-tab ${secondaryTab === "answer" ? "active" : ""}`}
                onClick={() => setSecondaryTab("answer")}
              >
                {t("askVault_answer")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={secondaryTab === "sources"}
                className={`ask-vault-secondary-tab ${secondaryTab === "sources" ? "active" : ""}`}
                onClick={() => setSecondaryTab("sources")}
              >
                {t("askVault_sourcesTab")}
                {previewItems.length > 0 ? (
                  <span className="ask-vault-tab-count" aria-hidden>
                    {previewItems.length}
                  </span>
                ) : null}
              </button>
            </div>

            <div className="ask-vault-ask-scroll">
              {secondaryTab === "answer" ? (
                answerMarkdown ? (
                  <div className="ask-vault-answer">
                    <div
                      className="ask-vault-answer-body markdown-body"
                      dangerouslySetInnerHTML={{ __html: answerHtml }}
                      onClick={handleAnswerClick}
                    />
                    <div className="ask-vault-actions">
                      <button
                        type="button"
                        onClick={handleInsertAnswer}
                        disabled={!currentFilePath}
                        title={
                          !currentFilePath
                            ? t("askVault_insertNeedsNote")
                            : undefined
                        }
                      >
                        {t("askVault_insert")}
                      </button>
                    </div>
                    {citations.length > 0 ? (
                      <div className="ask-vault-citations">
                        <h4 className="links-section-title">
                          {t("askVault_citations")}
                        </h4>
                        {citations.map((citation) => (
                          <button
                            key={`${citation.index}-${citation.path}`}
                            type="button"
                            className="ask-vault-citation"
                            onClick={() => void handleOpenCitation(citation)}
                          >
                            <strong>[{citation.index}]</strong>{" "}
                            {citation.relPath}
                            <span>{citation.snippet}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : retrieving || generating ? (
                  <p className="ask-vault-empty">
                    {retrieving
                      ? t("askVault_retrieving")
                      : t("askVault_asking")}
                  </p>
                ) : (
                  <p className="ask-vault-empty">{t("askVault_answerEmpty")}</p>
                )
              ) : previewItems.length > 0 ? (
                <div className="ask-vault-sources-preview">
                  <p className="ask-vault-confirm-banner">
                    {t("askVault_confirmSendHint", {
                      count: previewItems.length,
                    })}
                  </p>
                  {previewItems.map((item) => (
                    <button
                      key={`${item.index}-${item.path}-${item.startLine}`}
                      type="button"
                      className="ask-vault-source-item"
                      onClick={() =>
                        void handleOpenCitation(previewItemToCitation(item))
                      }
                    >
                      <strong>[{item.index}]</strong> {item.relPath}
                      {"\n"}
                      {item.snippet}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="ask-vault-empty">{t("askVault_sourcesEmpty")}</p>
              )}
            </div>
          </div>

          <div className="ask-vault-composer">
            <AppSelect
              value={scope}
              aria-label={t("askVault_scope")}
              options={[
                { value: "vault", label: t("askVault_scopeVault") },
                {
                  value: "folder",
                  label: t("askVault_scopeFolder"),
                  disabled: !currentFilePath,
                },
                {
                  value: "files",
                  label: t("askVault_scopeCurrent"),
                  disabled: !currentFilePath,
                },
              ]}
              onChange={(next) => setScope(next as AskScope)}
            />
            {scopeBlocked ? (
              <p className="ask-vault-scope-hint">
                {t("askVault_scopeNeedsNote")}
              </p>
            ) : null}
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t("askVault_placeholder")}
              rows={3}
              onKeyDown={(event) => {
                if (isImeComposingEvent(event)) return;
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  void handleAsk();
                }
              }}
            />
            {followUpQuestion ? (
              <p className="ask-vault-scope-hint">
                {t("askVault_followUpHint")}
              </p>
            ) : null}
            <div className="ask-vault-actions">
              <button
                type="button"
                className="ask-vault-primary"
                disabled={!canAsk || !question.trim() || scopeBlocked}
                onClick={() => void handleAsk()}
              >
                {retrieving
                  ? t("askVault_retrieving")
                  : generating
                    ? t("askVault_asking")
                    : t("askVault_ask")}
              </button>
              <button
                type="button"
                disabled={!canRetrieve || !question.trim() || scopeBlocked}
                onClick={() => void handleRetrieve()}
                title={t("askVault_retrieveHint")}
              >
                {retrieving && !generating
                  ? t("askVault_retrieving")
                  : t("askVault_retrieve")}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="ask-vault-history-pane">
          {history.length === 0 ? (
            <p className="ask-vault-empty">{t("askVault_historyEmpty")}</p>
          ) : (
            <ul className="ask-vault-history-list">
              {history.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="ask-vault-history-item"
                    onClick={() => restoreHistoryItem(item)}
                  >
                    <span className="ask-vault-history-question">
                      {item.question}
                    </span>
                    <span className="ask-vault-history-meta">
                      {formatHistoryTime(item.at, language)}
                      {item.answer.citations.length > 0
                        ? ` · ${t("askVault_historyCitations", {
                            count: item.answer.citations.length,
                          })}`
                        : ""}
                    </span>
                    <span className="ask-vault-history-snippet">
                      {item.answer.answerMarkdown
                        .replace(/\s+/g, " ")
                        .slice(0, 120)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
};
