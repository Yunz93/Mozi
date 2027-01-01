import { deliveryDraft, type Delivery } from "./services/delivery";
import { parseHeadings } from "./utils/outline";
import { selectDocumentSession } from "./services/documents/sessionSnapshot";
import { useShallow } from "zustand/react/shallow";
import React, {
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { useAppStore, defaultSettings } from "./store/appStore";
import { useFileSystem } from "./hooks/useFileSystem";
import { useViewMode } from "./hooks/useViewMode";
import { useSettings } from "./hooks/useSettings";
import { useGlobalKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { useUiFontSizeKeyboardShortcuts } from "./hooks/useUiFontSizeKeyboardShortcuts";
import { getScaledEditorFontSize } from "./utils/uiFontSize";
import { UiZoomHint } from "./components/ui/UiZoomHint";
import { useSaveConflictDialog } from "./components/SaveConflictDialog";
import { useAutoSave } from "./hooks/useAutoSave";
import { useCloseGuard } from "./app/useCloseGuard";
import { useTaskCalendar } from "./hooks/useTaskCalendar";
import { useTaskCalendarStore } from "./store/taskCalendarStore";
import { TaskWorkspace } from "./components/tasks/TaskWorkspace";
import { SettingsModal } from "./components/settings/SettingsModal";
import {
  findTaskRange,
  prepareTaskSourceVault,
} from "./components/tasks/taskCalendarHelpers";
import { refreshTaskCalendar } from "./services/taskCalendarService";
import type { CalendarTask } from "./types/taskCalendar";
import { flushAllDirtyOpenTabs } from "./services/filesystem/flushActiveDocument";
import { UpdateInstallGuard } from "./app/UpdateInstallGuard";
import { closeDocumentSession } from "./services/documents/closeDocumentSession";
import { useOutline } from "./hooks/useOutline";
import { useUndoRedo } from "./hooks/useUndoRedo";
import { useStoreHydration } from "./hooks/useStoreHydration";
import { resolvePreviewOnlyViewModeTransition } from "./utils/viewModeSession";
import { getNextViewMode } from "./utils/viewMode";
import { useShikiHighlighter } from "./hooks/useShikiHighlighter";
import { useThemeSync } from "./hooks/useThemeSync";
import { useUiAccentColor } from "./hooks/useUiAccentColor";
import { useSystemThemeFollow } from "./hooks/useSystemThemeFollow";
import { useAIAnalyze } from "./hooks/useAIAnalyze";
import { useFileOperations } from "./hooks/useFileOperations";
import { Sidebar } from "./components/sidebar/Sidebar";
import { TrashDialog } from "./components/sidebar/TrashDialog";
import { Toolbar } from "./components/toolbar/Toolbar";
import { DocumentWorkspace } from "./components/editor/DocumentWorkspace";
import type { CodeMirrorContentChangeMeta } from "./components/editor/hooks/useCodeMirror";
import { RightRail } from "./components/rightRail/RightRail";
import { VaultSelection } from "./components/ai/VaultSelection";
import { VaultWorkspace } from "./components/ai/VaultWorkspace";
import { AskVaultPanel } from "./components/ai/AskVaultPanel";
import { ContentSearch } from "./components/search/ContentSearch";
import { CommandPalette } from "./components/commandPalette/CommandPalette";
import { buildCommandPaletteItems } from "./components/commandPalette/buildCommandPaletteItems";
import { useExportActions } from "./hooks/useExportActions";
import { usePublishActions } from "./hooks/usePublishActions";
import { useWeReadImportActions } from "./hooks/useWeReadImportActions";
import {
  fetchAllNotebooksCached,
  notebookAuthor,
  notebookTitle,
} from "./utils/weread/wereadApi";
import { ViewMode } from "./types";
import {
  flushActiveEditorPendingChanges,
  getActiveEditorView,
  requestEditorRangeFocus,
} from "./utils/editorSelectionBridge";
import {
  beginHeadingNavigationLock,
  requestPreviewHeadingScroll,
} from "./utils/previewNavigationBridge";
import { getResolvedUiFontFamily } from "./utils/fontSettings";
import { logEnvironment, assertDevReleaseParity } from "./utils/environment";
import { useI18n } from "./hooks/useI18n";
import { getPathBasename, findFileInTree } from "./app/appShellUtils";
import {
  isExcalidrawWorkspaceFile,
  isPreviewOnlyFile,
} from "./utils/fileTypes";
import { getResolvedEditorFontFamily } from "./utils/fontSettings";
import { useUsageStatisticsActivity } from "./hooks/useUsageStatisticsActivity";
import { useAppBootstrap } from "./app/useAppBootstrap";
import { useActiveFileWatch } from "./app/useActiveFileWatch";
import { useKnowledgeBaseWatch } from "./app/useKnowledgeBaseWatch";
import { useVaultIndexLifecycle } from "./hooks/useVaultIndexLifecycle";
import { useAppUpdater } from "./app/useAppUpdater";
import { useWorkspaceLayout } from "./app/useWorkspaceLayout";
import { useFocusMode } from "./app/useFocusMode";
import { useAttachmentCleanup } from "./app/useAttachmentCleanup";
import { useExternalFileOpen } from "./app/useExternalFileOpen";
import {
  getStartupKnowledgeBaseGate,
  getStartupKnowledgeBaseRestoreFailureAction,
} from "./app/startupKnowledgeBaseGate";
import { hydrateSensitiveSettingsSafely } from "./app/hydrateSensitiveSettingsSafely";
import {
  isImageHostingConfigured,
  markdownHasLocalImages,
} from "./utils/publish/markdownAssetPipeline";
import {
  extractWechatDraftDefaults,
  type WechatDraftPublishInput,
} from "./utils/wechatPublish";
import {
  extractSimpleBlogPublishDefaults,
  type SimpleBlogPublishInput,
} from "./utils/simpleBlogPublish";
import { isValidBlogRepoUrl, isValidBlogSiteUrl } from "./utils/blogRepo";
import { isTauriEnvironment, getFileSystem } from "./types/filesystem";
import { joinFsPath } from "./utils/pathHelpers";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ErrorBoundary } from "./components/ErrorBoundary";
import {
  newLocalDraft,
  draftDirectory,
} from "./services/documents/localDrafts";
import { KnowledgeBaseOnboarding } from "./components/KnowledgeBaseOnboarding";
import { KnowledgeBaseLoadingScreen } from "./components/KnowledgeBaseLoadingScreen";
import { WhatsNewDialog } from "./components/WhatsNewDialog";
import { PromptDialog } from "./components/ui/Dialog";
import { AppDialogs } from "./components/AppDialogs";
import {
  getCurrentAppWindowLabel,
  isPrimaryAppWindow,
  openNewAppWindow,
  openPathInNewAppWindow,
} from "./utils/appWindow";
import { shouldRestoreVaultOnBoot } from "./utils/bootOpenFile";

// Layout constants moved to src/config/layout.ts
// Using centralized configuration for better maintainability

// Log environment info on app initialization for debugging
if (typeof window !== "undefined" && import.meta.env.DEV) {
  logEnvironment();
  assertDevReleaseParity();
}

const App: React.FC = () => {
  const { t } = useI18n();
  useTaskCalendar();
  const isTaskCalendarOpen = useTaskCalendarStore((state) => state.isOpen);
  const openTaskCalendar = useCallback(() => {
    flushActiveEditorPendingChanges();
    useTaskCalendarStore.getState().open();
  }, []);
  const closeTaskCalendar = useCallback(() => {
    useTaskCalendarStore.getState().close();
  }, []);
  const returnFromTaskCalendar = useCallback(
    (restoreFocus = true) => {
      closeTaskCalendar();
      if (restoreFocus)
        requestAnimationFrame(() => getActiveEditorView()?.focus());
    },
    [closeTaskCalendar],
  );
  const {
    files,
    openTabs,
    rootFolderPath,
    activeTabId,
    currentFilePath,
    viewMode,
    viewModeBeforePreviewOnly,
    isSidebarOpen,
    isSettingsOpen,
    isSaving,
    isAnalyzing,
    isPublishing,
    settings,
    fileContents,
    activeHeadingId,
    closeTab,
    setContent,
    setContentForFile,
    setCurrentFilePath,
    setSidebarOpen,
    setSettingsOpen,
    setActiveHeadingId,
    showNotification,
    updateSettings,
  } = useAppStore(
    useShallow((state) => ({
      files: state.files,
      openTabs: state.openTabs,
      rootFolderPath: state.rootFolderPath,
      activeTabId: state.activeTabId,
      currentFilePath: state.currentFilePath,
      viewMode: state.viewMode,
      viewModeBeforePreviewOnly: state.viewModeBeforePreviewOnly,
      isSidebarOpen: state.isSidebarOpen,
      isSettingsOpen: state.isSettingsOpen,
      isSaving: state.isSaving,
      isAnalyzing: state.isAnalyzing,
      isPublishing: state.isPublishing,
      settings: state.settings,
      fileContents: state.fileContents,
      activeHeadingId: state.activeHeadingId,
      closeTab: state.closeTab,
      setContent: state.setContent,
      setContentForFile: state.setContentForFile,
      setCurrentFilePath: state.setCurrentFilePath,
      setSidebarOpen: state.setSidebarOpen,
      setSettingsOpen: state.setSettingsOpen,
      setActiveHeadingId: state.setActiveHeadingId,
      showNotification: state.showNotification,
      updateSettings: state.updateSettings,
    })),
  );

  const documentSession = useAppStore(selectDocumentSession);
  const content = documentSession?.content ?? "";

  const {
    openFile,
    createFile,
    openKnowledgeBase,
    initializeSampleNotes,
    openFilePath,
    readFile,
    moveToTrash,
    refreshFileTree,
    watchFile,
    watchDirectory,
  } = useFileSystem();
  const { setViewMode } = useViewMode();
  const setViewModeBeforePreviewOnly = useAppStore(
    (state) => state.setViewModeBeforePreviewOnly,
  );
  const { toggleTheme } = useSettings();
  const settingsHydrated = useStoreHydration();
  useUsageStatisticsActivity(settings.language, settingsHydrated);
  const { highlighter } = useShikiHighlighter(content);
  const {
    handleAIAnalyze,
    requestAIAnalyze,
    consumeFullWritingRequest,
    fullWritingRequested,
    aiEnhanceStage,
    handleGenerateWikiFromSelection,
  } = useAIAnalyze();
  const fileOps = useFileOperations();

  const { headings: outlineHeadings } = useOutline();
  useUndoRedo();

  useSystemThemeFollow();
  useThemeSync(settings.themeMode, settings.themeFollowSystem);
  useUiAccentColor(settings.uiAccentColor, settings.themeMode);
  useLayoutEffect(() => {
    const scaledFontSize = getScaledEditorFontSize(
      settings.fontSize,
      settings.uiFontSize,
    );
    document.documentElement.style.setProperty(
      "--editor-font-size",
      `${scaledFontSize}px`,
    );
    document.documentElement.style.setProperty(
      "--editor-font-family",
      getResolvedEditorFontFamily({
        editorFontFamily: settings.editorFontFamily,
      }),
    );
  }, [settings.fontSize, settings.uiFontSize, settings.editorFontFamily]);
  useAppBootstrap({
    settings,
    settingsHydrated,
    currentFilePath,
    rootFolderPath,
    updateSettings,
  });
  useAppUpdater({
    language: settings.language,
    settingsHydrated,
    autoCheckForUpdates: settings.autoCheckForUpdates,
    acceptBetaUpdates: settings.acceptBetaUpdates === true,
    skippedUpdateVersion: settings.skippedUpdateVersion,
    updateSettings,
    showNotification,
    t,
  });

  const { compare, dialog: saveConflictDialog } = useSaveConflictDialog();
  const { forceSave } = useAutoSave({ enabled: true, compare });
  useCloseGuard(forceSave);

  const closeActiveTabSafely = useCallback(() => {
    const tabToClose = useAppStore.getState().activeTabId;
    if (!tabToClose) return;

    void closeDocumentSession({
      tabId: tabToClose,
      forceSave,
      closeTab,
      hasUnsavedChanges: (tabId) =>
        useAppStore.getState().hasUnsavedChanges(tabId),
      isTabOpen: (tabId) => useAppStore.getState().openTabs.includes(tabId),
      onBlocked: () => showNotification(t("tab_closeBlockedUnsaved"), "error"),
    });
  }, [closeTab, forceSave, showNotification, t]);
  const { handleExportToPdf, handleExportToHtml, buildLongImageSharePayload } =
    useExportActions(highlighter);
  const { handlePublishSimpleBlog, handlePublishWechatDraft } =
    usePublishActions(forceSave);
  const weReadImport = useWeReadImportActions();
  const openWeReadImportDialog = weReadImport.openDialog;
  const [wereadNotebooks, setWereadNotebooks] = useState<
    Array<{ bookId: string; title: string; author?: string }>
  >([]);
  const [sidebarSearchRequestKey, setSidebarSearchRequestKey] = useState(0);
  const [sidebarLocateRequestKey, setSidebarLocateRequestKey] = useState(0);
  const [isTrashOpen, setIsTrashOpen] = useState(false);
  useEffect(() => setIsTrashOpen(false), [rootFolderPath]);

  const [isSearchBarOpen, setIsSearchBarOpen] = useState(false);
  const [isNewNoteDialogOpen, setIsNewNoteDialogOpen] = useState(false);
  const [isPublishTargetDialogOpen, setIsPublishTargetDialogOpen] =
    useState(false);
  const [isSimpleBlogDialogOpen, setIsSimpleBlogDialogOpen] = useState(false);
  const [isWechatDraftDialogOpen, setIsWechatDraftDialogOpen] = useState(false);
  const [isShareLongImageDialogOpen, setIsShareLongImageDialogOpen] =
    useState(false);
  const [isAskVaultOpen, setIsAskVaultOpen] = useState(false);
  useEffect(() => {
    if (fullWritingRequested) {
      if (useAppStore.getState().settings.focusMode)
        useAppStore.getState().updateSettings({ focusMode: false });
      setIsAskVaultOpen(true);
    }
  }, [fullWritingRequested]);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isRestoringStartupKnowledgeBase, setIsRestoringStartupKnowledgeBase] =
    useState(false);
  const [hasResolvedStartupKnowledgeBase, setHasResolvedStartupKnowledgeBase] =
    useState(false);
  const [scanningDirectory, setScanningDirectory] = useState("");
  const activeDirectoryScanRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isCommandPaletteOpen) return;
    if (!settings.wereadApiKey?.trim()) return;
    let cancelled = false;
    void fetchAllNotebooksCached()
      .then((books) => {
        if (cancelled) return;
        setWereadNotebooks(
          books.map((book) => ({
            bookId: book.bookId,
            title: notebookTitle(book),
            author: notebookAuthor(book) || undefined,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setWereadNotebooks([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isCommandPaletteOpen, settings.wereadApiKey]);

  const openRuntimeExternalPaths = useCallback(
    async (paths: string[]) => {
      for (const path of paths) {
        try {
          // Primary window with an open vault: OS / second-instance opens go to
          // a new window. Secondary windows always open in-place.
          if (isTauriEnvironment() && rootFolderPath) {
            const label = await getCurrentAppWindowLabel();
            if (isPrimaryAppWindow(label)) {
              try {
                await openPathInNewAppWindow(path);
                continue;
              } catch (error) {
                console.warn(
                  "Failed to create a separate document window; opening in current window:",
                  error,
                );
                showNotification(
                  t("notifications_openInNewWindowFailed", {
                    error:
                      error instanceof Error ? error.message : String(error),
                  }),
                  "warning",
                );
              }
            }
          }
          closeTaskCalendar();
          await openFilePath(path, {
            silentSuccess: true,
            suppressErrors: false,
          });
        } catch (error) {
          console.warn("Failed to open runtime external file:", error);
        }
      }
    },
    [closeTaskCalendar, openFilePath, rootFolderPath, showNotification, t],
  );

  const externalFileOpen = useExternalFileOpen({
    settingsHydrated,
    onRuntimePaths: openRuntimeExternalPaths,
  });

  const openPathInNewWindowFromUi = useCallback(
    async (path: string) => {
      if (!isTauriEnvironment()) {
        showNotification(t("notifications_newWindowDesktopOnly"), "error");
        return;
      }
      try {
        // Keep the vault tree in windows opened from the sidebar.
        await openPathInNewAppWindow(path, { withVault: true });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        showNotification(
          t("notifications_openInNewWindowFailed", { error: detail }),
          "error",
        );
      }
    },
    [showNotification, t],
  );

  const handleOpenNewWindow = useCallback(async () => {
    if (!isTauriEnvironment()) {
      showNotification(t("notifications_newWindowDesktopOnly"), "error");
      return;
    }
    try {
      await openNewAppWindow();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      showNotification(
        t("notifications_openNewWindowFailed", { error: detail }),
        "error",
      );
    }
  }, [showNotification, t]);
  const {
    contentDensity,
    canShowOutlineToggle,
    isOutlineOpen,
    isOutlineVisible,
    mainContentRef,
    responsiveOutlineWidth,
    responsiveSidebarWidth,
    setIsOutlineOpen,
    setOutlineWidth,
    setSidebarWidth,
  } = useWorkspaceLayout({
    activeTabId,
    isSidebarOpen,
    isAskVaultOpen,
    viewMode,
  });
  useActiveFileWatch({
    activeTabId,
    currentFilePath,
    openTabs,
    files,
    readFile,
    setCurrentFilePath,
    showNotification,
    closeTab,
    refreshFileTree,
    watchFile,
    t,
  });
  const { invalidateFile, rebuildLinkIndex } = useVaultIndexLifecycle();
  const handleExternalFileModified = useCallback(
    (path: string) => {
      void invalidateFile(path, undefined, { readFromDisk: true });
    },
    [invalidateFile],
  );
  useKnowledgeBaseWatch({
    onFileModified: handleExternalFileModified,
    onRescan: rebuildLinkIndex,
    rootFolderPath,
    watchDirectory,
    showNotification,
    t,
  });
  const {
    pendingCleanupAttachments,
    confirmCleanupUnusedAttachments,
    cancelCleanupUnusedAttachments,
  } = useAttachmentCleanup({
    closeTab,
    fileContents,
    files,
    moveToTrash,
    openTabs,
    refreshFileTree,
    rootFolderPath,
    resourceFolder: settings.resourceFolder,
    showNotification,
    t,
  });

  const activeFile = activeTabId
    ? findFileInTree(files, activeTabId)
    : undefined;
  const isPreviewOnlyActiveFile = activeFile
    ? isPreviewOnlyFile(activeFile.name)
    : false;
  const isExcalidrawActiveFile = activeFile
    ? isExcalidrawWorkspaceFile(activeFile.name, content)
    : false;
  const isNonMarkdownWorkspaceFile =
    isPreviewOnlyActiveFile || isExcalidrawActiveFile;
  // 画板全屏仅在当前文件生效，不写入跨文档的专注模式设置。
  const [fullscreenDrawingId, setFullscreenDrawingId] = useState<string | null>(
    null,
  );
  const isDrawingFullscreen =
    isExcalidrawActiveFile &&
    !!activeTabId &&
    fullscreenDrawingId === activeTabId;
  const exitDrawingFullscreen = useCallback(
    () => setFullscreenDrawingId(null),
    [],
  );
  const toggleDrawingFullscreen = useCallback(() => {
    setFullscreenDrawingId((current) =>
      current === activeTabId ? null : activeTabId,
    );
  }, [activeTabId]);
  useEffect(() => {
    if (fullscreenDrawingId && !isDrawingFullscreen) exitDrawingFullscreen();
  }, [fullscreenDrawingId, isDrawingFullscreen, exitDrawingFullscreen]);
  const isFocusModeActive =
    isDrawingFullscreen ||
    Boolean(
      settings.focusMode &&
      activeTabId &&
      !isNonMarkdownWorkspaceFile &&
      viewMode === ViewMode.LIVE,
    );
  useEffect(() => {
    // 托盘与启动参数也能打开日程，统一结束专注，避免返回笔记时重新全屏。
    if (isTaskCalendarOpen && settings.focusMode)
      updateSettings({ focusMode: false });
  }, [isTaskCalendarOpen, settings.focusMode, updateSettings]);
  useEffect(() => {
    if (!isFocusModeActive) return;
    setIsSearchBarOpen(false);
    setIsCommandPaletteOpen(false);
  }, [isFocusModeActive]);

  // Global keyboard shortcuts
  useUiFontSizeKeyboardShortcuts();
  useGlobalKeyboardShortcuts(
    async () => {
      if (currentFilePath) {
        const saved = await forceSave(undefined, {
          formatBeforeSave: settings.formatMarkdownOnManualSave,
          trigger: "manual",
        });
        if (saved) {
          showNotification(t("app_saved"), "success");
        }
      }
    },
    requestAIAnalyze,
    {
      onSearch: () => setIsSearchBarOpen(true),
      onSidebarSearch: () => {
        setIsTrashOpen(false);
        setSidebarOpen(true);
        setSidebarSearchRequestKey((prev) => prev + 1);
      },
      onLocateCurrentFile: () => {
        if (!activeTabId) return;
        setSidebarOpen(true);
        setSidebarLocateRequestKey((prev) => prev + 1);
      },
      onOpenSettings: () => setSettingsOpen(true),
      onToggleOutline: () => setIsOutlineOpen((prev) => !prev),
      onToggleSidebar: () => setSidebarOpen(!isSidebarOpen),
      onToggleTheme: toggleTheme,
      onNewNote: () => setIsNewNoteDialogOpen(true),
      onNewFolder: () => {
        void fileOps.handleNewFolder(undefined, t("app_untitledFolder"));
      },
      onNewWindow: () => {
        void handleOpenNewWindow();
      },
      onCloseTab: () => {
        closeActiveTabSafely();
      },
      onOpenKnowledgeBase: () => {
        void handleSwitchKnowledgeBase();
      },
      onExportPdf: () => {
        void handleExportToPdf();
      },
      onCommandPalette: () => {
        setIsCommandPaletteOpen((open) => !open);
      },
      onToggleView: isNonMarkdownWorkspaceFile ? () => {} : undefined,
    },
  );

  const wasPreviewOnlyActiveFileRef = useRef(false);

  useEffect(() => {
    const wasPreviewOnly = wasPreviewOnlyActiveFileRef.current;
    wasPreviewOnlyActiveFileRef.current = isPreviewOnlyActiveFile;

    const transition = resolvePreviewOnlyViewModeTransition({
      wasPreviewOnly,
      isPreviewOnly: isPreviewOnlyActiveFile,
      currentViewMode: viewMode,
      viewModeBeforePreviewOnly,
    });

    if (
      transition.nextViewModeBeforePreviewOnly !== undefined &&
      transition.nextViewModeBeforePreviewOnly !== viewModeBeforePreviewOnly
    ) {
      setViewModeBeforePreviewOnly(transition.nextViewModeBeforePreviewOnly);
    }

    if (
      transition.nextViewMode !== undefined &&
      transition.nextViewMode !== viewMode
    ) {
      setViewMode(transition.nextViewMode, "direct");
    }
  }, [
    isPreviewOnlyActiveFile,
    viewMode,
    viewModeBeforePreviewOnly,
    setViewMode,
    setViewModeBeforePreviewOnly,
  ]);

  const handleHeadingClick = useCallback(
    (id: string, line: number) => {
      setActiveHeadingId(id);
      // Quiet split-pane percentage sync + scroll-spy while both panes jump.
      beginHeadingNavigationLock();

      const lineIndex = Math.max(0, line - 1);
      const lines = content.split("\n");
      const cursorPos = lines
        .slice(0, lineIndex)
        .reduce((sum, l) => sum + l.length + 1, 0);

      if (viewMode !== ViewMode.PREVIEW) {
        requestEditorRangeFocus(activeTabId, cursorPos, cursorPos, {
          alignTopRatio: 0.3,
        });
      }

      // Reading shows the HTML preview pane.
      if (viewMode === ViewMode.PREVIEW) {
        requestPreviewHeadingScroll(activeTabId, id, {
          alignMode: "center",
          behavior: "auto",
        });
      }
    },
    [activeTabId, content, setActiveHeadingId, viewMode],
  );

  const handleContentChange = useCallback(
    (newContent: string, meta?: CodeMirrorContentChangeMeta) => {
      if (!activeTabId) {
        setContent(newContent, meta?.skipHistory);
        return;
      }

      setContentForFile(activeTabId, newContent, meta?.skipHistory);
    },
    [activeTabId, setContent, setContentForFile],
  );

  const handleToolbarViewModeChange = useCallback(
    (mode: ViewMode) => {
      setViewMode(mode, "direct");
    },
    [setViewMode],
  );

  const handleSidebarWidthChange = useCallback(
    (nextWidth: number) => {
      setSidebarWidth(nextWidth);
    },
    [setSidebarWidth],
  );

  const creatingDraft = useRef(false);
  const [draftDir, setDraftDir] = useState("");
  useEffect(() => {
    if (isTauriEnvironment())
      void draftDirectory()
        .then(setDraftDir)
        .catch(() => {});
  }, []);
  const isLocalDraft = !!(
    !rootFolderPath &&
    draftDir &&
    currentFilePath
      ?.replace(/\\/g, "/")
      .startsWith(draftDir.replace(/\\/g, "/") + "/")
  );
  const localDraftTitle = isLocalDraft
    ? parseHeadings(content.slice(0, 2048)).find((h) => h.level === 1)?.text
    : undefined;
  const startWriting = async () => {
    if (rootFolderPath || !isTauriEnvironment()) {
      setIsNewNoteDialogOpen(true);
      return;
    }
    if (creatingDraft.current) return;
    creatingDraft.current = true;
    try {
      const path = await newLocalDraft();
      if (await openFilePath(path, { silentSuccess: true })) {
        setViewMode(ViewMode.LIVE, "direct");
        const state = useAppStore.getState();
        if (state.currentFilePath === path)
          requestEditorRangeFocus(state.activeTabId, 0);
      }
    } catch {
      showNotification(t("start_failure"), "error");
    } finally {
      creatingDraft.current = false;
    }
  };
  const saveDraftCopy = async () => {
    if (creatingDraft.current || !activeTabId || rootFolderPath) return;
    creatingDraft.current = true;
    try {
      flushActiveEditorPendingChanges();
      const initial = useAppStore.getState().fileContents[activeTabId];
      if (initial === undefined) return;
      const title = parseHeadings(initial)
        .find((h) => h.level === 1)
        ?.text.trim()
        .replace(/[\\/:*?"<>|]/g, "-")
        .slice(0, 90);
      const file = await createFile(
        (title || t("start_draftName")) + ".md",
        initial,
      );
      if (file && (await openFilePath(file.path, { silentSuccess: true })))
        showNotification(t("start_copyHint"), "success");
    } catch {
      showNotification(t("start_failure"), "error");
    } finally {
      creatingDraft.current = false;
    }
  };
  const startActions = {
    onStart: startWriting,
    onOpen: () => void handleSwitchKnowledgeBase(),
    onOpenFile: () => void openFile(),
    onResume: rootFolderPath
      ? undefined
      : (path: string) => void openFilePath(path, { silentSuccess: true }),
  };
  const handleSubmitNewNote = useCallback(
    (value: string) => {
      const fileName = value.trim();
      if (!fileName) return;

      closeTaskCalendar();
      void fileOps.handleCreateFile(undefined, fileName);
      setIsNewNoteDialogOpen(false);
    },
    [closeTaskCalendar, fileOps],
  );

  const handleCreateMissingWikiNote = useCallback(
    async (targetRaw: string) => {
      const trimmed = targetRaw.trim().split("|")[0]?.split("#")[0]?.trim();
      if (!trimmed || !rootFolderPath) return;

      const segments = trimmed
        .replace(/\\/g, "/")
        .replace(/^\.\//, "")
        .split("/")
        .map((part) => part.trim())
        .filter(Boolean);
      if (segments.some((part) => part === "..")) {
        showNotification(t("notifications_invalidWikiTarget"), "error");
        return;
      }
      if (segments.length === 0) return;

      const leaf = segments[segments.length - 1]!.replace(
        /\.(md|markdown)$/i,
        "",
      );
      const parentSegments = segments.slice(0, -1);
      try {
        const fs = await getFileSystem();
        const parentFolder =
          parentSegments.length > 0
            ? joinFsPath(rootFolderPath, ...parentSegments)
            : rootFolderPath;
        if (parentSegments.length > 0) {
          await fs.createDirectory(parentFolder);
          await refreshFileTree();
        }
        await fileOps.handleCreateFile(
          parentSegments.length > 0
            ? {
                id: parentFolder,
                name: parentSegments[parentSegments.length - 1]!,
                type: "folder",
                path: parentFolder,
              }
            : undefined,
          leaf,
        );
      } catch (error) {
        showNotification(
          error instanceof Error
            ? error.message
            : t("notifications_wikiCreateFailed"),
          "error",
        );
      }
    },
    [fileOps, refreshFileTree, rootFolderPath, showNotification, t],
  );

  const handleOutlineWidthChange = useCallback(
    (nextWidth: number) => {
      setOutlineWidth(nextWidth);
    },
    [setOutlineWidth],
  );

  const handleSwitchKnowledgeBase = useCallback(async () => {
    flushActiveEditorPendingChanges();
    const state = useAppStore.getState();
    const tabId = state.activeTabId;
    if (tabId && state.hasUnsavedChanges(tabId)) {
      const saved = await forceSave(undefined, { trigger: "system" });
      if (!saved) {
        showNotification(
          t("notifications_switchKnowledgeBaseSaveFailed"),
          "error",
        );
        return;
      }
    }
    const controller = new AbortController();
    activeDirectoryScanRef.current?.abort();
    activeDirectoryScanRef.current = controller;
    let warningShown = false;
    try {
      await openKnowledgeBase(undefined, {
        signal: controller.signal,
        onProgress: (directory) => {
          if (!controller.signal.aborted) setScanningDirectory(directory);
        },
        onWarning: (directory, error) => {
          if (controller.signal.aborted || warningShown) return;
          warningShown = true;
          showNotification(
            t("notifications_knowledgeBaseScanWarning", {
              path: directory,
              error,
            }),
            "warning",
          );
        },
      });
    } finally {
      if (activeDirectoryScanRef.current === controller) {
        activeDirectoryScanRef.current = null;
        setScanningDirectory("");
      }
    }
  }, [forceSave, openKnowledgeBase, showNotification, t]);

  const [delivery, setDelivery] = useState<Delivery | null>(null);
  const handleOpenPublishDialog = useCallback(() => {
    flushActiveEditorPendingChanges();
    setDelivery(null);
    if (isNonMarkdownWorkspaceFile) {
      showNotification(t("notifications_exportMarkdownOnly"), "error");
      return;
    }
    const session = selectDocumentSession(useAppStore.getState());
    if (!session?.content?.trim()) {
      showNotification(t("notifications_noContentToPublish"), "error");
      return;
    }
    setIsPublishTargetDialogOpen(true);
  }, [isNonMarkdownWorkspaceFile, showNotification, t]);

  const handleOpenTaskSource = useCallback(
    async (task: CalendarTask) => {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("register_allowed_path", {
        path: task.vaultPath,
        recursive: true,
      });
      if (
        !(await prepareTaskSourceVault(
          useAppStore.getState().rootFolderPath,
          task.vaultPath,
          flushAllDirtyOpenTabs,
          openKnowledgeBase,
        ))
      ) {
        showNotification(t("tasks_sourceUnavailable"), "error");
        return;
      }
      await fileOps.handleFileSelect({
        id: task.filePath,
        path: task.filePath,
        type: "file",
        name: task.filePath.split(/[/\\]/).pop() || task.relativePath,
      });
      const state = useAppStore.getState();
      if (state.activeTabId !== task.filePath) return;
      const source = state.fileContents[task.filePath];
      const range = source === undefined ? null : findTaskRange(source, task);
      if (!range) {
        await refreshTaskCalendar(task.filePath);
        showNotification(t("tasks_sourceChanged"), "error");
        return;
      }
      closeTaskCalendar();
      setViewMode(ViewMode.LIVE, "direct");
      requestAnimationFrame(() => {
        requestEditorRangeFocus(task.filePath, range.start, range.start, {
          alignTopRatio: 0.3,
        });
      });
    },
    [
      closeTaskCalendar,
      fileOps,
      openKnowledgeBase,
      setViewMode,
      showNotification,
      t,
    ],
  );

  const commandPaletteItems = useMemo(
    () =>
      buildCommandPaletteItems({
        openTaskCalendar,
        t,
        shortcuts: settings.shortcuts,
        showNeedEditor: () =>
          showNotification(t("commandPalette_needEditor"), "info"),
        save: () => {
          if (!currentFilePath) return;
          void forceSave(undefined, {
            formatBeforeSave: settings.formatMarkdownOnManualSave,
            trigger: "manual",
          }).then((saved) => {
            if (saved) showNotification(t("app_saved"), "success");
          });
        },
        newNote: () => setIsNewNoteDialogOpen(true),
        newFolder: () => {
          void fileOps.handleNewFolder(undefined, t("app_untitledFolder"));
        },
        newWindow: () => {
          void handleOpenNewWindow();
        },
        closeTab: () => {
          closeActiveTabSafely();
        },
        toggleView: () => {
          if (isNonMarkdownWorkspaceFile) return;
          setViewMode(getNextViewMode(viewMode), "toggle");
        },
        toggleSidebar: () => setSidebarOpen(!isSidebarOpen),
        toggleOutline: () => setIsOutlineOpen((prev) => !prev),
        toggleTheme,
        search: () => setIsSearchBarOpen(true),
        sidebarSearch: () => {
          setSidebarOpen(true);
          setSidebarSearchRequestKey((prev) => prev + 1);
        },
        locateCurrentFile: () => {
          if (!activeTabId) return;
          setSidebarOpen(true);
          setSidebarLocateRequestKey((prev) => prev + 1);
        },
        settings: () => setSettingsOpen(true),
        openKnowledgeBase: () => {
          void handleSwitchKnowledgeBase();
        },
        exportPdf: () => {
          void handleExportToPdf();
        },
        exportHtml: () => {
          void handleExportToHtml();
        },
        shareLongImage: () => setIsShareLongImageDialogOpen(true),
        publish: handleOpenPublishDialog,
        askVault: () => {
          setIsAskVaultOpen(true);
        },
        importWeread: (query, bookIds) => {
          openWeReadImportDialog({
            initialQuery: query,
            bookIds,
          });
        },
        wereadNotebooks,
      }),
    [
      activeTabId,
      openTaskCalendar,
      closeActiveTabSafely,
      closeTab,
      currentFilePath,
      fileOps,
      forceSave,
      handleExportToHtml,
      handleExportToPdf,
      handleOpenPublishDialog,
      handleOpenNewWindow,
      handleSwitchKnowledgeBase,
      isNonMarkdownWorkspaceFile,
      isSidebarOpen,
      setSidebarOpen,
      setIsOutlineOpen,
      setSettingsOpen,
      setViewMode,
      settings.formatMarkdownOnManualSave,
      settings.shortcuts,
      showNotification,
      t,
      toggleTheme,
      viewMode,
      openWeReadImportDialog,
      wereadNotebooks,
    ],
  );

  const handleSelectSimpleBlogPublish = useCallback(
    (choice: Delivery) => {
      setDelivery(choice);
      setIsPublishTargetDialogOpen(false);
      void (async () => {
        await hydrateSensitiveSettingsSafely();
        const hydratedSettings = useAppStore.getState().settings;

        if (!hydratedSettings.blogRepoUrl.trim()) {
          showNotification(t("notifications_setBlogRepoFirst"), "error");
          return;
        }
        if (!isValidBlogRepoUrl(hydratedSettings.blogRepoUrl)) {
          showNotification(t("notifications_setValidBlogRepoFirst"), "error");
          return;
        }
        if (!hydratedSettings.blogSiteUrl.trim()) {
          showNotification(t("notifications_setBlogSiteFirst"), "error");
          return;
        }
        if (!isValidBlogSiteUrl(hydratedSettings.blogSiteUrl)) {
          showNotification(t("notifications_setValidBlogSiteFirst"), "error");
          return;
        }
        if (!hydratedSettings.blogGithubToken?.trim()) {
          showNotification(t("notifications_setGithubTokenFirst"), "error");
          return;
        }

        setIsSimpleBlogDialogOpen(true);
      })();
    },
    [showNotification, t],
  );

  const handleSubmitSimpleBlog = useCallback(
    async (input: SimpleBlogPublishInput) => {
      const published = await handlePublishSimpleBlog(input);
      if (published) {
        setIsSimpleBlogDialogOpen(false);
      }
    },
    [handlePublishSimpleBlog],
  );

  const handleSelectWechatDraftPublish = useCallback((choice: Delivery) => {
    setDelivery(choice);
    setIsPublishTargetDialogOpen(false);
    setIsWechatDraftDialogOpen(true);
  }, []);

  const handleSubmitWechatDraft = useCallback(
    async (input: WechatDraftPublishInput) => {
      const published = await handlePublishWechatDraft(input);
      if (published) {
        setIsWechatDraftDialogOpen(false);
      }
    },
    [handlePublishWechatDraft],
  );

  const wechatDraftDefaults = useMemo(() => {
    if (!isWechatDraftDialogOpen || !activeFile || !content) {
      return null;
    }

    const base = extractWechatDraftDefaults(content, activeFile.path);
    if (!delivery || activeFile.path !== delivery.path) return base;
    const previous = deliveryDraft(delivery.path, delivery.account);
    return {
      ...base,
      ...previous,
      ...delivery,
      existingDraftMediaId:
        previous?.existingDraftMediaId ||
        (delivery.account === settings.wechatAppId.trim()
          ? base.existingDraftMediaId
          : ""),
    };
  }, [
    activeFile,
    content,
    delivery,
    settings.wechatAppId,
    isWechatDraftDialogOpen,
  ]);

  const simpleBlogPublishDefaults = useMemo(() => {
    if (!isSimpleBlogDialogOpen || !activeFile || !content) {
      return null;
    }

    const base = extractSimpleBlogPublishDefaults(content, activeFile.path);
    return delivery?.path === activeFile.path
      ? { ...base, title: delivery.title }
      : base;
  }, [activeFile, content, delivery, isSimpleBlogDialogOpen]);
  const notification = useAppStore((state) => state.notification);
  const currentKnowledgeBaseName = useMemo(
    () => getPathBasename(rootFolderPath),
    [rootFolderPath],
  );
  const uiFontFamily = useMemo(
    () => getResolvedUiFontFamily({ uiFontFamily: settings.uiFontFamily }),
    [settings.uiFontFamily],
  );
  const uiScaleStyle = useMemo(
    () =>
      ({
        "--ui-font-size": `${settings.uiFontSize}px`,
        "--ui-font-scale": `${settings.uiFontSize / defaultSettings.uiFontSize}`,
      }) as React.CSSProperties,
    [settings.uiFontSize],
  );

  useEffect(() => {
    if (!settingsHydrated) return;
    if (!externalFileOpen.hasCheckedExternalFiles) return;
    if (hasResolvedStartupKnowledgeBase) return;

    let cancelled = false;

    const openPendingBootFiles = async () => {
      const pending = externalFileOpen.pendingBootPaths;
      if (pending.length === 0) return;
      for (const path of pending) {
        if (cancelled) return;
        await openFilePath(path, {
          silentSuccess: true,
          suppressErrors: false,
        });
      }
      if (!cancelled) {
        externalFileOpen.clearPendingBootPaths();
      }
    };

    void (async () => {
      try {
        if (rootFolderPath) {
          await openPendingBootFiles();
          if (!cancelled) setHasResolvedStartupKnowledgeBase(true);
          return;
        }

        if (!isTauriEnvironment()) {
          await openPendingBootFiles();
          if (!cancelled) setHasResolvedStartupKnowledgeBase(true);
          return;
        }

        const lastKnowledgeBasePath = settings.lastKnowledgeBasePath?.trim();
        const pendingCount = externalFileOpen.pendingBootPaths.length;
        const restoreVault = shouldRestoreVaultOnBoot({
          pendingBootPathCount: pendingCount,
          withVault: externalFileOpen.bootOpenWithVault,
        });

        // OS / system single-file launch: open only that file — do not restore
        // the historical knowledge base (keeps "Open Knowledge Base" disabled).
        if (!lastKnowledgeBasePath || !restoreVault) {
          await openPendingBootFiles();
          if (!cancelled) setHasResolvedStartupKnowledgeBase(true);
          return;
        }

        setIsRestoringStartupKnowledgeBase(true);
        const restoredPath = await openKnowledgeBase(lastKnowledgeBasePath, {
          silentSuccess: true,
          suppressErrors: true,
          // Prefer the boot openFile target over the previous session file.
          restoreLastOpenedFile: pendingCount === 0,
        });

        if (cancelled) return;

        if (!restoredPath) {
          const restoreFailure = getStartupKnowledgeBaseRestoreFailureAction({
            restoredPath,
            lastKnowledgeBasePath,
          });
          if (restoreFailure.shouldNotify) {
            showNotification(
              t("notifications_lastKnowledgeBaseUnavailable", {
                path: restoreFailure.notifyPath,
              }),
              "warning",
            );
          }
          if (restoreFailure.shouldClearLastPath) {
            updateSettings({
              lastKnowledgeBasePath: "",
              lastOpenedFilePath: "",
            });
          }
        }

        await openPendingBootFiles();
      } finally {
        if (!cancelled) {
          setIsRestoringStartupKnowledgeBase(false);
          setHasResolvedStartupKnowledgeBase(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      setIsRestoringStartupKnowledgeBase(false);
    };
  }, [
    externalFileOpen.bootOpenWithVault,
    externalFileOpen.clearPendingBootPaths,
    externalFileOpen.hasCheckedExternalFiles,
    externalFileOpen.pendingBootPaths,
    hasResolvedStartupKnowledgeBase,
    openFilePath,
    openKnowledgeBase,
    rootFolderPath,
    settings.lastKnowledgeBasePath,
    settingsHydrated,
    showNotification,
    t,
    updateSettings,
  ]);

  const {
    shouldShowKnowledgeBaseLoading,
    shouldShowKnowledgeBaseOnboarding,
    isStandaloneBootOpen,
  } = getStartupKnowledgeBaseGate({
    settingsHydrated,
    rootFolderPath,
    filesLen: files.length,
    isTauri: isTauriEnvironment(),
    lastKnowledgeBasePath: settings.lastKnowledgeBasePath ?? "",
    externalChecked: externalFileOpen.hasCheckedExternalFiles,
    isRestoringStartupKnowledgeBase,
    hasResolvedStartupKnowledgeBase,
    pendingBootPathCount: externalFileOpen.pendingBootPaths.length,
    bootOpenWithVault: externalFileOpen.bootOpenWithVault,
  });

  useFocusMode(
    isFocusModeActive,
    {
      settings: isSettingsOpen,
      trash: isTrashOpen,
      search: isSearchBarOpen,
      commands: isCommandPaletteOpen,
      newNote: isNewNoteDialogOpen,
      publishTarget: isPublishTargetDialogOpen,
      simpleBlog: isSimpleBlogDialogOpen,
      wechatDraft: isWechatDraftDialogOpen,
      weReadImport: weReadImport.isOpen,
      shareLongImage: isShareLongImageDialogOpen,
      attachmentCleanup: Boolean(pendingCleanupAttachments?.length),
      tasks: isTaskCalendarOpen,
    },
    isDrawingFullscreen ? exitDrawingFullscreen : undefined,
  );

  const otherModalOpen =
    isSettingsOpen ||
    isCommandPaletteOpen ||
    isNewNoteDialogOpen ||
    isPublishTargetDialogOpen ||
    isSimpleBlogDialogOpen ||
    isWechatDraftDialogOpen ||
    weReadImport.isOpen ||
    isShareLongImageDialogOpen ||
    Boolean(pendingCleanupAttachments?.length);
  useEffect(() => {
    if (otherModalOpen || isSearchBarOpen) setIsTrashOpen(false);
  }, [otherModalOpen, isSearchBarOpen]);
  const taskPopoverBlocked = otherModalOpen || isTrashOpen;
  useEffect(() => {
    if (taskPopoverBlocked && isTaskCalendarOpen) closeTaskCalendar();
  }, [taskPopoverBlocked, isTaskCalendarOpen, closeTaskCalendar]);
  useEffect(() => {
    // 托盘或启动参数也可能直接打开浮层，首次渲染时同样要退出专注模式。
    if (isTaskCalendarOpen && useAppStore.getState().settings.focusMode)
      useAppStore.getState().updateSettings({ focusMode: false });
  }, [isTaskCalendarOpen]);

  const taskPanel =
    isTaskCalendarOpen && !taskPopoverBlocked ? (
      <TaskWorkspace
        rootPath={rootFolderPath}
        trashFolder={settings.trashFolder}
        hasUnsavedChanges={
          !!activeTabId && useAppStore.getState().hasUnsavedChanges(activeTabId)
        }
        onOpenTask={handleOpenTaskSource}
        onClose={returnFromTaskCalendar}
        onOpenSettings={() => {
          closeTaskCalendar();
          setSettingsOpen(true, "tasks");
        }}
      />
    ) : null;

  const directoryScanOverlay = scanningDirectory ? (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[260] flex items-center justify-center bg-black/40 p-6"
    >
      <div className="w-full max-w-lg rounded-xl bg-[var(--workspace-menu)] p-6 shadow-xl">
        <p className="font-semibold">{t("app_scanningKnowledgeBase")}</p>
        <p className="mt-2 break-all text-xs opacity-70">{scanningDirectory}</p>
        <button
          type="button"
          className="mt-4 rounded-lg border border-current/20 px-4 py-2"
          onClick={() => {
            activeDirectoryScanRef.current?.abort();
            setScanningDirectory("");
          }}
        >
          {t("common_cancel")}
        </button>
      </div>
    </div>
  ) : null;

  const newNoteDialog = (
    <PromptDialog
      isOpen={isNewNoteDialogOpen}
      onClose={() => setIsNewNoteDialogOpen(false)}
      onSubmit={handleSubmitNewNote}
      title={t("app_newFile")}
      label={t("app_fileName")}
      defaultValue={t("app_untitled")}
      submitText={t("common_create")}
    />
  );

  if (shouldShowKnowledgeBaseLoading) {
    return (
      <KnowledgeBaseLoadingScreen
        uiScaleStyle={uiScaleStyle}
        uiFontFamily={uiFontFamily}
        standaloneDocument={isStandaloneBootOpen}
      />
    );
  }

  if (
    shouldShowKnowledgeBaseOnboarding &&
    !settings.skipKnowledgeBaseOnboarding
  ) {
    return (
      <div
        className="workspace-root"
        style={{ ...uiScaleStyle, fontFamily: uiFontFamily }}
      >
        <KnowledgeBaseOnboarding
          uiScaleStyle={uiScaleStyle}
          uiFontFamily={uiFontFamily}
          {...startActions}
          onSkip={() => updateSettings({ skipKnowledgeBaseOnboarding: true })}
        />
        {newNoteDialog}
        {taskPanel}
        {directoryScanOverlay}
        {notification ? (
          <div
            role="status"
            className="fixed bottom-6 right-6 z-[250] max-w-md rounded-lg border border-current/20 bg-[var(--workspace-menu)] p-4 shadow-lg"
          >
            {notification.msg}
          </div>
        ) : null}
        {isSettingsOpen ? (
          <SettingsModal
            isOpen
            onClose={() => setSettingsOpen(false)}
            settings={settings}
            onUpdateSettings={updateSettings}
            uiScaleStyle={uiScaleStyle}
          />
        ) : null}
      </div>
    );
  }

  return (
    <ErrorBoundary>
      <div
        className={`workspace-root flex h-screen flex-col overflow-hidden text-sm${isFocusModeActive ? " is-focus-mode" : ""}`}
        style={{ ...uiScaleStyle, fontFamily: uiFontFamily }}
      >
        <WhatsNewDialog
          ready={
            settingsHydrated &&
            hasResolvedStartupKnowledgeBase &&
            !scanningDirectory &&
            !taskPopoverBlocked &&
            !isTaskCalendarOpen &&
            !isSearchBarOpen &&
            !isFocusModeActive
          }
        />
        {directoryScanOverlay}
        {(() => {
          const isMac =
            typeof navigator !== "undefined" &&
            /Mac/.test(navigator.platform ?? "");
          const shouldInsetForMacOverlayTitlebar =
            isMac && isTauriEnvironment();
          if (isFocusModeActive || !shouldInsetForMacOverlayTitlebar)
            return null;
          return (
            <div
              className="workspace-titlebar h-[28px] w-full shrink-0"
              data-tauri-drag-region
              onMouseDown={(event) => {
                if (event.button !== 0) return;
                void getCurrentWindow().startDragging();
              }}
            />
          );
        })()}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <VaultWorkspace
            onOpenFile={fileOps.handleFileSelect}
            readFile={readFile}
            panelOpen={isAskVaultOpen && !isFocusModeActive}
            reveal={() => {
              if (window.innerWidth < 768) setSidebarOpen(false);
              setIsAskVaultOpen(true);
            }}
          >
            <VaultSelection />
            <Sidebar
              files={files}
              activeFileId={activeTabId}
              onFileSelect={(file) => {
                closeTaskCalendar();
                return fileOps.handleFileSelect(file);
              }}
              onCreateFile={(folder, fileName) => {
                closeTaskCalendar();
                return fileOps.handleCreateFile(folder, fileName);
              }}
              onCreateDrawing={(folder, fileName) => {
                closeTaskCalendar();
                void fileOps.handleCreateDrawing(folder, fileName);
              }}
              onNewFolder={(folder, name) =>
                fileOps.handleNewFolder(folder, name)
              }
              onRename={fileOps.handleRename}
              onDelete={fileOps.handleDelete}
              onReveal={fileOps.handleRevealInExplorer}
              onOpenInNewWindow={(path) => {
                void openPathInNewWindowFromUi(path);
              }}
              onMoveToTrash={fileOps.handleMoveToTrash}
              onRestoreFromTrash={fileOps.handleRestoreFromTrash}
              onDeleteForever={fileOps.handleDeleteForever}
              onMoveNode={fileOps.handleMoveNode}
              onMoveToRoot={fileOps.handleMoveToRoot}
              onImportDroppedFiles={fileOps.handleImportDroppedFiles}
              currentKnowledgeBaseName={currentKnowledgeBaseName}
              currentKnowledgeBasePath={rootFolderPath ?? undefined}
              onSwitchKnowledgeBase={handleSwitchKnowledgeBase}
              onImportSamples={
                rootFolderPath && isTauriEnvironment()
                  ? () => void initializeSampleNotes(rootFolderPath)
                  : undefined
              }
              onOpenSettings={() => setSettingsOpen(true)}
              isOpen={isSidebarOpen && !isFocusModeActive}
              searchFocusRequestKey={sidebarSearchRequestKey}
              locateCurrentFileRequestKey={sidebarLocateRequestKey}
              width={responsiveSidebarWidth}
              onWidthChange={handleSidebarWidthChange}
              onClose={() => setSidebarOpen(false)}
            />

            <main
              ref={mainContentRef}
              className="workspace-surface flex-1 flex flex-col h-full min-w-0"
            >
              <div className="flex-1 min-h-0 flex flex-col">
                {!isFocusModeActive && (
                  <Toolbar
                    onOpenTrash={
                      rootFolderPath
                        ? () => {
                            setIsTrashOpen(true);
                          }
                        : undefined
                    }
                    onOpenTaskCalendar={() =>
                      isTaskCalendarOpen
                        ? returnFromTaskCalendar()
                        : openTaskCalendar()
                    }
                    taskCalendarOpen={isTaskCalendarOpen}
                    fileName={activeFile?.name || ""}
                    draftTitle={
                      isLocalDraft
                        ? localDraftTitle || t("start_draftName")
                        : undefined
                    }
                    folderName={
                      /^browser-\d+\//.test(activeFile?.path ?? "")
                        ? undefined
                        : activeFile?.path?.split(/[/\\]/).at(-2)
                    }
                    viewMode={viewMode}
                    onViewModeChange={handleToolbarViewModeChange}
                    onAskVault={() => setIsAskVaultOpen((prev) => !prev)}
                    isAskVaultOpen={isAskVaultOpen}
                    isAnalyzing={isAnalyzing}
                    aiEnhanceStage={aiEnhanceStage}
                    isSaving={isSaving}
                    isPublishing={isPublishing}
                    isSidebarOpen={isSidebarOpen}
                    onMenuClick={() => setSidebarOpen(!isSidebarOpen)}
                    onToggleTheme={toggleTheme}
                    themeMode={settings.themeMode}
                    onSaveDraftCopy={isLocalDraft ? saveDraftCopy : undefined}
                    onPublish={handleOpenPublishDialog}
                    onExportPdf={handleExportToPdf}
                    onExportHtml={handleExportToHtml}
                    onShareLongImage={() => {
                      setIsShareLongImageDialogOpen(true);
                    }}
                    isPreviewOnlyFile={isNonMarkdownWorkspaceFile}
                  />
                )}

                <div className="flex-1 min-w-0 flex overflow-hidden relative">
                  <div className="workspace-document-column relative flex min-w-0 flex-1 flex-col">
                    {!activeTabId ? (
                      <KnowledgeBaseOnboarding
                        {...startActions}
                        vault={!!rootFolderPath}
                        embedded
                        uiScaleStyle={{}}
                        uiFontFamily={uiFontFamily}
                      />
                    ) : (
                      <DocumentWorkspace
                        highlighter={highlighter}
                        drawingFullscreen={isDrawingFullscreen}
                        onToggleDrawingFullscreen={toggleDrawingFullscreen}
                        onContentChange={handleContentChange}
                        onGenerateWikiFromSelection={
                          handleGenerateWikiFromSelection
                        }
                        isOutlineOpen={isOutlineOpen && !isAskVaultOpen}
                        canShowOutlineToggle={canShowOutlineToggle}
                        contentDensity={contentDensity}
                        onToggleOutline={() => {
                          if (isAskVaultOpen) {
                            setIsAskVaultOpen(false);
                            setIsOutlineOpen(true);
                            return;
                          }
                          setIsOutlineOpen(!isOutlineOpen);
                        }}
                      />
                    )}
                    {isSearchBarOpen && !isFocusModeActive && (
                      <ContentSearch
                        onClose={() => setIsSearchBarOpen(false)}
                      />
                    )}
                  </div>
                  {activeTabId ? (
                    <RightRail
                      isOpen={
                        isOutlineVisible &&
                        !isAskVaultOpen &&
                        !isFocusModeActive
                      }
                      headings={outlineHeadings}
                      activeHeadingId={activeHeadingId}
                      onHeadingClick={handleHeadingClick}
                      width={responsiveOutlineWidth}
                      onWidthChange={handleOutlineWidthChange}
                      onOpenPath={(path) => {
                        void fileOps.handleFileSelect({
                          id: path,
                          name: path.split(/[/\\]/).pop() || path,
                          type: "file",
                          path,
                        });
                      }}
                      onCreateMissingNote={handleCreateMissingWikiNote}
                    />
                  ) : null}
                  <AskVaultPanel
                    analyze={handleAIAnalyze}
                    requestFull={fullWritingRequested}
                    consumeFull={consumeFullWritingRequest}
                    key={rootFolderPath ?? ""}
                    open={isAskVaultOpen && !isFocusModeActive}
                    onClose={() => setIsAskVaultOpen(false)}
                    onOpenFile={fileOps.handleFileSelect}
                    readFile={readFile}
                  />
                </div>
              </div>
              {isCommandPaletteOpen && !isFocusModeActive ? (
                <CommandPalette
                  commands={commandPaletteItems}
                  onClose={() => setIsCommandPaletteOpen(false)}
                />
              ) : null}
            </main>
          </VaultWorkspace>
        </div>

        {taskPanel}
        {saveConflictDialog}
        <TrashDialog
          isOpen={isTrashOpen && !!rootFolderPath && !isFocusModeActive}
          onClose={() => setIsTrashOpen(false)}
          files={files}
          trashFolder={settings.trashFolder}
          onRestore={fileOps.handleRestoreFromTrash}
          onDeleteForever={fileOps.handleDeleteForever}
          onEmptyTrash={fileOps.handleEmptyTrash}
        />
        {!isFocusModeActive && newNoteDialog}
        {!isFocusModeActive && (
          <AppDialogs
            isSettingsOpen={isSettingsOpen}
            isPublishTargetDialogOpen={isPublishTargetDialogOpen}
            isSimpleBlogDialogOpen={isSimpleBlogDialogOpen}
            isWechatDraftDialogOpen={isWechatDraftDialogOpen}
            isWeReadImportDialogOpen={weReadImport.isOpen}
            isWeReadImporting={weReadImport.isImporting}
            weReadImportInitialQuery={weReadImport.initialQuery}
            weReadImportPreselectedBookIds={weReadImport.preselectedBookIds}
            isShareLongImageDialogOpen={isShareLongImageDialogOpen}
            isPublishing={isPublishing}
            settings={settings}
            wechatDraftDefaults={wechatDraftDefaults}
            simpleBlogPublishDefaults={simpleBlogPublishDefaults}
            simpleBlogLocalImagesToRepo={
              !isImageHostingConfigured(settings) &&
              markdownHasLocalImages(content ?? "")
            }
            notification={notification}
            attachmentContext={{ files, rootFolderPath }}
            uiScaleStyle={uiScaleStyle}
            buildPayload={buildLongImageSharePayload}
            onCloseSettings={() => setSettingsOpen(false)}
            onUpdateSettings={updateSettings}
            onClosePublishTarget={() => setIsPublishTargetDialogOpen(false)}
            onSelectSimpleBlog={handleSelectSimpleBlogPublish}
            onSelectWechatDraft={handleSelectWechatDraftPublish}
            onCloseSimpleBlog={() => {
              if (!isPublishing) setIsSimpleBlogDialogOpen(false);
            }}
            onSubmitSimpleBlog={(input) => {
              void handleSubmitSimpleBlog(input);
            }}
            onCloseWechatDraft={() => {
              if (!isPublishing) setIsWechatDraftDialogOpen(false);
            }}
            onSubmitWechatDraft={(input) => {
              void handleSubmitWechatDraft(input).catch((error) => {
                console.error("Failed to submit WeChat draft:", error);
              });
            }}
            onCloseWeReadImport={weReadImport.closeDialog}
            onLoadWeReadNotebooks={weReadImport.loadNotebooks}
            onSearchWeReadStore={weReadImport.searchBooks}
            onImportWeRead={weReadImport.importSelected}
            onCloseShareLongImage={() => setIsShareLongImageDialogOpen(false)}
            cleanupPendingCount={pendingCleanupAttachments?.length ?? 0}
            onConfirmCleanupAttachments={() => {
              void confirmCleanupUnusedAttachments();
            }}
            onCancelCleanupAttachments={cancelCleanupUnusedAttachments}
          />
        )}
        {!isFocusModeActive && <UiZoomHint />}
        <UpdateInstallGuard />
      </div>
    </ErrorBoundary>
  );
};

export default App;
