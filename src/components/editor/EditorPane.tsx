/**
 * EditorPane - 简化重构版
 *
 * 使用新提取的 hooks：
 * - useCodeMirror: 编辑器核心
 * - useWikiLinks: WikiLink 自动补全和预览
 * - useImagePaste: 图片粘贴
 * - useScrollSync: 滚动同步
 */

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useAppStore, selectContent } from "../../store/appStore";
import {
  getPaneLayoutMetrics,
  scalePaneLayoutMetrics,
  type PaneDensity,
} from "./paneLayout";
import {
  clearActiveEditorFlush,
  clearActiveEditorView,
  registerActiveEditorFlush,
  registerActiveEditorView,
} from "../../utils/editorSelectionBridge";
import { EditorView } from "@codemirror/view";
import {
  getResolvedCodeFontFamily,
  getResolvedEditorFontFamily,
  getResolvedPreviewFontFamily,
} from "../../utils/fontSettings";
import {
  getScaledCodeFontSize,
  getScaledEditorFontSize,
  getUiFontScale,
} from "../../utils/uiFontSize";
import { useFileSystem } from "../../hooks/useFileSystem";
import { useFileOperations } from "../../hooks/useFileOperations";
import { openExternalUrl } from "../../utils/externalLinks";
import { hasUriScheme } from "./preview/previewMedia";
import {
  useCodeMirror,
  useWikiLinks,
  useImagePaste,
  useScrollSync,
  useWikiLinkNavigation,
} from "./hooks";
import type { CodeMirrorContentChangeMeta } from "./hooks/useCodeMirror";
import { useDrawingEmbedRevision } from "./hooks/useDrawingEmbedRevision";
import type { WikiLinkPreviewData } from "./hooks";
import { throttle } from "../../utils/throttle";
import { decodeUserFacingPath } from "../../utils/pathHelpers";
import { useI18n } from "../../hooks/useI18n";
import type { ShikiHighlighter } from "../../hooks/useShikiHighlighter";
import { uploadImageToHosting } from "../../services/imageHostingService";
import { readFile as tauriReadFile } from "@tauri-apps/plugin-fs";
import {
  createAttachmentResolverContext,
  resolveAttachmentTarget,
} from "../../utils/attachmentResolver";
import { buildWikiPreviewMarkup } from "../../utils/wikiPreviewMarkup";
import {
  cancelPendingLivePreviewReveals,
  posAtClientPoint,
} from "./livePreview/shared";
import { copyOriginalImage } from "./livePreview/copyOriginalImage";
import { canLookup, lookupSelection } from "../ai/selectionRequest";
import { LiveCopyMenu } from "./LiveCopyMenu";
import {
  localAttachmentLinkPath,
  openLocalAttachment,
} from "./livePreview/attachments";
import { LiveSourceToggle } from "./LiveSourceToggle";
import { ImagePropertiesDialog } from "./ImagePropertiesDialog";
import { isPreviewVisibleMode } from "../../utils/viewMode";
import {
  findLocalImageAtPos,
  findWikiLinkNearPosition,
  isLivePreviewWidgetsEnabled,
  isPreviewModifierKey,
  isPreviewModifierPressed,
  shouldShowLiveSourceToggle,
  relocateImageMarkdown,
  isRemoteUrl,
  type LocalImageMatch,
} from "./editorPaneHelpers";
import { buildHostedImageFilename } from "../../utils/imageHostingFilename";

interface EditorPaneProps {
  placeholder?: string;
  onContentChange?: (
    content: string,
    meta?: CodeMirrorContentChangeMeta,
  ) => void;
  onScroll?: (percentage: number) => void;
  onGenerateWikiFromSelection?: (selection: {
    text: string;
    from: number;
    to: number;
  }) => Promise<string | null>;
  highlighter?: ShikiHighlighter | null;
  density?: PaneDensity;
}

export interface EditorPaneHandle {
  cancelScrollSync: () => void;
  syncScrollTo: (percentage: number, options?: { immediate?: boolean }) => void;
  scrollToTop: () => void;
}

const EDITOR_LINE_HEIGHT = 1.95;

// Preview modifier / local-image / wiki caret helpers live in `editorPaneHelpers.ts`.

interface HoverPreviewState {
  preview: WikiLinkPreviewData;
  x: number;
  y: number;
  target: string;
}

export const EditorPane = forwardRef<EditorPaneHandle, EditorPaneProps>(
  (
    {
      placeholder,
      onContentChange,
      onScroll,
      onGenerateWikiFromSelection,
      highlighter,
      density = "comfortable" as PaneDensity,
    },
    ref,
  ) => {
    const { language, t } = useI18n();
    const content = useAppStore(selectContent);
    const setContent = useAppStore((state) => state.setContent);
    const setContentForFile = useAppStore((state) => state.setContentForFile);
    const settings = useAppStore((state) => state.settings);
    const isSaving = useAppStore((state) => state.isSaving);
    const activeTabId = useAppStore((state) => state.activeTabId);
    const viewMode = useAppStore((state) => state.viewMode);
    const liveSourceMarkdown = useAppStore((state) => state.liveSourceMarkdown);
    const toggleLiveSourceMarkdown = useAppStore(
      (state) => state.toggleLiveSourceMarkdown,
    );
    const currentFilePath = useAppStore((state) => state.currentFilePath);
    const requestedLiveWidgets = isLivePreviewWidgetsEnabled(
      viewMode,
      liveSourceMarkdown,
    );
    const editorLiveWidgetsRef = useRef({
      documentKey: activeTabId,
      enabled: requestedLiveWidgets,
    });
    // 阅读时保留隐藏编辑器的配置，避免无效的卸载、重装及滚动位置读取触发全局重排。
    if (
      !isPreviewVisibleMode(viewMode) ||
      editorLiveWidgetsRef.current.documentKey !== activeTabId
    ) {
      editorLiveWidgetsRef.current = {
        documentKey: activeTabId,
        enabled: requestedLiveWidgets,
      };
    }
    const liveWidgetsOn = editorLiveWidgetsRef.current.enabled;
    const showLiveSourceToggle = shouldShowLiveSourceToggle(
      viewMode,
      currentFilePath,
    );
    const rootFolderPath = useAppStore((state) => state.rootFolderPath);
    const showNotification = useAppStore((state) => state.showNotification);
    const files = useAppStore((state) => state.files);
    const fileContents = useAppStore((state) => state.fileContents);
    const drawingEmbedRevision = useDrawingEmbedRevision(
      liveWidgetsOn && content.includes("![["),
    );
    const resolvedPlaceholder = placeholder ?? t("editor_placeholder");

    const editorFontFamily = useMemo(
      () =>
        getResolvedEditorFontFamily({
          editorFontFamily: settings.editorFontFamily,
        }),
      [settings.editorFontFamily],
    );
    const previewFontFamily = useMemo(
      () =>
        getResolvedPreviewFontFamily({
          previewFontFamily: settings.previewFontFamily,
        }),
      [settings.previewFontFamily],
    );
    const codeFontFamily = useMemo(
      () =>
        getResolvedCodeFontFamily({ codeFontFamily: settings.codeFontFamily }),
      [settings.codeFontFamily],
    );
    const { writeBinaryFile, refreshFileTree, readFile } = useFileSystem();
    const { handleFileSelect } = useFileOperations();
    const wikiNavigation = useWikiLinkNavigation({
      content,
      currentFilePath,
      rootFolderPath,
      files,
      activeTabId,
      isMarkdownPreview: true,
      showNotification,
      handleFileSelect,
    });
    const wikiNavigationRef = useRef(wikiNavigation);
    wikiNavigationRef.current = wikiNavigation;
    const filesRef = useRef(files);
    filesRef.current = files;
    const fileContentsRef = useRef(fileContents);
    fileContentsRef.current = fileContents;
    const readFileRef = useRef(readFile);
    readFileRef.current = readFile;

    const editorRootRef = useRef<HTMLDivElement>(null);
    const layoutRef = useRef<HTMLDivElement>(null);
    const lastResetTabIdRef = useRef<string | null>(null);

    // Pane layout state
    const [paneWidth, setPaneWidth] = useState(0);
    const [liveGutter, setLiveGutter] = useState(0);
    const uiFontScale = getUiFontScale(settings.uiFontSize);
    const scaledEditorFontSize = getScaledEditorFontSize(
      settings.fontSize,
      settings.uiFontSize,
    );
    const scaledCodeFontSize = getScaledCodeFontSize(
      settings.fontSize,
      settings.uiFontSize,
    );
    const layoutMetrics = useMemo(
      () =>
        scalePaneLayoutMetrics(
          getPaneLayoutMetrics(paneWidth - liveGutter, density),
          uiFontScale,
        ),
      [paneWidth, liveGutter, density, uiFontScale],
    );
    const [selectionMenu, setSelectionMenu] = useState<{
      x: number;
      y: number;
      from: number;
      to: number;
      text: string;
    } | null>(null);
    const [isGeneratingWiki, setIsGeneratingWiki] = useState(false);
    const [imageMenu, setImageMenu] = useState<{
      x: number;
      y: number;
      image: HTMLImageElement | null;
      match: LocalImageMatch;
    } | null>(null);
    const [isUploadingSingle, setIsUploadingSingle] = useState(false);
    const [imageProperties, setImageProperties] = useState<{
      match: LocalImageMatch;
      original: string;
      tabId: string | null;
    } | null>(null);

    // Completion trigger ref
    const completionStartFrameRef = useRef<number | null>(null);
    const closeSelectionMenu = useCallback(() => {
      setSelectionMenu(null);
    }, []);

    // Content change handler
    const updateContent = useCallback(
      (nextContent: string, meta?: CodeMirrorContentChangeMeta) => {
        if (onContentChange) {
          onContentChange(nextContent, meta);
          return;
        }

        if (!activeTabId) {
          setContent(nextContent, meta?.skipHistory);
          return;
        }

        setContentForFile(activeTabId, nextContent, meta?.skipHistory);
      },
      [activeTabId, onContentChange, setContent, setContentForFile],
    );

    // WikiLinks hook
    const wikiLinks = useWikiLinks({
      content,
      currentFilePath,
      rootFolderPath,
      files,
      fileContents,
      highlighter,
      markdownStylePreset: settings.markdownStylePreset,
      themeMode: settings.themeMode as "light" | "dark",
      readFile,
    });

    // Image paste hook
    const { handlePastedImage } = useImagePaste({
      rootFolderPath,
      currentFilePath,
      resourceFolder: settings.resourceFolder,
      attachmentLocation: settings.attachmentLocation,
      attachmentPasteFormat: settings.attachmentPasteFormat,
      writeBinaryFile,
      refreshFileTree,
      showNotification,
    });

    // Scroll sync hook
    const scrollSync = useScrollSync({ onScroll });

    const closeImageMenu = useCallback(() => setImageMenu(null), []);

    const handleSelectionContextMenu = useCallback(
      (event: MouseEvent, view: EditorView) => {
        const imageWidget =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>("[data-mp-image-length]")
            : null;
        const clickPos = imageWidget
          ? view.posAtDOM(imageWidget)
          : posAtClientPoint(view, event.clientX, event.clientY);
        const selection = view.state.selection.main;

        if (clickPos != null) {
          const image = imageWidget?.querySelector("img") ?? null;
          // 只解析当前图片对应的源码，避免命中紧邻的上一张图片。
          const range = imageWidget
            ? {
                from: clickPos,
                text: view.state.doc.sliceString(
                  clickPos,
                  clickPos + Number(imageWidget.dataset.mpImageLength),
                ),
              }
            : view.state.doc.lineAt(clickPos);
          const imgMatch = findLocalImageAtPos(
            range.from,
            range.text,
            clickPos,
            true,
          );
          if (imgMatch) {
            event.preventDefault();
            if (image) cancelPendingLivePreviewReveals();
            closeSelectionMenu();
            setImageMenu({
              x: Math.max(8, Math.min(event.clientX, window.innerWidth - 260)),
              y: Math.max(
                8,
                Math.min(
                  event.clientY,
                  window.innerHeight - (image ? 180 : 150),
                ),
              ),
              image,
              match: imgMatch,
            });
            return true;
          }
        }

        setImageMenu(null);

        if (!selection.empty) {
          if (
            clickPos != null &&
            clickPos >= selection.from &&
            clickPos <= selection.to
          ) {
            const selectedText = view.state
              .sliceDoc(selection.from, selection.to)
              .trim();
            if (selectedText) {
              event.preventDefault();
              setSelectionMenu({
                x: Math.max(
                  8,
                  Math.min(event.clientX, window.innerWidth - 232),
                ),
                y: Math.max(
                  8,
                  Math.min(event.clientY, window.innerHeight - 110),
                ),
                from: selection.from,
                to: selection.to,
                text: selectedText,
              });
              return true;
            }
          }
        }

        closeSelectionMenu();
        return false;
      },
      [closeSelectionMenu],
    );

    const openAttachment = useCallback(
      (target: string) => {
        if (!liveWidgetsOn) return false;
        const path = localAttachmentLinkPath(target);
        if (!path) return false;
        void openLocalAttachment(
          { files, rootFolderPath, sourceFilePath: currentFilePath },
          path,
        ).catch(() =>
          showNotification(t("editor_openAttachmentFailed"), "error"),
        );
        return true;
      },
      [
        currentFilePath,
        files,
        liveWidgetsOn,
        rootFolderPath,
        showNotification,
        t,
      ],
    );

    // CodeMirror hook
    const livePreviewContext = useMemo(
      () => ({
        sourceFilePath: currentFilePath,
        rootFolderPath,
        files,
        drawingEmbedRevision,
        themeMode: settings.themeMode as "light" | "dark",
        language,
        markdownStylePreset: settings.markdownStylePreset,
        highlighter: highlighter ?? null,
        onOpenWiki: (wikiTarget: string) => {
          if (openAttachment(wikiTarget)) return;
          void wikiNavigationRef.current.navigateToWikilink(wikiTarget);
        },
        onOpenLink: async (href: string) => {
          const trimmed = href.trim();
          if (!trimmed) return;
          if (openAttachment(trimmed)) return;
          if (hasUriScheme(trimmed) || trimmed.startsWith("//")) {
            await openExternalUrl(trimmed);
            return;
          }
          void wikiNavigationRef.current.navigateToWikilink(
            trimmed.replace(/^\.\//, "").replace(/\.md$/i, ""),
          );
        },
        getFileContent: async (filePath: string) => {
          const byPath = filesRef.current.find((f) => f.path === filePath);
          if (byPath && fileContentsRef.current[byPath.id] != null) {
            return fileContentsRef.current[byPath.id] ?? null;
          }
          try {
            const file = byPath ?? {
              id: filePath,
              name: filePath.split(/[\\/]/).pop() || filePath,
              path: filePath,
              type: "file" as const,
            };
            return await readFileRef.current(file);
          } catch {
            return null;
          }
        },
      }),
      [
        currentFilePath,
        rootFolderPath,
        files,
        openAttachment,
        drawingEmbedRevision,
        settings.themeMode,
        language,
        settings.markdownStylePreset,
        highlighter,
      ],
    );
    const codeMirror = useCodeMirror({
      content,
      documentKey: activeTabId,
      placeholder: resolvedPlaceholder,
      wordWrap: settings.wordWrap,
      orderedListMode: settings.orderedListMode,
      themeMode: settings.themeMode as "light" | "dark",
      livePreviewEnabled: liveWidgetsOn,
      livePreviewContext,
      autoPairBrackets: settings.autoPairBrackets,
      autoPairMarkdown: settings.autoPairMarkdown,
      showLineNumbers: settings.showLineNumbers,
      // Live Preview renders fenced code as source lines; fold gutters there
      // only collapse raw fences and are more noise than help.
      enableFolding: settings.enableFolding && !liveWidgetsOn,
      tabSize: settings.tabSize,
      useTabs: settings.useTabs,
      showIndentationGuides: settings.showIndentationGuides,
      spellcheck: settings.spellcheck,
      focusMode: settings.focusMode,
      inlineSmartTab: settings.inlineSmartTab,
      smartPunctuation: settings.smartPunctuation,
      convertHtmlOnPaste: settings.convertHtmlOnPaste,
      onChange: updateContent,
      onScroll: scrollSync.handleScroll,
      completionSource: wikiLinks.completionSource,
      onPasteImage: handlePastedImage,
      onWikiLinkStart: () => {
        if (completionStartFrameRef.current !== null) {
          cancelAnimationFrame(completionStartFrameRef.current);
        }
        completionStartFrameRef.current = requestAnimationFrame(() => {
          completionStartFrameRef.current = null;
          // Trigger completion
        });
      },
      onContextMenu: handleSelectionContextMenu,
    });

    const editorRef = codeMirror.editorRef;
    const setEditorContainer = useCallback(
      (element: HTMLDivElement | null) => {
        editorRootRef.current = element;
        editorRef(element);
      },
      [editorRef],
    );

    const handleGenerateWikiClick = useCallback(async () => {
      const menuState = selectionMenu;
      const view = codeMirror.view;
      if (!menuState || !view || !onGenerateWikiFromSelection) {
        return;
      }

      const sourceDoc = view.state.doc;
      const sourceSelection = view.state.selection;
      if (
        sourceDoc.sliceString(menuState.from, menuState.to).trim() !==
        menuState.text.trim()
      ) {
        closeSelectionMenu();
        showNotification(t("notifications_wikiSourceChanged"), "warning");
        return;
      }
      const source = useAppStore.getState();
      let contextChanged = false;
      const unsubscribe = useAppStore.subscribe((state) => {
        if (
          state.activeTabId !== source.activeTabId ||
          state.rootFolderPath !== source.rootFolderPath
        ) {
          contextChanged = true;
        }
      });
      setIsGeneratingWiki(true);
      try {
        const replacement = await onGenerateWikiFromSelection({
          text: menuState.text,
          from: menuState.from,
          to: menuState.to,
        });

        if (!replacement) {
          return;
        }

        if (
          contextChanged ||
          !view.dom.isConnected ||
          view.state.doc !== sourceDoc
        ) {
          showNotification(t("notifications_wikiSourceChanged"), "warning");
          return;
        }

        view.dispatch({
          changes: {
            from: menuState.from,
            to: menuState.to,
            insert: replacement,
          },
          // 生成期间用户可能只移动了光标，正文未变也不能覆盖新的选区。
          ...(view.state.selection.eq(sourceSelection)
            ? { selection: { anchor: menuState.from + replacement.length } }
            : {}),
        });
        closeSelectionMenu();
      } finally {
        unsubscribe();
        setIsGeneratingWiki(false);
      }
    }, [
      closeSelectionMenu,
      codeMirror.view,
      onGenerateWikiFromSelection,
      selectionMenu,
      showNotification,
      t,
    ]);

    const handleCopyOriginal = async () => {
      if (!imageMenu?.image) return;
      closeImageMenu();
      try {
        await copyOriginalImage(imageMenu.image);
        showNotification(t("editor_copiedCode"), "success");
      } catch {
        showNotification(t("editor_copyFailed"), "error");
      }
    };

    const handleUploadLocalImage = useCallback(async () => {
      const menu = imageMenu;
      const view = codeMirror.view;
      if (!menu || !view) return;

      const { match } = menu;
      closeImageMenu();

      const startedTabId = useAppStore.getState().activeTabId;
      const sourceDoc = view.state.doc;
      const sourceSelection = view.state.selection;
      const originalMarkdown = view.state.doc.sliceString(match.from, match.to);

      const currentSettings = useAppStore.getState().settings;
      if (
        !currentSettings.imageHosting?.provider ||
        currentSettings.imageHosting.provider === "none"
      ) {
        showNotification(t("notifications_imageHostingNotConfigured"), "error");
        return;
      }

      setIsUploadingSingle(true);

      try {
        const attachmentContext = createAttachmentResolverContext(
          files,
          rootFolderPath,
          currentFilePath,
        );
        const resolved = await resolveAttachmentTarget(
          attachmentContext,
          match.src.trim(),
        );

        if (!resolved) {
          showNotification(
            t("notifications_imageFileNotFound", {
              path: decodeUserFacingPath(match.src),
            }),
            "error",
          );
          return;
        }

        const { path: resolvedPath, name: resolvedName } = resolved;
        const data = await tauriReadFile(resolvedPath);
        const originalName =
          resolvedName || match.src.split(/[/\\]/).pop() || "image.png";
        const filename = await buildHostedImageFilename(
          originalName,
          data.buffer as ArrayBuffer,
        );
        const result = await uploadImageToHosting(
          data.buffer as ArrayBuffer,
          filename,
          currentSettings,
        );

        const currentTabId = useAppStore.getState().activeTabId;
        if (currentTabId !== startedTabId) {
          showNotification(t("notifications_imageUploaded"), "success");
          return;
        }

        const currentDoc = view.state.doc.toString();
        const relocated = relocateImageMarkdown(
          currentDoc,
          originalMarkdown,
          match.from,
        );
        if (relocated < 0) {
          showNotification(t("notifications_imageMarkdownNotFound"), "warning");
          return;
        }

        const replacement = `![${match.alt}](${result.url})`;
        view.dispatch({
          changes: {
            from: relocated,
            to: relocated + originalMarkdown.length,
            insert: replacement,
          },
          ...(view.state.doc === sourceDoc &&
          view.state.selection.eq(sourceSelection)
            ? { selection: { anchor: relocated + replacement.length } }
            : {}),
        });
        showNotification(t("notifications_imageUploaded"), "success");
      } catch (err) {
        console.error("Single image upload failed:", err);
        const detail = err instanceof Error ? err.message : String(err);
        showNotification(
          t("notifications_imageUploadFailed", { error: detail }),
          "error",
        );
      } finally {
        setIsUploadingSingle(false);
      }
    }, [
      imageMenu,
      codeMirror.view,
      closeImageMenu,
      currentFilePath,
      rootFolderPath,
      files,
      showNotification,
      t,
    ]);

    // Register/clear editor view for selection bridge
    useEffect(() => {
      const flush = codeMirror.flushPendingContentChange;
      if (codeMirror.view) {
        registerActiveEditorView(codeMirror.view, activeTabId);
        registerActiveEditorFlush(flush);
        scrollSync.registerView(codeMirror.view);
      }
      return () => {
        if (codeMirror.view) {
          clearActiveEditorView(codeMirror.view);
          clearActiveEditorFlush(flush);
        }
        scrollSync.registerView(null);
      };
    }, [
      activeTabId,
      codeMirror.view,
      codeMirror.flushPendingContentChange,
      scrollSync,
    ]);

    // Expose imperative handle
    useImperativeHandle(
      ref,
      () => ({
        cancelScrollSync: scrollSync.cancelScrollSync,
        syncScrollTo: scrollSync.syncScrollTo,
        scrollToTop: () => {
          const view = codeMirror.view;
          if (view) {
            view.scrollDOM.scrollTo({ top: 0, behavior: "auto" });
          }
        },
      }),
      [scrollSync, codeMirror.view],
    );

    // Pane width tracking
    useLayoutEffect(() => {
      const layout = layoutRef.current;
      if (!layout) return;

      const throttledSetPaneWidth = throttle(setPaneWidth, 16);
      // 阅读模式在正文外预留滚动条，Live 在正文内。按实际占宽换算，兼容浮动滚动条。
      const scroller = liveWidgetsOn ? codeMirror.view?.scrollDOM : null;
      const measureGutter = () =>
        setLiveGutter(
          scroller ? scroller.offsetWidth - scroller.clientWidth : 0,
        );

      const updatePaneWidth = () => {
        const nextWidth = layout.getBoundingClientRect().width;
        if (nextWidth > 0) {
          throttledSetPaneWidth(nextWidth);
        }
      };

      updatePaneWidth();
      measureGutter();

      const resizeObserver = new ResizeObserver((entries) => {
        const entry = entries.find((item) => item.target === layout);
        if (entry) throttledSetPaneWidth(entry.contentRect.width);
        measureGutter();
      });

      resizeObserver.observe(layout);
      if (scroller) resizeObserver.observe(scroller);
      return () => resizeObserver.disconnect();
    }, [activeTabId, liveWidgetsOn, codeMirror.view]);

    // Layout style
    const layoutStyle = useMemo(
      () =>
        ({
          "--pane-backdrop-px": `${layoutMetrics.backdropPaddingX}px`,
          "--pane-backdrop-py": `${layoutMetrics.backdropPaddingY}px`,
          "--pane-frame-max-width": `${layoutMetrics.frameMaxWidth + liveGutter}px`,
          "--pane-sheet-max-width": settings.readableLineLength
            ? `${layoutMetrics.sheetMaxWidth + liveGutter}px`
            : "100%",
          "--pane-sheet-radius": `${layoutMetrics.sheetRadius}px`,
          "--pane-content-px": `${layoutMetrics.contentPaddingX}px`,
          "--pane-content-top": `${layoutMetrics.contentPaddingTop}px`,
          "--pane-content-bottom": `${layoutMetrics.contentPaddingBottom}px`,
          "--editor-content-bottom": `max(${layoutMetrics.contentPaddingBottom}px, 40vh)`,
          "--editor-font-family": editorFontFamily,
          "--editor-font-size": `${scaledEditorFontSize}px`,
          "--preview-font-family": liveWidgetsOn
            ? previewFontFamily
            : editorFontFamily,
          "--preview-font-size": `${scaledEditorFontSize}px`,
          // Live inline/fenced code should match Reading preview code fonts.
          "--preview-code-font-family": codeFontFamily,
          "--preview-code-font-size": `${scaledCodeFontSize}px`,
          "--editor-code-font-family": codeFontFamily,
          "--editor-code-font-size": `${scaledCodeFontSize}px`,
          "--editor-line-height": String(EDITOR_LINE_HEIGHT),
          "--editor-tab-size": String(settings.tabSize),
        }) as React.CSSProperties,
      [
        layoutMetrics,
        liveGutter,
        editorFontFamily,
        previewFontFamily,
        scaledEditorFontSize,
        scaledCodeFontSize,
        codeFontFamily,
        settings.readableLineLength,
        settings.tabSize,
        liveWidgetsOn,
      ],
    );

    // Hover preview state
    const [hoverPreview, setHoverPreview] = useState<HoverPreviewState | null>(
      null,
    );
    const previewModifierPressedRef = useRef(false);
    const keyboardModifierPressedRef = useRef(false);
    const lastPointerRef = useRef<{ clientX: number; clientY: number } | null>(
      null,
    );
    const hoverPreviewRequestRef = useRef(0);
    const hoverPreviewTargetRef = useRef<string | null>(null);

    // Hover preview handlers
    const hideHoverPreview = useCallback(() => {
      hoverPreviewRequestRef.current += 1;
      hoverPreviewTargetRef.current = null;
      setHoverPreview(null);
    }, []);

    const updateHoverPreviewAtPointer = useCallback(
      async (clientX: number, clientY: number) => {
        const view = codeMirror.view;
        if (!view || !previewModifierPressedRef.current) {
          hideHoverPreview();
          return;
        }

        const pos = posAtClientPoint(view, clientX, clientY);
        if (pos == null) {
          hideHoverPreview();
          return;
        }

        const match = findWikiLinkNearPosition(view.state.doc.toString(), pos);
        if (!match) {
          hideHoverPreview();
          return;
        }

        const activeTarget = match.rawQuery;
        hoverPreviewTargetRef.current = activeTarget;

        if (hoverPreview?.target === activeTarget) {
          setHoverPreview((current) =>
            current ? { ...current, x: clientX, y: clientY } : current,
          );
          return;
        }

        const requestId = hoverPreviewRequestRef.current + 1;
        hoverPreviewRequestRef.current = requestId;
        const preview = await wikiLinks.buildPreview(activeTarget);

        if (
          hoverPreviewRequestRef.current !== requestId ||
          hoverPreviewTargetRef.current !== activeTarget ||
          !previewModifierPressedRef.current
        ) {
          return;
        }

        if (!preview) {
          hideHoverPreview();
          return;
        }

        setHoverPreview({
          preview,
          x: clientX,
          y: clientY,
          target: activeTarget,
        });
      },
      [codeMirror.view, hideHoverPreview, hoverPreview?.target, wikiLinks],
    );

    // Keyboard/mouse handlers for preview modifier
    useEffect(() => {
      const syncModifierState = (active: boolean) => {
        keyboardModifierPressedRef.current = active;
        previewModifierPressedRef.current = active;
        if (!active) hideHoverPreview();
      };

      const updatePointer = (clientX: number, clientY: number) => {
        lastPointerRef.current = { clientX, clientY };
        if (!previewModifierPressedRef.current) return;
        void updateHoverPreviewAtPointer(clientX, clientY);
      };

      const handleKeyDown = (event: KeyboardEvent) => {
        if (isPreviewModifierKey(event.key)) {
          syncModifierState(true);
        } else if (isPreviewModifierPressed(event)) {
          syncModifierState(true);
        }
      };

      const handleKeyUp = (event: KeyboardEvent) => {
        if (isPreviewModifierKey(event.key)) {
          syncModifierState(false);
        } else if (
          !event.metaKey &&
          !event.ctrlKey &&
          previewModifierPressedRef.current
        ) {
          syncModifierState(false);
        }
      };

      const handleMouseMove = (event: MouseEvent) => {
        previewModifierPressedRef.current =
          keyboardModifierPressedRef.current || isPreviewModifierPressed(event);
        if (previewModifierPressedRef.current) {
          updatePointer(event.clientX, event.clientY);
        }
      };

      window.addEventListener("keydown", handleKeyDown, true);
      window.addEventListener("keyup", handleKeyUp, true);
      window.addEventListener("mousemove", handleMouseMove, true);

      return () => {
        window.removeEventListener("keydown", handleKeyDown, true);
        window.removeEventListener("keyup", handleKeyUp, true);
        window.removeEventListener("mousemove", handleMouseMove, true);
      };
    }, [hideHoverPreview, updateHoverPreviewAtPointer]);

    useEffect(() => {
      if (!selectionMenu) return;

      const handleClick = () => {
        closeSelectionMenu();
      };
      const handleEscape = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          closeSelectionMenu();
        }
      };
      const handleScroll = () => {
        closeSelectionMenu();
      };

      document.addEventListener("click", handleClick);
      document.addEventListener("keydown", handleEscape);
      window.addEventListener("scroll", handleScroll, true);

      return () => {
        document.removeEventListener("click", handleClick);
        document.removeEventListener("keydown", handleEscape);
        window.removeEventListener("scroll", handleScroll, true);
      };
    }, [closeSelectionMenu, selectionMenu]);

    useEffect(() => {
      closeImageMenu();
    }, [activeTabId, viewMode, liveWidgetsOn, closeImageMenu]);

    useEffect(() => {
      if (!imageMenu) return;
      const dismiss = () => closeImageMenu();
      const handleEscape = (event: KeyboardEvent) => {
        if (event.key === "Escape") dismiss();
      };
      document.addEventListener("click", dismiss);
      document.addEventListener("keydown", handleEscape);
      window.addEventListener("scroll", dismiss, true);
      return () => {
        document.removeEventListener("click", dismiss);
        document.removeEventListener("keydown", handleEscape);
        window.removeEventListener("scroll", dismiss, true);
      };
    }, [closeImageMenu, imageMenu]);

    // Cancel scroll sync on view mode change
    useEffect(() => {
      scrollSync.cancelScrollSync();
    }, [viewMode, scrollSync]);

    useEffect(() => {
      if (!activeTabId) {
        lastResetTabIdRef.current = null;
        return;
      }
      if (lastResetTabIdRef.current === activeTabId) return;

      lastResetTabIdRef.current = activeTabId;
      // Cancel in-flight sync only. Do not zero selection/scroll here — that
      // fought the per-tab CodeMirror cache and DocumentWorkspace percentage restore,
      // and could look like a click jump when timing overlapped with focus.
      scrollSync.cancelScrollSync();
      closeSelectionMenu();
    }, [activeTabId, closeSelectionMenu, scrollSync]);

    if (!activeTabId) {
      return (
        <div className="h-full flex flex-col items-center justify-center text-gray-400 bg-gray-50/30 dark:bg-black/20 select-none">
          <svg
            className="w-16 h-16 mb-4 opacity-10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
          </svg>
          <p className="text-sm font-medium">{t("editor_emptyState")}</p>
        </div>
      );
    }

    return (
      <div
        ref={layoutRef}
        className={`editor-pane-layout h-full min-w-0 flex flex-col relative${
          settings.showLineNumbers || (settings.enableFolding && !liveWidgetsOn)
            ? " show-editor-gutters"
            : ""
        }`}
        data-live-preview={liveWidgetsOn ? "true" : undefined}
        data-density={density}
        onContextMenuCapture={(event) => {
          if (
            codeMirror.view &&
            event.target instanceof Element &&
            event.target.closest("[data-mp-image-length]")
          ) {
            if (handleSelectionContextMenu(event.nativeEvent, codeMirror.view))
              event.stopPropagation();
          }
        }}
        style={layoutStyle}
      >
        <div className="editor-pane-backdrop flex-1 min-h-0 overflow-hidden">
          {(isSaving || showLiveSourceToggle) && (
            <div className="editor-pane-chrome">
              {isSaving && (
                <div className="flex items-center gap-1 text-xs text-gray-400 animate-pulse">
                  <svg className="w-3 h-3 animate-spin" viewBox="0 0 24 24">
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                      fill="none"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                  {t("toolbar_saving")}
                </div>
              )}
              {showLiveSourceToggle && (
                <LiveSourceToggle
                  sourceMode={liveSourceMarkdown}
                  onToggle={toggleLiveSourceMarkdown}
                />
              )}
            </div>
          )}
          <div className="editor-pane-scroll h-full overflow-hidden">
            <div className="editor-pane-frame h-full w-full">
              <div className="editor-pane-sheet h-full w-full">
                <div
                  ref={setEditorContainer}
                  className="editor-pane-codemirror h-full w-full"
                />
              </div>
            </div>
          </div>
        </div>

        {hoverPreview && (
          <div
            className={`wiki-link-hover-overlay ${hoverPreview.y > (typeof window !== "undefined" ? window.innerHeight : 900) * 0.58 ? "is-above" : ""}`}
            style={{
              left: Math.max(
                16,
                Math.min(
                  hoverPreview.x + 18,
                  (typeof window !== "undefined"
                    ? window.innerWidth
                    : hoverPreview.x + 18) - 440,
                ),
              ),
              top: hoverPreview.y + 18,
            }}
          >
            {(() => {
              const markup = buildWikiPreviewMarkup(hoverPreview.preview);
              return (
                <div
                  dangerouslySetInnerHTML={{ __html: markup.innerHTML }}
                  className={markup.className}
                />
              );
            })()}
          </div>
        )}

        {liveWidgetsOn && codeMirror.view && (
          <LiveCopyMenu key={activeTabId} view={codeMirror.view} />
        )}

        {selectionMenu &&
          createPortal(
            <div
              className="fixed z-[160] min-w-[220px] rounded-xl border border-gray-200/70 bg-white/95 py-1.5 shadow-2xl backdrop-blur-md dark:border-white/10 dark:bg-gray-900/95"
              style={{ left: selectionMenu.x, top: selectionMenu.y }}
              onClick={(event) => event.stopPropagation()}
            >
              {canLookup(selectionMenu.text) && (
                <button
                  type="button"
                  className="mx-1.5 flex w-[calc(100%-12px)] items-center rounded-lg px-3 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/10"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    closeSelectionMenu();
                    lookupSelection(codeMirror.view);
                  }}
                >
                  {t("xz_lookup")}
                </button>
              )}
              {onGenerateWikiFromSelection && (
                <button
                  type="button"
                  onClick={() => {
                    void handleGenerateWikiClick();
                  }}
                  disabled={isGeneratingWiki}
                  className="mx-1.5 flex w-[calc(100%-12px)] items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-wait disabled:opacity-60 dark:text-gray-200 dark:hover:bg-gray-700"
                >
                  <svg
                    className="h-4 w-4 text-gray-400"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M12 2l2.8 6.2L21 9l-4.5 4 1.2 6.1L12 16l-5.7 3.1L7.5 13 3 9l6.2-.8L12 2z" />
                  </svg>
                  {isGeneratingWiki
                    ? t("ai_generatingWiki")
                    : t("ai_generateWiki")}
                </button>
              )}
            </div>,
            document.body,
          )}

        {imageMenu &&
          createPortal(
            <div
              className="fixed z-[160] min-w-[220px] max-w-[250px] rounded-xl border border-gray-200/70 bg-white/95 py-1.5 shadow-2xl backdrop-blur-md dark:border-white/10 dark:bg-gray-900/95"
              style={{ left: imageMenu.x, top: imageMenu.y }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="mx-3 mb-1 mt-0.5 truncate text-xs text-gray-400 dark:text-gray-500">
                {imageMenu.match.src}
              </div>
              {imageMenu.image && (
                <button
                  type="button"
                  className="mx-1.5 flex w-[calc(100%-12px)] rounded-lg px-3 py-2 text-sm hover:bg-gray-100 dark:hover:bg-white/10 active:translate-y-px"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={handleCopyOriginal}
                >
                  {t("editor_copyOriginal")}
                </button>
              )}
              <button
                type="button"
                className="mx-1.5 flex w-[calc(100%-12px)] rounded-lg px-3 py-2 text-sm hover:bg-gray-100 dark:hover:bg-white/10 active:translate-y-px"
                onClick={() => {
                  if (!codeMirror.view) return;
                  setImageProperties({
                    match: imageMenu.match,
                    original: codeMirror.view.state.doc.sliceString(
                      imageMenu.match.from,
                      imageMenu.match.to,
                    ),
                    tabId: activeTabId,
                  });
                  closeImageMenu();
                }}
              >
                {t("editor_imageProperties")}
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleUploadLocalImage();
                }}
                disabled={isUploadingSingle || isRemoteUrl(imageMenu.match.src)}
                className="mx-1.5 flex w-[calc(100%-12px)] items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-wait disabled:opacity-60 dark:text-gray-200 dark:hover:bg-gray-700"
              >
                {isUploadingSingle ? (
                  <svg
                    className="h-4 w-4 animate-spin text-gray-400"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                      fill="none"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                ) : (
                  <svg
                    className="h-4 w-4 text-gray-400"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="17 8 12 3 7 8" />
                    <line x1="12" y1="3" x2="12" y2="15" />
                  </svg>
                )}
                {isUploadingSingle
                  ? t("toolbar_uploadingImage")
                  : t("editor_uploadToHosting")}
              </button>
            </div>,
            document.body,
          )}
        {imageProperties && imageProperties.tabId === activeTabId && (
          <ImagePropertiesDialog
            image={imageProperties.match}
            original={imageProperties.original}
            onClose={() => {
              setImageProperties(null);
              codeMirror.view?.focus();
            }}
            onSave={(markdown) => {
              const view = codeMirror.view;
              const { match, original } = imageProperties;
              if (
                view &&
                view.state.doc.sliceString(match.from, match.to) === original
              ) {
                view.dispatch({
                  changes: { from: match.from, to: match.to, insert: markdown },
                  userEvent: "input.image.properties",
                  scrollIntoView: false,
                });
                view.focus();
              } else {
                showNotification(t("editor_imageChanged"), "info");
              }
              setImageProperties(null);
            }}
          />
        )}
      </div>
    );
  },
);

EditorPane.displayName = "EditorPane";
