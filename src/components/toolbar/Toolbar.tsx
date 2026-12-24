import { FeatureGuide } from "../FeatureGuide";
import { LocalHistoryDialog } from "../editor/LocalHistoryDialog";
import type { HistoryTarget } from "../../services/documents/localHistory";
import { selectDocumentSession } from "../../services/documents/sessionSnapshot";
import {
  isMarkdownFile,
  isExcalidrawWorkspaceFile,
} from "../../utils/fileTypes";
import React, {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  CircleHelp,
  Download,
  FileText,
  Focus,
  CalendarDays,
  Image,
  Lightbulb,
  LoaderCircle,
  Moon,
  MoreHorizontal,
  History,
  Trash2,
  PanelLeft,
  Sun,
  Upload,
} from "lucide-react";
import {
  getExportInFlight,
  subscribeExportInFlight,
} from "../../hooks/useExportActions";
import { ViewMode, type ThemeMode } from "../../types";
import { ViewModeToggle } from "./ViewModeToggle";
import { useI18n } from "../../hooks/useI18n";
import { isTauriEnvironment } from "../../types/filesystem";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AiEnhanceStage } from "../../hooks/useAIAnalyze";
import { useAppStore } from "../../store/appStore";
import {
  flushActiveEditorPendingChanges,
  getActiveEditorView,
} from "../../utils/editorSelectionBridge";

interface ToolbarProps {
  fileName: string;
  folderName?: string;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  onAskVault?: () => void;
  isAskVaultOpen?: boolean;
  isAnalyzing: boolean;
  aiEnhanceStage?: AiEnhanceStage | null;
  isSaving: boolean;
  isPublishing?: boolean;
  isSidebarOpen: boolean;
  onMenuClick: () => void;
  onToggleTheme: () => void;
  themeMode: ThemeMode;
  draftTitle?: string;
  onSaveDraftCopy?: () => void;
  onPublish?: () => void;
  onExportPdf?: () => void;
  onExportHtml?: () => void;
  onShareLongImage?: () => void;
  isPreviewOnlyFile?: boolean;
  onOpenTaskCalendar?: () => void;
  taskCalendarOpen?: boolean;
  onOpenTrash?: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = React.memo(
  ({
    fileName,
    folderName,
    viewMode,
    onViewModeChange,
    onAskVault,
    isAskVaultOpen = false,
    isAnalyzing,
    aiEnhanceStage = null,
    isSaving,
    isPublishing = false,
    isSidebarOpen,
    onMenuClick,
    onToggleTheme,
    themeMode,
    onPublish,
    draftTitle,
    onSaveDraftCopy,
    onExportPdf,
    onExportHtml,
    onShareLongImage,
    isPreviewOnlyFile = false,
    onOpenTaskCalendar,
    taskCalendarOpen = false,
    onOpenTrash,
  }) => {
    const { t } = useI18n();
    const updateSettings = useAppStore((state) => state.updateSettings);
    const toggleWritingMode = (mode: "focusMode") => {
      updateSettings({ [mode]: !useAppStore.getState().settings[mode] });
      getActiveEditorView()?.focus();
    };
    const [historyTarget, setHistoryTarget] = useState<HistoryTarget | null>(
      null,
    );
    const openHistory = () => {
      flushActiveEditorPendingChanges();
      const session = selectDocumentSession(useAppStore.getState());
      if (
        !session?.path ||
        session.content === undefined ||
        session.savedContent === undefined ||
        isExcalidrawWorkspaceFile(session.path, session.content)
      ) {
        useAppStore
          .getState()
          .showNotification(t("history_unavailable"), "info");
        return;
      }
      setHistoryTarget({
        ...session,
        path: session.path,
        content: session.content,
        savedContent: session.savedContent,
      });
    };
    const [guideOpen, setGuideOpen] = useState(false);
    const [isMenuOpen, setIsMenuOpen] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);
    const menuTriggerRef = useRef<HTMLButtonElement>(null);
    const isExporting = useSyncExternalStore(
      subscribeExportInFlight,
      getExportInFlight,
      getExportInFlight,
    );
    const documentDisabled = isPreviewOnlyFile || !fileName;
    const writingDisabled = documentDisabled || viewMode !== ViewMode.LIVE;
    const exportDisabled = documentDisabled || isExporting;
    const displayFileName = fileName.replace(/\.md$/i, "");
    const themeActionLabel = t(
      themeMode === "dark" ? "toolbar_switchToLight" : "toolbar_switchToDark",
    );

    useEffect(() => {
      if (!isMenuOpen) return;
      const getMenuItems = () =>
        Array.from(
          menuRef.current?.querySelectorAll<HTMLButtonElement>(
            '[role="menuitem"]:not(:disabled)',
          ) ?? [],
        );
      getMenuItems()[0]?.focus();
      const handlePointerDown = (event: MouseEvent) => {
        if (!menuRef.current?.contains(event.target as Node))
          setIsMenuOpen(false);
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          setIsMenuOpen(false);
          menuTriggerRef.current?.focus();
        } else if (event.key === "Tab") {
          menuTriggerRef.current?.focus();
          setIsMenuOpen(false);
        } else if (
          [
            "ArrowDown",
            "ArrowUp",
            "ArrowRight",
            "ArrowLeft",
            "Home",
            "End",
          ].includes(event.key) &&
          menuRef.current?.contains(event.target as Node)
        ) {
          const items = getMenuItems();
          if (!items.length) return;
          event.preventDefault();
          const currentIndex = items.indexOf(
            document.activeElement as HTMLButtonElement,
          );
          const nextIndex =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? items.length - 1
                : (currentIndex +
                    (["ArrowDown", "ArrowRight"].includes(event.key) ? 1 : -1) +
                    items.length) %
                  items.length;
          items[nextIndex].focus();
        }
      };
      document.addEventListener("mousedown", handlePointerDown);
      document.addEventListener("keydown", handleKeyDown);
      return () => {
        document.removeEventListener("mousedown", handlePointerDown);
        document.removeEventListener("keydown", handleKeyDown);
      };
    }, [isMenuOpen]);

    const runMenuAction = (action: () => void) => {
      setIsMenuOpen(false);
      menuTriggerRef.current?.focus();
      action();
    };

    return (
      <div className="app-toolbar ui-scaled" data-tauri-drag-region>
        <div
          className="app-toolbar-document"
          onMouseDown={(event) => {
            if (
              event.button !== 0 ||
              !/Mac/.test(navigator.platform ?? "") ||
              !isTauriEnvironment()
            )
              return;
            const target = event.target as HTMLElement;
            if (
              target.closest(
                'button, input, textarea, select, a, [role="button"]',
              )
            )
              return;
            void getCurrentWindow().startDragging();
          }}
        >
          <button
            type="button"
            onClick={onMenuClick}
            className="app-toolbar-icon"
            data-tauri-drag-region="false"
            title={t(
              isSidebarOpen ? "toolbar_hideSidebar" : "toolbar_showSidebar",
            )}
            aria-label={t(
              isSidebarOpen ? "toolbar_hideSidebar" : "toolbar_showSidebar",
            )}
            aria-expanded={isSidebarOpen}
          >
            <PanelLeft size={14} aria-hidden />
          </button>
          {folderName && fileName && (
            <span className="app-toolbar-folder" title={folderName}>
              <span className="app-toolbar-folder-name">
                {draftTitle ? t("start_drafts") : folderName}
              </span>
              <span className="app-toolbar-folder-divider" aria-hidden>
                /
              </span>
            </span>
          )}
          <span className="app-toolbar-title" title={displayFileName}>
            {draftTitle || displayFileName || t("toolbar_noFileSelected")}
          </span>
          {onSaveDraftCopy && (
            <button
              type="button"
              className="draft-copy"
              onClick={onSaveDraftCopy}
            >
              {t("start_copy")}
            </button>
          )}
          {isSaving && (
            <span className="app-toolbar-saving" role="status">
              <LoaderCircle size={12} className="animate-spin" aria-hidden />
              {t("toolbar_saving")}
            </span>
          )}
        </div>
        <div className="app-toolbar-actions" data-tauri-drag-region="false">
          <ViewModeToggle
            viewMode={viewMode}
            onViewModeChange={onViewModeChange}
            previewOnly={isPreviewOnlyFile}
          />
          <div className="app-toolbar-group app-toolbar-ai-actions">
            {onAskVault && (
              <button
                type="button"
                onClick={onAskVault}
                disabled={isPreviewOnlyFile}
                aria-label={t("askVault_title")}
                aria-pressed={isAskVaultOpen}
                aria-busy={isAnalyzing}
                title={t("askVault_title")}
                className={`app-toolbar-assistant ${isAskVaultOpen ? "is-active" : ""}`}
              >
                {isAnalyzing ? (
                  <LoaderCircle
                    size={14}
                    className="animate-spin"
                    aria-hidden
                  />
                ) : (
                  <Lightbulb size={14} aria-hidden />
                )}
                <span>{t("askVault_short")}</span>
              </button>
            )}
            {isAnalyzing && aiEnhanceStage && (
              <span role="status" className="sr-only">
                {t(
                  aiEnhanceStage === "preparing"
                    ? "ai_progressPreparing"
                    : aiEnhanceStage === "analyzing"
                      ? "ai_progressAnalyzing"
                      : "ai_progressReviewing",
                )}
              </span>
            )}
          </div>
          <div className="app-toolbar-group app-toolbar-document-actions">
            {onPublish && (
              <button
                type="button"
                onClick={onPublish}
                disabled={isPublishing || documentDisabled}
                className="app-toolbar-publish"
                title={t(
                  isPublishing ? "toolbar_publishing" : "toolbar_publish",
                )}
                aria-label={t(
                  isPublishing ? "toolbar_publishing" : "toolbar_publish",
                )}
              >
                {isPublishing ? (
                  <LoaderCircle
                    size={14}
                    className="animate-spin"
                    aria-hidden
                  />
                ) : (
                  <>
                    <Upload size={14} aria-hidden />
                    <span>{t("toolbar_publish")}</span>
                  </>
                )}
              </button>
            )}
            <div className="app-toolbar-menu-anchor" ref={menuRef}>
              <button
                ref={menuTriggerRef}
                type="button"
                onClick={() => setIsMenuOpen((open) => !open)}
                className="app-toolbar-icon"
                title={t("toolbar_more")}
                aria-label={t("toolbar_more")}
                aria-expanded={isMenuOpen}
                aria-haspopup="menu"
              >
                <MoreHorizontal size={14} aria-hidden />
              </button>
              {isMenuOpen && (
                <div
                  role="menu"
                  aria-orientation="vertical"
                  aria-label={t("toolbar_more")}
                  className="app-toolbar-menu"
                >
                  {onExportPdf && (
                    <button
                      type="button"
                      role="menuitem"
                      title={t("toolbar_exportPdf")}
                      aria-label={t("toolbar_exportPdf")}
                      disabled={exportDisabled}
                      onClick={() => runMenuAction(onExportPdf)}
                    >
                      <Download size={14} aria-hidden />
                      <span>{t("toolbar_exportPdf")}</span>
                    </button>
                  )}
                  {onExportHtml && (
                    <button
                      type="button"
                      role="menuitem"
                      title={t("toolbar_exportHtml")}
                      aria-label={t("toolbar_exportHtml")}
                      disabled={exportDisabled}
                      onClick={() => runMenuAction(onExportHtml)}
                    >
                      <FileText size={14} aria-hidden />
                      <span>{t("toolbar_exportHtml")}</span>
                    </button>
                  )}
                  {onShareLongImage && (
                    <button
                      type="button"
                      role="menuitem"
                      title={t("toolbar_shareLongImage")}
                      aria-label={t("toolbar_shareLongImage")}
                      disabled={documentDisabled}
                      onClick={() => runMenuAction(onShareLongImage)}
                    >
                      <Image size={14} aria-hidden />
                      <span>{t("toolbar_shareLongImage")}</span>
                    </button>
                  )}
                  {isTauriEnvironment() &&
                    !documentDisabled &&
                    isMarkdownFile(fileName) && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => runMenuAction(openHistory)}
                      >
                        <History size={14} aria-hidden />
                        <span>{t("history_title")}</span>
                      </button>
                    )}
                  <div className="toolbar-separator" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(onToggleTheme)}
                    title={themeActionLabel}
                  >
                    {themeMode === "dark" ? (
                      <Sun size={14} />
                    ) : (
                      <Moon size={14} />
                    )}
                    {themeActionLabel}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label={t("settings_focusMode")}
                    disabled={writingDisabled}
                    onClick={() =>
                      runMenuAction(() => toggleWritingMode("focusMode"))
                    }
                    title={t("settings_focusMode")}
                  >
                    <Focus size={14} />
                    {t("settings_focusMode")}
                    <small className="ml-auto">F8</small>
                  </button>
                  {onOpenTaskCalendar && (
                    <button
                      type="button"
                      data-task-calendar-trigger
                      role="menuitem"
                      aria-expanded={taskCalendarOpen}
                      onClick={() => runMenuAction(onOpenTaskCalendar)}
                      title={t("tasks_button")}
                    >
                      <CalendarDays size={14} />
                      {t("tasks_button")}
                    </button>
                  )}
                  {onOpenTrash && (
                    <button
                      type="button"
                      role="menuitem"
                      title={t("toolbar_trash")}
                      aria-label={t("toolbar_trash")}
                      onClick={() => runMenuAction(onOpenTrash)}
                    >
                      <Trash2 size={14} aria-hidden />
                      <span>{t("toolbar_trash")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => runMenuAction(() => setGuideOpen(true))}
                  >
                    <CircleHelp size={14} aria-hidden />
                    {t("writing_help")}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
        {guideOpen && (
          <FeatureGuide
            initial="start"
            onClose={() => {
              setGuideOpen(false);
              menuTriggerRef.current?.focus();
            }}
          />
        )}
        {historyTarget && (
          <LocalHistoryDialog
            origin={historyTarget}
            onClose={() => setHistoryTarget(null)}
          />
        )}
      </div>
    );
  },
);
