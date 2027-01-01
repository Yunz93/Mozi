import { useShallow } from "zustand/react/shallow";
import { useCallback, useRef, useState } from "react";

type ExportFlightListener = () => void;
let exportInFlight = false;
const exportFlightListeners = new Set<ExportFlightListener>();

export function getExportInFlight(): boolean {
  return exportInFlight;
}

export function subscribeExportInFlight(
  listener: ExportFlightListener,
): () => void {
  exportFlightListeners.add(listener);
  return () => {
    exportFlightListeners.delete(listener);
  };
}

function setExportInFlight(next: boolean): void {
  if (exportInFlight === next) return;
  exportInFlight = next;
  exportFlightListeners.forEach((listener) => listener());
}
import { useAppStore } from "../store/appStore";
import { flushActiveEditorPendingChanges } from "../utils/editorSelectionBridge";
import { exportToHtml, downloadHtml, exportToPdf } from "../utils/export";
import type { LongImageSharePayload } from "../components/share/longImageSharePayload";
import {
  buildCodeExportFontFamily,
  buildPreviewExportFontFamily,
} from "../utils/fontSettings";
import { getFileSystem } from "../types/filesystem";
import { t } from "../utils/i18n";
import {
  getScaledCodeFontSize,
  getScaledEditorFontSize,
} from "../utils/uiFontSize";
import {
  classifyExportError,
  EXPORT_ERROR_I18N_KEYS,
} from "../utils/export/exportErrors";
import type { ShikiHighlighter } from "../hooks/useShikiHighlighter";
import { findFileInTree } from "../utils/fileTree";
import {
  isExcalidrawWorkspaceFile,
  isMarkdownFile,
  stripMarkdownExtension,
  isPreviewOnlyFile,
} from "../utils/fileTypes";

function isNonMarkdownExportFile(
  name: string,
  content?: string | null,
): boolean {
  return isPreviewOnlyFile(name) || isExcalidrawWorkspaceFile(name, content);
}

/**
 * Encapsulates export actions (PDF + long-image share payload).
 * Publish actions live in usePublishActions.
 */
export function useExportActions(highlighter?: ShikiHighlighter | null) {
  const { settings, showNotification } = useAppStore(
    useShallow((state) => ({
      settings: state.settings,
      showNotification: state.showNotification,
    })),
  );
  const exportInFlightRef = useRef(false);
  const [isExporting, setIsExporting] = useState(false);

  const beginExport = useCallback((): boolean => {
    if (exportInFlightRef.current) {
      showNotification(t(settings.language, "export_exporting"), "info");
      return false;
    }
    exportInFlightRef.current = true;
    setExportInFlight(true);
    setIsExporting(true);
    return true;
  }, [settings.language, showNotification]);

  const endExport = useCallback(() => {
    exportInFlightRef.current = false;
    setExportInFlight(false);
    setIsExporting(false);
  }, []);

  const handleExportToPdf = useCallback(async () => {
    // 刷新防抖输入后读取同一份快照，避免沿用渲染时的旧正文与配置。
    flushActiveEditorPendingChanges();
    const { files, activeTabId, rootFolderPath, settings, fileContents } =
      useAppStore.getState();
    const content = activeTabId ? fileContents[activeTabId] : undefined;
    if (!activeTabId || content === undefined) {
      showNotification(
        t(settings.language, "notifications_noFileToExport"),
        "error",
      );
      return;
    }

    const activeFile = findFileInTree(files, activeTabId);
    if (!activeFile) {
      showNotification(
        t(settings.language, "notifications_noFileToExport"),
        "error",
      );
      return;
    }

    if (isNonMarkdownExportFile(activeFile.name, content)) {
      showNotification(
        t(settings.language, "notifications_exportMarkdownOnly"),
        "error",
      );
      return;
    }

    if (!beginExport()) return;

    try {
      const htmlContent = await exportToHtml(content, {
        title: stripMarkdownExtension(activeFile.name),
        theme: settings.themeMode,
        includeTOC: false,
        fontFamily: buildPreviewExportFontFamily(settings),
        codeFontFamily: buildCodeExportFontFamily(settings),
        fontSettings: settings,
        fontSize: settings.fontSize,
        codeFontSize: Math.max(12, settings.fontSize - 2),
        includeProperties: false,
        highlighter,
        markdownStylePreset: settings.markdownStylePreset,
        orderedListMode: settings.orderedListMode,
        language: settings.language,
      });
      const savedPath = await exportToPdf(
        htmlContent,
        activeFile.name,
        activeFile.path,
        {
          files,
          rootFolderPath,
        },
        {
          onScaleDegraded: () => {
            showNotification(
              t(settings.language, "notifications_exportQualityReduced"),
              "warning",
            );
          },
        },
      );
      if (savedPath !== null) {
        showNotification(
          t(settings.language, "notifications_pdfExported"),
          "success",
        );
        if (savedPath) {
          try {
            const fs = await getFileSystem();
            await fs.revealInExplorer?.(savedPath);
          } catch {
            /* best-effort */
          }
        }
      }
    } catch (error) {
      console.error("Failed to export PDF:", error);
      const kind = classifyExportError(
        error instanceof Error ? error.message : String(error),
      );
      showNotification(
        t(
          settings.language,
          kind === "generic"
            ? "notifications_exportPdfFailed"
            : EXPORT_ERROR_I18N_KEYS[kind],
        ),
        "error",
      );
    } finally {
      endExport();
    }
  }, [beginExport, endExport, highlighter, showNotification]);

  const handleExportToHtml = useCallback(async () => {
    flushActiveEditorPendingChanges();
    const { files, activeTabId, rootFolderPath, settings, fileContents } =
      useAppStore.getState();
    const content = activeTabId ? fileContents[activeTabId] : undefined;
    if (!activeTabId || content === undefined) {
      showNotification(
        t(settings.language, "notifications_noFileToExport"),
        "error",
      );
      return;
    }

    const activeFile = findFileInTree(files, activeTabId);
    if (!activeFile) {
      showNotification(
        t(settings.language, "notifications_noFileToExport"),
        "error",
      );
      return;
    }

    if (
      isNonMarkdownExportFile(activeFile.name, content) ||
      !isMarkdownFile(activeFile.name)
    ) {
      showNotification(
        t(settings.language, "notifications_exportMarkdownOnly"),
        "error",
      );
      return;
    }

    if (!beginExport()) return;

    try {
      const htmlContent = await exportToHtml(content, {
        title: stripMarkdownExtension(activeFile.name),
        theme: settings.themeMode,
        includeTOC: false,
        fontFamily: buildPreviewExportFontFamily(settings),
        codeFontFamily: buildCodeExportFontFamily(settings),
        fontSettings: settings,
        fontSize: settings.fontSize,
        codeFontSize: Math.max(12, settings.fontSize - 2),
        includeProperties: false,
        highlighter,
        markdownStylePreset: settings.markdownStylePreset,
        orderedListMode: settings.orderedListMode,
        language: settings.language,
      });
      const filename =
        stripMarkdownExtension(activeFile.name) || "export";
      const savedPath = await downloadHtml(
        htmlContent,
        filename,
        activeFile.path,
        {
          files,
          rootFolderPath,
        },
      );
      if (savedPath !== null) {
        showNotification(
          t(settings.language, "notifications_htmlExported"),
          "success",
        );
        if (savedPath) {
          try {
            const fs = await getFileSystem();
            await fs.revealInExplorer?.(savedPath);
          } catch {
            /* best-effort */
          }
        }
      }
    } catch (error) {
      console.error("Failed to export HTML:", error);
      const kind = classifyExportError(
        error instanceof Error ? error.message : String(error),
      );
      showNotification(
        t(
          settings.language,
          kind === "generic"
            ? "notifications_exportHtmlFailed"
            : EXPORT_ERROR_I18N_KEYS[kind],
        ),
        "error",
      );
    } finally {
      endExport();
    }
  }, [beginExport, endExport, highlighter, showNotification]);

  const buildLongImageSharePayload =
    useCallback(async (): Promise<LongImageSharePayload | null> => {
      flushActiveEditorPendingChanges();
      const { files, activeTabId, settings, fileContents } =
        useAppStore.getState();
      const content = activeTabId ? fileContents[activeTabId] : undefined;
      if (!activeTabId || content === undefined) {
        showNotification(
          t(settings.language, "notifications_noFileToExport"),
          "error",
        );
        return null;
      }

      const activeFile = findFileInTree(files, activeTabId);
      if (!activeFile || isNonMarkdownExportFile(activeFile.name, content)) {
        showNotification(
          t(settings.language, "notifications_exportMarkdownOnly"),
          "error",
        );
        return null;
      }

      if (!beginExport()) return null;

      try {
        const htmlContent = await exportToHtml(content, {
          title: stripMarkdownExtension(activeFile.name),
          theme: settings.themeMode,
          includeTOC: false,
          fontFamily: buildPreviewExportFontFamily(settings),
          codeFontFamily: buildCodeExportFontFamily(settings),
          fontSettings: settings,
          fontSize: getScaledEditorFontSize(
            settings.fontSize,
            settings.uiFontSize,
          ),
          codeFontSize: getScaledCodeFontSize(
            settings.fontSize,
            settings.uiFontSize,
          ),
          includeProperties: false,
          highlighter,
          markdownStylePreset: settings.markdownStylePreset,
          orderedListMode: settings.orderedListMode,
          language: settings.language,
        });

        return {
          html: htmlContent,
          filenameBase: stripMarkdownExtension(activeFile.name),
          sourceFilePath: activeFile.path,
        };
      } finally {
        endExport();
      }
    }, [beginExport, endExport, highlighter, showNotification]);

  return {
    handleExportToPdf,
    handleExportToHtml,
    buildLongImageSharePayload,
    isExporting,
  };
}
