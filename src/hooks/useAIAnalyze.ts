import { flushActiveEditorPendingChanges } from "../utils/editorSelectionBridge";
import { captureDocumentSession } from "../services/documents/sessionSnapshot";
import { useShallow } from "zustand/react/shallow";
import { useCallback, useState } from "react";
import { useAppStore, selectContent } from "../store/appStore";
import { isExcalidrawWorkspaceFile } from "../utils/excalidrawDocument";
import { isPreviewOnlyFile } from "../utils/fileTypes";
import {
  analyzeMarkdownWithProvider,
  ensureAIConfiguration,
  generateWikiFromSelectionWithProvider,
} from "../services/aiService";
import { hydrateSensitiveSettingsIntoStore } from "../services/secureSettingsService";
import { generateFrontmatter, parseFrontmatter } from "../utils/frontmatter";
import {
  parseMetadataTemplateValue,
  mergeAiEnhanceFrontmatter,
} from "../utils/metadataFields";
import { type AppLanguage, type AppSettings, type Frontmatter } from "../types";
import { getFileSystem } from "../types/filesystem";
import { joinFsPath } from "../utils/pathHelpers";
import { preserveOpenTabNodes } from "../utils/fileTree";
import {
  buildWikiBacklink,
  buildWikiSupplementSections,
  normalizeWikiFolder,
  sanitizeWikiArchiveSegment,
  stripDuplicateWikiSupplementSections,
} from "../utils/wikiGeneration";
import { localizeKnownError, t } from "../utils/i18n";
import { formatAiServiceError, isAiServiceError } from "../services/ai/errors";

export type AiEnhanceStage = "preparing" | "analyzing" | "reviewing";

function localizeAiOrKnownError(
  language: AppLanguage,
  error: unknown,
  fallbackKey:
    | "notifications_aiConfigFirst"
    | "notifications_aiEnhanceFailed"
    | "notifications_wikiCreateFailed",
): string {
  if (
    isAiServiceError(error) ||
    (error instanceof Error && error.name === "FetchTimeoutError")
  ) {
    return formatAiServiceError(language, error);
  }
  if (error instanceof Error) {
    return localizeKnownError(language, error.message);
  }
  return t(language, fallbackKey);
}

function getFrontmatterBlockLength(content: string): number {
  const match = content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  return match ? match[0].length : 0;
}

function getFileNameFromPath(path: string | null): string {
  if (!path) return "";
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || "";
}

/** True when the current note can run full-document AI enhance. */
export function canRequestAiEnhance(options: {
  isAnalyzing: boolean;
  activeTabId: string | null;
  currentFilePath: string | null;
  content: string;
}): boolean {
  if (options.isAnalyzing) return false;
  if (!options.activeTabId || !options.content) return false;
  const fileName = getFileNameFromPath(options.currentFilePath);
  if (!fileName) return false;
  if (isPreviewOnlyFile(fileName)) return false;
  if (isExcalidrawWorkspaceFile(fileName, options.content)) return false;
  return true;
}

function stripMarkdownExtension(fileName: string): string {
  return fileName.replace(/\.(md|markdown)$/i, "");
}

function sanitizeWikiFileName(input: string): string {
  const sanitized = input
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");

  return sanitized || "Untitled Wiki";
}

function sanitizeWikiLinkAlias(input: string): string {
  return input
    .replace(/\]\]/g, "")
    .replace(/\|/g, "/")
    .replace(/\s+/g, " ")
    .trim();
}

function buildContextSnippet(
  content: string,
  from: number,
  to: number,
  radius: number = 800,
) {
  const safeFrom = Math.max(0, from);
  const safeTo = Math.min(content.length, to);
  return {
    before: content.slice(Math.max(0, safeFrom - radius), safeFrom).trim(),
    after: content
      .slice(safeTo, Math.min(content.length, safeTo + radius))
      .trim(),
  };
}

function extractDocumentTitle(
  content: string,
  fallbackPath: string | null,
): string {
  const { frontmatter, body } = parseFrontmatter(content);

  if (typeof frontmatter?.title === "string" && frontmatter.title.trim()) {
    return frontmatter.title.trim();
  }

  const headingLine = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => /^#\s+/.test(line));

  if (headingLine) {
    return headingLine.replace(/^#\s+/, "").trim();
  }

  return stripMarkdownExtension(getFileNameFromPath(fallbackPath));
}

async function resolveUniqueWikiFileName(
  baseName: string,
  folderPath: string,
  isCurrent: () => boolean,
): Promise<string | null> {
  const fs = await getFileSystem();
  if (!isCurrent()) return null;
  const normalizedBase = sanitizeWikiFileName(baseName);

  for (let index = 0; index < 100; index += 1) {
    const suffix = index === 0 ? "" : ` ${index + 1}`;
    const candidate = `${normalizedBase}${suffix}.md`;
    const separator = folderPath.includes("\\") ? "\\" : "/";
    const fullPath = `${folderPath}${folderPath.endsWith(separator) ? "" : separator}${candidate}`;

    const exists = await fs.fileExists(fullPath);
    if (!isCurrent()) return null;
    if (!exists) {
      return candidate;
    }
  }

  return `${normalizedBase} ${Date.now()}.md`;
}

function ensureHeading(markdown: string, title: string): string {
  const trimmed = markdown.trim();
  if (!trimmed) {
    return `# ${title}\n\n`;
  }

  if (/^#\s+/.test(trimmed)) {
    return `${trimmed}\n`;
  }

  return `# ${title}\n\n${trimmed}\n`;
}

function buildGeneratedWikiContent(options: {
  language: AppLanguage;
  title: string;
  summary: string;
  category: string;
  tags: string[];
  selectedText: string;
  markdown: string;
  sourceWikiTarget: string;
  metadataFields: { key: string; defaultValue: string }[];
  references: { title: string; url?: string; note?: string }[];
  citations: string[];
}) {
  const frontmatter: Frontmatter = {};

  options.metadataFields.forEach((field) => {
    frontmatter[field.key] = parseMetadataTemplateValue(field.defaultValue);
  });

  frontmatter.title = options.title;
  frontmatter.description = options.summary;
  frontmatter.category = options.category;
  frontmatter.tags = options.tags;
  if (
    options.selectedText.trim() &&
    options.selectedText.trim() !== options.title.trim()
  ) {
    frontmatter.aliases = [sanitizeWikiLinkAlias(options.selectedText)];
  }

  const backlink = buildWikiBacklink(
    options.language,
    options.sourceWikiTarget,
  );
  const supplementSections = buildWikiSupplementSections(
    options.language,
    options.references,
    options.citations,
  );

  const normalizedMarkdown = stripDuplicateWikiSupplementSections(
    ensureHeading(options.markdown, options.title).trimEnd(),
  );

  return `${generateFrontmatter(frontmatter)}${normalizedMarkdown}${backlink}${supplementSections}`;
}

function getDefaultWikiCategory(language: AppLanguage): string {
  return language === "en" ? "Uncategorized" : "未分类";
}

/**
 * Encapsulates AI-powered content analysis and selection-based wiki generation.
 */
export function useAIAnalyze() {
  const { setAnalyzing, showNotification, setSettingsOpen } = useAppStore(
    useShallow((state) => ({
      setAnalyzing: state.setAnalyzing,
      showNotification: state.showNotification,
      setSettingsOpen: state.setSettingsOpen,
    })),
  );
  const [isAiEnhanceConfirmOpen, setAiEnhanceConfirmOpen] = useState(false);
  const [aiEnhanceStage, setAiEnhanceStage] = useState<AiEnhanceStage | null>(
    null,
  );

  const requestAIAnalyze = useCallback(() => {
    const state = useAppStore.getState();
    if (
      !canRequestAiEnhance({
        isAnalyzing: state.isAnalyzing,
        activeTabId: state.activeTabId,
        currentFilePath: state.currentFilePath,
        content: selectContent(state),
      })
    ) {
      return;
    }
    setAiEnhanceConfirmOpen(true);
  }, []);

  const closeAiEnhanceConfirm = useCallback(() => {
    setAiEnhanceConfirmOpen(false);
  }, []);

  const handleAIAnalyze = useCallback(async () => {
    flushActiveEditorPendingChanges();
    const origin = useAppStore.getState();
    const { activeTabId } = origin;
    const content = selectContent(origin);
    if (origin.isAnalyzing || !content || !activeTabId) return;
    // 准备配置期间也占用任务状态，避免重复点击发起多个增强请求。
    const source = captureDocumentSession(origin);
    setAnalyzing(true);
    setAiEnhanceStage("preparing");
    let taskLanguage = useAppStore.getState().settings.language;
    try {
      const hydratedSettings = await hydrateSensitiveSettingsIntoStore();
      taskLanguage = hydratedSettings.language;
      try {
        ensureAIConfiguration(hydratedSettings);
      } catch (error) {
        showNotification(
          localizeAiOrKnownError(
            taskLanguage,
            error,
            "notifications_aiConfigFirst",
          ),
          "error",
        );
        setSettingsOpen(true);
        return;
      }
      const { frontmatter: existingFrontmatter, body } =
        parseFrontmatter(content);
      setAiEnhanceStage("analyzing");
      const result = await analyzeMarkdownWithProvider(body, hydratedSettings);
      setAiEnhanceStage("reviewing");
      const today = new Date().toISOString().split("T")[0];
      const mergedFrontmatter = mergeAiEnhanceFrontmatter(existingFrontmatter, {
        title: result.seoTitle,
        date: today,
        description: result.summary,
        tags: result.suggestedTags,
      });

      const frontmatterBlock = generateFrontmatter(mergedFrontmatter);
      const optimizedBody = (result.optimizedMarkdown || body).trim();
      const newContent = `${frontmatterBlock}${optimizedBody}\n`;

      // Never overwrite the note silently: stage the result and let the user
      // review it in a dialog before applying.
      useAppStore.getState().setPendingAiResult({
        fileId: activeTabId,
        source,
        previousContent: content,
        newContent,
      });
    } catch (error) {
      console.error("AI analysis failed:", error);
      showNotification(
        localizeAiOrKnownError(
          taskLanguage,
          error,
          "notifications_aiEnhanceFailed",
        ),
        "error",
      );
    } finally {
      setAiEnhanceStage(null);
      setAnalyzing(false);
    }
  }, [setAnalyzing, showNotification, setSettingsOpen]);

  const handleGenerateWikiFromSelection = useCallback(
    async (selection: {
      text: string;
      from: number;
      to: number;
    }): Promise<string | null> => {
      const origin = useAppStore.getState();
      const sourceContent = selectContent(origin);
      if (!sourceContent || !origin.activeTabId || origin.isAnalyzing)
        return null;
      const selectedText = sanitizeWikiLinkAlias(selection.text);
      if (!selectedText) return null;

      let contextChanged = false;
      const unsubscribe = useAppStore.subscribe((state) => {
        if (
          state.rootFolderPath !== origin.rootFolderPath ||
          state.activeTabId !== origin.activeTabId ||
          state.currentFilePath !== origin.currentFilePath
        ) {
          contextChanged = true;
        }
      });
      const isCurrent = () => {
        const state = useAppStore.getState();
        return (
          !contextChanged &&
          state.rootFolderPath === origin.rootFolderPath &&
          state.activeTabId === origin.activeTabId &&
          state.currentFilePath === origin.currentFilePath
        );
      };
      let hydratedSettings: AppSettings | null = null;
      let ownsAnalyzing = false;
      try {
        hydratedSettings = await hydrateSensitiveSettingsIntoStore();
        if (!isCurrent() || useAppStore.getState().isAnalyzing) return null;
        try {
          ensureAIConfiguration(hydratedSettings);
        } catch (error) {
          showNotification(
            localizeAiOrKnownError(
              hydratedSettings.language,
              error,
              "notifications_aiConfigFirst",
            ),
            "error",
          );
          setSettingsOpen(true);
          return null;
        }

        if (!origin.rootFolderPath) {
          showNotification(
            t(
              hydratedSettings.language,
              "notifications_noKnowledgeBaseForWiki",
            ),
            "error",
          );
          return null;
        }

        setAnalyzing(true);
        ownsAnalyzing = true;
        const documentTitle = extractDocumentTitle(
          sourceContent,
          origin.currentFilePath,
        );
        const currentFileName = stripMarkdownExtension(
          getFileNameFromPath(origin.currentFilePath),
        );
        const sourceWikiTarget = currentFileName || documentTitle;
        const context = buildContextSnippet(
          sourceContent,
          selection.from,
          selection.to,
        );
        const result = await generateWikiFromSelectionWithProvider(
          {
            selectedText,
            contextBefore: context.before,
            contextAfter: context.after,
            documentTitle,
            currentFileName,
            isFrontmatterSelection:
              selection.to <= getFrontmatterBlockLength(sourceContent),
          },
          hydratedSettings,
        );
        if (!isCurrent()) return null;

        const wikiFolder = normalizeWikiFolder(hydratedSettings.wikiFolder);
        const archiveCategory = sanitizeWikiArchiveSegment(
          result.category,
          getDefaultWikiCategory(hydratedSettings.language),
        );
        const targetFolder = joinFsPath(
          origin.rootFolderPath,
          wikiFolder,
          archiveCategory,
        );
        const fs = await getFileSystem();
        if (!isCurrent()) return null;
        await fs.createDirectory(targetFolder);
        if (!isCurrent()) return null;
        const targetFileName = await resolveUniqueWikiFileName(
          result.title || selectedText,
          targetFolder,
          isCurrent,
        );
        if (!targetFileName || !isCurrent()) return null;

        const wikiTarget = `${wikiFolder}/${archiveCategory}/${stripMarkdownExtension(targetFileName)}`;
        const nextFileContent = buildGeneratedWikiContent({
          language: hydratedSettings.language,
          title: result.title || selectedText,
          summary: result.summary || "",
          category: archiveCategory,
          tags: result.suggestedTags || [],
          selectedText,
          markdown: result.markdown || "",
          sourceWikiTarget,
          metadataFields: hydratedSettings.metadataFields,
          references: result.references || [],
          citations: result.citations || [],
        });

        // 创建文件只写入请求时的路径，异步完成后不向其他知识库插入节点。
        await fs.createFile(
          joinFsPath(targetFolder, targetFileName),
          nextFileContent,
        );
        if (!isCurrent()) return null;
        const fileNodes = await fs.readDirectory(origin.rootFolderPath);
        if (!isCurrent()) return null;
        const state = useAppStore.getState();
        state.setFiles(
          preserveOpenTabNodes(fileNodes, state.openTabs, state.files),
        );
        showNotification(
          t(hydratedSettings.language, "notifications_wikiCreated", {
            name: targetFileName,
          }),
          "success",
        );
        return `[[${wikiTarget}|${selectedText}]]`;
      } catch (error) {
        if (!isCurrent()) return null;
        console.error("AI wiki generation failed:", error);
        showNotification(
          localizeAiOrKnownError(
            hydratedSettings?.language ?? origin.settings.language,
            error,
            "notifications_wikiCreateFailed",
          ),
          "error",
        );
        return null;
      } finally {
        unsubscribe();
        if (ownsAnalyzing) setAnalyzing(false);
      }
    },
    [setAnalyzing, showNotification, setSettingsOpen],
  );

  return {
    handleAIAnalyze,
    requestAIAnalyze,
    closeAiEnhanceConfirm,
    isAiEnhanceConfirmOpen,
    aiEnhanceStage,
    handleGenerateWikiFromSelection,
  };
}
