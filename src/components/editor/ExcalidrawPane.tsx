import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Maximize, Minimize } from "lucide-react";
import { useAppStore, selectContent } from "../../store/appStore";
import { useI18n } from "../../hooks/useI18n";
import {
  EXCALIDRAW_SOURCE,
  parseExcalidrawDocument,
  serializeExcalidrawContent,
} from "../../utils/excalidrawDocument";
import { ensureExcalidrawAssetPath } from "../../utils/excalidrawAssetPath";
import {
  clearActiveEditorFlush,
  registerActiveEditorFlush,
} from "../../utils/editorSelectionBridge";

interface ExcalidrawPaneProps {
  fullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onContentChange?: (content: string) => void;
  onContentChangeForTab?: (tabId: string, content: string) => void;
}

type PendingExcalidrawWrite = {
  tabId: string | null;
  lastSerialized: string;
  elements: readonly unknown[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
};

type ExcalidrawModule = typeof import("@excalidraw/excalidraw");

function resolveUiTheme(themeMode: string): "light" | "dark" {
  return themeMode === "dark" ? "dark" : "light";
}

function isDefaultBackground(color: unknown) {
  return (
    color == null ||
    (typeof color === "string" && /^#(?:fff|ffffff)$/i.test(color))
  );
}

export const ExcalidrawPane: React.FC<ExcalidrawPaneProps> = (props) => {
  const { t } = useI18n();
  const activeTabId = useAppStore((state) => state.activeTabId);
  const content = useAppStore((state) =>
    state.activeTabId ? state.fileContents[state.activeTabId] : undefined,
  );

  // 未读取和空文件必须区分，避免空场景的初始化回调阻止磁盘内容载入。
  if (content === undefined) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-gray-500 dark:text-gray-400">
        {t("excalidraw_loading")}
      </div>
    );
  }

  return <LoadedExcalidrawPane key={activeTabId} {...props} />;
};

const LoadedExcalidrawPane: React.FC<ExcalidrawPaneProps> = ({
  fullscreen = false,
  onToggleFullscreen,
  onContentChange,
  onContentChangeForTab,
}) => {
  const { t } = useI18n();
  const content = useAppStore(selectContent);
  const activeTabId = useAppStore((state) => state.activeTabId);
  const hasUnsavedChanges = useAppStore((state) =>
    state.activeTabId ? state.hasUnsavedChanges(state.activeTabId) : false,
  );
  const themeMode = useAppStore((state) => state.settings.themeMode);
  const language = useAppStore((state) => state.settings.language);
  const [excalidrawModule, setExcalidrawModule] =
    useState<ExcalidrawModule | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sceneKey, setSceneKey] = useState(() => `${activeTabId ?? "none"}:0`);
  const lastSerializedRef = useRef<string>(content);
  const changeTimerRef = useRef<number | null>(null);
  const pendingWriteRef = useRef<PendingExcalidrawWrite | null>(null);
  const excalidrawModuleRef = useRef<ExcalidrawModule | null>(null);
  const previousTabIdRef = useRef(activeTabId);
  const baselineContentRef = useRef(content);
  const sceneContentRef = useRef(content);

  useEffect(() => {
    let cancelled = false;
    ensureExcalidrawAssetPath();
    void import("@excalidraw/excalidraw")
      .then(async (mod) => {
        await import("@excalidraw/excalidraw/index.css");
        if (!cancelled) {
          excalidrawModuleRef.current = mod;
          setExcalidrawModule(mod);
          setLoadError(null);
        }
      })
      .catch((error: unknown) => {
        console.error("Failed to load Excalidraw:", error);
        if (!cancelled) {
          setLoadError(t("excalidraw_loadFailed"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const flushPendingWrite = useCallback(
    (pending: PendingExcalidrawWrite) => {
      if (
        pending.tabId &&
        !useAppStore.getState().openTabs.includes(pending.tabId)
      )
        return;
      const mod = excalidrawModuleRef.current;
      if (!mod) return;

      const serialized = mod.serializeAsJSON(
        pending.elements as never,
        pending.appState as never,
        pending.files as never,
        "local",
      );

      let sceneJson = serialized;
      try {
        const json = JSON.parse(serialized) as Record<string, unknown>;
        if (!json.source) {
          json.source = EXCALIDRAW_SOURCE;
        }
        sceneJson = JSON.stringify(json, null, 2);
      } catch {
        // keep serializeAsJSON output
      }

      const next = serializeExcalidrawContent(
        sceneJson,
        pending.lastSerialized,
      );
      if (next === pending.lastSerialized) return;

      if (previousTabIdRef.current === pending.tabId) {
        lastSerializedRef.current = next;
        baselineContentRef.current = next;
      }

      if (pending.tabId && onContentChangeForTab) {
        onContentChangeForTab(pending.tabId, next);
      } else if (pending.tabId) {
        useAppStore.getState().setContentForFile(pending.tabId, next);
      } else {
        onContentChange?.(next);
      }
    },
    [onContentChange, onContentChangeForTab],
  );
  const flushPendingWriteRef = useRef(flushPendingWrite);
  flushPendingWriteRef.current = flushPendingWrite;

  const flushPendingChanges = useCallback(() => {
    if (changeTimerRef.current !== null) {
      window.clearTimeout(changeTimerRef.current);
      changeTimerRef.current = null;
    }
    const pending = pendingWriteRef.current;
    pendingWriteRef.current = null;
    if (pending) flushPendingWriteRef.current(pending);
  }, []);

  useEffect(() => {
    // 画板与 Markdown 编辑器共用保存前提交入口，避免切换或关窗漏掉防抖中的笔画。
    registerActiveEditorFlush(flushPendingChanges);
    return () => {
      clearActiveEditorFlush(flushPendingChanges);
      flushPendingChanges();
    };
  }, [flushPendingChanges]);

  useEffect(() => {
    if (activeTabId !== previousTabIdRef.current) {
      flushPendingChanges();
      previousTabIdRef.current = activeTabId;
      baselineContentRef.current = content;
      sceneContentRef.current = content;
      lastSerializedRef.current = content;
      setSceneKey(`${activeTabId ?? "none"}:${Date.now()}`);
      return;
    }

    // External reload (disk watch) while clean — remount with new scene.
    if (!hasUnsavedChanges && content !== baselineContentRef.current) {
      baselineContentRef.current = content;
      sceneContentRef.current = content;
      lastSerializedRef.current = content;
      setSceneKey(`${activeTabId ?? "none"}:${Date.now()}`);
    }
  }, [activeTabId, content, hasUnsavedChanges, flushPendingChanges]);

  const parsedDocument = useMemo(() => {
    return parseExcalidrawDocument(sceneContentRef.current);
  }, [sceneKey]);

  const initialData = useMemo(() => {
    if (!parsedDocument || !excalidrawModule) return null;
    const restored = excalidrawModule.restore(
      {
        elements: parsedDocument.elements as never,
        appState: parsedDocument.appState as never,
        files: parsedDocument.files as never,
      },
      null,
      null,
      { repairBindings: true },
    );
    return {
      type: "excalidraw" as const,
      version: parsedDocument.version,
      source: parsedDocument.source,
      elements: restored.elements,
      appState: {
        ...restored.appState,
        collaborators: undefined,
      },
      files: restored.files,
      scrollToContent: true,
    };
  }, [parsedDocument, excalidrawModule]);

  const parseError = parsedDocument === null;
  const [workspaceBackground, setWorkspaceBackground] = useState(() =>
    isDefaultBackground(parsedDocument?.appState.viewBackgroundColor),
  );
  useEffect(() => {
    setWorkspaceBackground(
      isDefaultBackground(parsedDocument?.appState.viewBackgroundColor),
    );
  }, [parsedDocument]);

  const handleChange = useCallback(
    (
      elements: readonly unknown[],
      appState: Record<string, unknown>,
      files: Record<string, unknown>,
    ) => {
      setWorkspaceBackground(isDefaultBackground(appState.viewBackgroundColor));
      if (!excalidrawModule || !onContentChange) return;

      if (changeTimerRef.current !== null) {
        window.clearTimeout(changeTimerRef.current);
      }

      pendingWriteRef.current = {
        tabId: activeTabId,
        lastSerialized: lastSerializedRef.current,
        elements,
        appState,
        files,
      };

      changeTimerRef.current = window.setTimeout(flushPendingChanges, 400);
    },
    [excalidrawModule, onContentChange, activeTabId, flushPendingChanges],
  );

  const renderFullscreenButton = useCallback(() => {
    if (!onToggleFullscreen) return null;
    const label = t(
      fullscreen ? "excalidraw_exitFullscreen" : "excalidraw_fullscreen",
    );
    const Icon = fullscreen ? Minimize : Maximize;
    return (
      <button
        type="button"
        className="drawing-fullscreen-button"
        aria-label={label}
        title={fullscreen ? `${label} · Esc` : label}
        onClick={onToggleFullscreen}
      >
        <Icon size={17} aria-hidden />
      </button>
    );
  }, [fullscreen, onToggleFullscreen, t]);

  if (loadError) {
    return (
      <div className="flex h-full min-h-0 w-full items-center justify-center px-6 text-sm text-red-600 dark:text-red-400">
        {loadError}
      </div>
    );
  }

  if (!excalidrawModule || parseError) {
    return (
      <div className="flex h-full min-h-0 w-full items-center justify-center px-6 text-sm text-gray-500 dark:text-gray-400">
        {parseError ? t("excalidraw_invalidDocument") : t("excalidraw_loading")}
      </div>
    );
  }

  const { Excalidraw } = excalidrawModule;

  return (
    <div
      className="excalidraw-pane h-full min-h-0 w-full overflow-hidden"
      data-workspace-background={workspaceBackground}
      data-testid="excalidraw-pane"
    >
      <Excalidraw
        key={sceneKey}
        renderTopRightUI={renderFullscreenButton}
        initialData={initialData}
        theme={resolveUiTheme(themeMode)}
        langCode={language === "zh-CN" ? "zh-CN" : "en"}
        showDeprecatedFonts
        UIOptions={{
          canvasActions: {
            loadScene: false,
            saveToActiveFile: false,
            toggleTheme: false,
          },
        }}
        onChange={handleChange as never}
      />
    </div>
  );
};
