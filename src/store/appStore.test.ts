/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_AI_SYSTEM_PROMPT,
  DEFAULT_AI_SYSTEM_PROMPT_EN,
  DEFAULT_WIKI_PROMPT_TEMPLATE,
  DEFAULT_WIKI_PROMPT_TEMPLATE_EN,
} from "../services/aiPrompts";
import {
  APP_STORE_PERSIST_NAME,
  defaultSettings,
  didAppStoreHydrationFail,
  resolveLocalizedPrompts,
  resolvePersistedFontSettings,
  resolvePersistedAISettings,
  stripNonRuntimeSettings,
  useAppStore,
} from "./appStore";
import {
  FONT_DEFAULTS_VERSION,
  SYSTEM_DEFAULT_FONT_FAMILY,
} from "../utils/fontSettings";
import { resolvePersistedShortcuts } from "./persistMigrations";
import { ViewMode } from "../types";

afterEach(() => {
  useAppStore.setState({
    openTabs: [],
    activeTabId: null,
    fileContents: {},
    lastSavedContent: {},
    liveSourceMarkdown: false,
    viewMode: ViewMode.LIVE,
  });
});

describe("stripNonRuntimeSettings", () => {
  it("removes AI API keys from persisted settings", () => {
    const settings = stripNonRuntimeSettings({
      geminiApiKey: "gemini-secret",
      codexApiKey: "openai-secret",
      deepseekApiKey: "deepseek-secret",
      language: "zh-CN",
    });

    expect(settings).toEqual({ language: "zh-CN" });
  });

  it("removes image hosting secrets from persisted settings", () => {
    const settings = stripNonRuntimeSettings({
      imageHostingGithubToken: "ghp_secret",
      imageHostingS3SecretAccessKey: "s3-secret",
      imageHostingOssAccessKeySecret: "oss-secret",
      imageHostingQiniuSecretKey: "qiniu-secret",
      imageHostingCustomHeaders: '{"Authorization":"Bearer custom-secret"}',
      language: "en",
    });

    expect(settings).toEqual({ language: "en" });
  });

  it("removes deleted export strikethrough setting from persisted settings", () => {
    const settings = stripNonRuntimeSettings({
      language: "zh-CN",
      exportStrikethroughMode: "raster-safe",
    });

    expect(settings).toEqual({ language: "zh-CN" });
  });
});

describe("defaultSettings", () => {
  it("uses DeepSeek as the default AI provider", () => {
    expect(defaultSettings.aiProvider).toBe("deepseek");
    expect(defaultSettings.deepseekApiBaseUrl).toBe("https://api.deepseek.com");
    expect(defaultSettings.deepseekModel).toBe("deepseek-v4-flash");
  });

  it("defaults new notes to the knowledge base root", () => {
    expect(defaultSettings.newNoteLocation).toBe("knowledgeBaseRoot");
    expect(defaultSettings.newNoteFolder).toBe("notes");
    expect(defaultSettings.attachmentLocation).toBe("resourceFolder");
    expect(defaultSettings.defaultViewMode).toBe("LIVE");
    expect(defaultSettings.tabSize).toBe(4);
    expect(defaultSettings.readableLineLength).toBe(true);
    expect(defaultSettings.convertHtmlOnPaste).toBe(true);
    expect(defaultSettings.fillMissingFrontmatterOnSave).toBe(true);
    expect(defaultSettings.refreshFrontmatterOnSave).toBe(true);
    expect(defaultSettings.indexExcludeGlobs).toEqual([
      ".trash/**",
      "**/node_modules/**",
    ]);
    expect(defaultSettings.shortcuts.commandPalette).toMatch(/Shift\+P$/);
    expect(defaultSettings.wereadImportFolder).toBe("读书");
    expect(defaultSettings.wereadImportFolderMode).toBe("flat");
    expect(defaultSettings.wereadImportSaveCover).toBe(true);
    expect(defaultSettings.wereadImportIncludeHotHighlights).toBe(false);
  });
});

describe("persisted shortcut migration", () => {
  it("fills commandPalette when older settings omit it", () => {
    const shortcuts = resolvePersistedShortcuts({
      shortcuts: { save: "Ctrl+S" },
    });
    expect(shortcuts.commandPalette).toBe(
      defaultSettings.shortcuts.commandPalette,
    );
  });
});

describe("persisted AI settings migration", () => {
  it("keeps legacy Gemini-only settings on the Gemini provider", () => {
    const settings = resolvePersistedAISettings({
      geminiModel: "gemini-2.0-flash-exp",
    });

    expect(settings.aiProvider).toBe("gemini");
    expect(settings.geminiModel).toBe("gemini-2.0-flash-exp");
  });
});

describe("persisted font settings migration", () => {
  it("migrates old bundled default font settings to the system default", () => {
    const settings = resolvePersistedFontSettings({
      uiFontFamily: "preset:tsanger-jinkai",
      editorFontFamily: "preset:tsanger-jinkai",
      previewFontFamily: "Tsanger JinKai 02",
      codeFontFamily:
        '"SFMono-Regular", "JetBrains Mono", "Fira Code", "Cascadia Code", Menlo, Consolas, monospace',
    });

    expect(settings.fontDefaultsVersion).toBe(FONT_DEFAULTS_VERSION);
    expect(settings.uiFontFamily).toBe(SYSTEM_DEFAULT_FONT_FAMILY);
    expect(settings.editorFontFamily).toBe(SYSTEM_DEFAULT_FONT_FAMILY);
    expect(settings.previewFontFamily).toBe(SYSTEM_DEFAULT_FONT_FAMILY);
    expect(settings.codeFontFamily).toBe(SYSTEM_DEFAULT_FONT_FAMILY);
  });

  it("restores system defaults for removed presets and preserves explicit system fonts", () => {
    const settings = resolvePersistedFontSettings({
      fontDefaultsVersion: FONT_DEFAULTS_VERSION,
      uiFontFamily: "preset:tsanger-jinkai",
      editorFontFamily: "preset:tsanger-jinkai",
      previewFontFamily: "system:Tsanger JinKai 02",
      codeFontFamily: "system:Menlo",
    });

    expect(settings.uiFontFamily).toBe(SYSTEM_DEFAULT_FONT_FAMILY);
    expect(settings.editorFontFamily).toBe(SYSTEM_DEFAULT_FONT_FAMILY);
    expect(settings.previewFontFamily).toBe("system:Tsanger JinKai 02");
    expect(settings.codeFontFamily).toBe("system:Menlo");
  });
});

describe("resolveLocalizedPrompts", () => {
  it.each([
    ["Markdown Press", "Markdown Press"],
    ["墨记", "Moji"],
  ])("将 %s 的内置系统提示词更新为当前中英文默认值", (zh, en) => {
    const prompts = resolveLocalizedPrompts({
      aiSystemPromptZh: DEFAULT_AI_SYSTEM_PROMPT.replace("墨知", zh),
      aiSystemPromptEn: DEFAULT_AI_SYSTEM_PROMPT_EN.replace(
        "Mozi",
        en,
      ).replaceAll("\n", "\r\n"),
    });
    expect(prompts.aiSystemPromptZh).toBe(DEFAULT_AI_SYSTEM_PROMPT);
    expect(prompts.aiSystemPromptEn).toBe(DEFAULT_AI_SYSTEM_PROMPT_EN);
  });

  it("识别早期共用的英文默认提示词，包括已复制到中文设置的版本", () => {
    const legacy = DEFAULT_AI_SYSTEM_PROMPT_EN.replace(
      "Mozi",
      "Markdown Press",
    ).replace(/Prefer a neutral[\s\S]*?Be concise/, "Be concise");
    const prompts = resolveLocalizedPrompts({
      aiSystemPrompt: legacy,
      aiSystemPromptZh: legacy,
    });
    expect(prompts.aiSystemPrompt).toBe("");
    expect(prompts.aiSystemPromptZh).toBe(DEFAULT_AI_SYSTEM_PROMPT);
    expect(prompts.aiSystemPromptEn).toBe(DEFAULT_AI_SYSTEM_PROMPT_EN);
  });

  it("保留提到旧名称的自定义提示词和 Wiki 模板", () => {
    const custom =
      DEFAULT_AI_SYSTEM_PROMPT.replace("墨知", "Markdown Press") +
      "\n请保留原文语气。";
    const prompts = resolveLocalizedPrompts({
      aiSystemPrompt: custom,
      aiSystemPromptZh: custom,
      wikiPromptTemplateEn: "Document Markdown Press.",
    });
    expect(prompts.aiSystemPrompt).toBe(custom);
    expect(prompts.aiSystemPromptZh).toBe(custom);
    expect(prompts.aiSystemPromptEn).toBe(custom);
    expect(prompts.wikiPromptTemplateEn).toBe("Document Markdown Press.");
  });

  it("maps legacy built-in English prompts back to localized defaults", () => {
    const prompts = resolveLocalizedPrompts({
      aiSystemPrompt: DEFAULT_AI_SYSTEM_PROMPT_EN,
      wikiPromptTemplate: DEFAULT_WIKI_PROMPT_TEMPLATE_EN,
    });

    expect(prompts.aiSystemPromptZh).toBe(DEFAULT_AI_SYSTEM_PROMPT);
    expect(prompts.aiSystemPromptEn).toBe(DEFAULT_AI_SYSTEM_PROMPT_EN);
    expect(prompts.wikiPromptTemplateZh).toBe(DEFAULT_WIKI_PROMPT_TEMPLATE);
    expect(prompts.wikiPromptTemplateEn).toBe(DEFAULT_WIKI_PROMPT_TEMPLATE_EN);
  });

  it("preserves custom legacy prompts for both languages when no localized fields exist", () => {
    const prompts = resolveLocalizedPrompts({
      aiSystemPrompt: "Custom shared prompt",
      wikiPromptTemplate: "Custom shared wiki prompt",
    });

    expect(prompts.aiSystemPromptZh).toBe("Custom shared prompt");
    expect(prompts.aiSystemPromptEn).toBe("Custom shared prompt");
    expect(prompts.wikiPromptTemplateZh).toBe("Custom shared wiki prompt");
    expect(prompts.wikiPromptTemplateEn).toBe("Custom shared wiki prompt");
  });

  it("keeps explicit localized prompt overrides", () => {
    const prompts = resolveLocalizedPrompts({
      aiSystemPrompt: DEFAULT_AI_SYSTEM_PROMPT_EN,
      aiSystemPromptZh: "显式中文提示词",
      wikiPromptTemplate: DEFAULT_WIKI_PROMPT_TEMPLATE,
      wikiPromptTemplateEn: "Explicit English wiki prompt",
    });

    expect(prompts.aiSystemPromptZh).toBe("显式中文提示词");
    expect(prompts.aiSystemPromptEn).toBe(DEFAULT_AI_SYSTEM_PROMPT_EN);
    expect(prompts.wikiPromptTemplateZh).toBe(DEFAULT_WIKI_PROMPT_TEMPLATE);
    expect(prompts.wikiPromptTemplateEn).toBe("Explicit English wiki prompt");
  });
});

describe("tab saved baseline", () => {
  it("treats content loaded from disk as saved when opening a tab", () => {
    const fileId = "/vault/note.md";

    useAppStore.getState().addTab(fileId, "# Loaded from disk\n");

    expect(useAppStore.getState().fileContents[fileId]).toBe(
      "# Loaded from disk\n",
    );
    expect(useAppStore.getState().lastSavedContent[fileId]).toBe(
      "# Loaded from disk\n",
    );
    expect(useAppStore.getState().hasUnsavedChanges(fileId)).toBe(false);
  });

  it("does not treat CRLF vs LF as unsaved changes", () => {
    const fileId = "/vault/crlf.md";
    useAppStore.getState().addTab(fileId, "# Title\r\n\r\nBody\r\n");
    useAppStore.getState().updateTabContent(fileId, "# Title\n\nBody\n");

    expect(useAppStore.getState().hasUnsavedChanges(fileId)).toBe(false);
  });

  it("replaces the previous open document instead of stacking tabs", () => {
    useAppStore.getState().addTab("/vault/a.md", "A");
    useAppStore.getState().addTab("/vault/b.md", "B");

    const state = useAppStore.getState();
    expect(state.openTabs).toEqual(["/vault/b.md"]);
    expect(state.activeTabId).toBe("/vault/b.md");
    expect(state.fileContents).toEqual({ "/vault/b.md": "B" });
    expect(state.fileContents["/vault/a.md"]).toBeUndefined();
  });
});

describe("app store hydration recovery", () => {
  it("finishes hydration with defaults when persisted JSON is corrupt", async () => {
    localStorage.setItem(APP_STORE_PERSIST_NAME, '{"state":');
    const persist = (
      useAppStore as unknown as {
        persist: {
          rehydrate: () => Promise<void> | void;
          hasHydrated: () => boolean;
        };
      }
    ).persist;

    await persist.rehydrate();

    expect(persist.hasHydrated() || didAppStoreHydrationFail()).toBe(true);
    expect(useAppStore.getState().settings.language).toBe(
      defaultSettings.language,
    );
    expect(useAppStore.getState().settings.aiProvider).toBe(
      defaultSettings.aiProvider,
    );
    expect(localStorage.getItem(APP_STORE_PERSIST_NAME)).toBe('{"state":');
    expect(localStorage.getItem(`${APP_STORE_PERSIST_NAME}.bak`)).toBe(
      '{"state":',
    );
  });

  it("does not persist default settings over a saved blob before hydration", async () => {
    const saved = JSON.stringify({
      state: {
        settings: {
          language: "en",
          themeMode: "light",
          lastKnowledgeBasePath: "/Users/me/vault",
        },
      },
      version: 1,
    });
    localStorage.setItem(APP_STORE_PERSIST_NAME, saved);
    const { setAppStorePersistWritesEnabled } =
      await import("./persistStorage");
    setAppStorePersistWritesEnabled(false);

    useAppStore.setState({ isSaving: true });

    expect(localStorage.getItem(APP_STORE_PERSIST_NAME)).toBe(saved);
    setAppStorePersistWritesEnabled(true);
    useAppStore.setState({ isSaving: false });
  });
});

describe("liveSourceMarkdown", () => {
  it("defaults off and does not change the primary view mode", () => {
    expect(useAppStore.getState().liveSourceMarkdown).toBe(false);
    expect(useAppStore.getState().viewMode).toBe(ViewMode.LIVE);

    useAppStore.getState().toggleLiveSourceMarkdown();
    expect(useAppStore.getState().liveSourceMarkdown).toBe(true);
    expect(useAppStore.getState().viewMode).toBe(ViewMode.LIVE);

    useAppStore.getState().setLiveSourceMarkdown(false);
    expect(useAppStore.getState().liveSourceMarkdown).toBe(false);
    expect(useAppStore.getState().viewMode).toBe(ViewMode.LIVE);
  });
});
