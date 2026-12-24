import type { TranslationKey } from "../utils/i18n";

// 每个主题包含导航名称及若干条目，每条先列出功能名称，再列出说明。
type Topic = [TranslationKey, [TranslationKey, ...TranslationKey[]][]];
export const guideTopics = {
  start: [
    "guide_start",
    [
      ["start_now", "start_hint"],
      ["app_openKnowledgeBase", "start_vaultHint", "sidebar_dropToAddFiles"],
      ["links_neighborhood", "links_neighborhoodExpandHint"],
      ["settings_commandPalette", "settings_commandPaletteDesc"],
      ["share_longImageTitle", "share_longImageDesc"],
      ["settings_exportPdf", "settings_exportPdfDesc"],
    ],
  ],
  interface: [
    "settings_tab_interface",
    [
      ["settings_languageLabel", "settings_interfaceDesc"],
      ["settings_themeLabel", "settings_themeDesc"],
      ["settings_uiAccentColor", "settings_uiAccentColorDesc"],
      ["settings_uiFont", "settings_uiFontDesc"],
      ["settings_uiFontSize", "settings_uiFontSizeDesc"],
      ["settings_fileAssociations", "settings_fileAssociationsDesc"],
    ],
  ],
  editor: [
    "settings_tab_editor",
    [
      ["settings_markdownStyle", "settings_markdownStyleDesc"],
      ["settings_editorFont", "settings_editorFontDesc"],
      ["settings_previewFont", "settings_previewFontDesc"],
      ["settings_codeFont", "settings_codeFontDesc"],
      ["settings_showReadingProperties", "settings_showReadingPropertiesDesc"],
      ["settings_readableLineLength", "settings_readableLineLengthDesc"],
      ["settings_enableFolding", "settings_enableFoldingDesc"],
      ["settings_focusMode", "settings_focusModeDesc"],
      ["settings_smartPunctuation", "settings_smartPunctuationDesc"],
      ["settings_tabSize", "settings_tabSizeDesc"],
      ["settings_useTabs", "settings_useTabsDesc"],
      ["settings_inlineSmartTab", "settings_inlineSmartTabDesc"],
      ["settings_convertHtmlOnPaste", "settings_convertHtmlOnPasteDesc"],
      ["settings_defaultViewMode", "settings_defaultViewModeDesc"],
      ["settings_orderedListMode", "settings_orderedListModeDesc"],
      ["settings_formatOnManualSave", "settings_formatOnManualSaveDesc"],
      ["settings_autoSave", "settings_autoSaveDesc"],
    ],
  ],
  files: [
    "pref_files",
    [
      ["settings_newNoteLocation", "settings_newNoteLocationDesc"],
      ["settings_newNoteFolder", "settings_newNoteFolderDesc"],
      ["settings_resourceFolder", "settings_resourceFolderDesc"],
      ["settings_attachmentLocation", "settings_attachmentLocationDesc"],
      ["settings_trashFolder", "settings_trashFolderDesc"],
      ["settings_attachmentPasteFormat", "settings_attachmentPasteFormatDesc"],
    ],
  ],
  metadata: [
    "settings_tab_metadata",
    [
      [
        "settings_metadataTemplate",
        "settings_metadataTemplateDesc",
        "settings_metadataTip",
      ],
      [
        "settings_fillMissingFrontmatterOnSave",
        "settings_fillMissingFrontmatterOnSaveDesc",
      ],
      [
        "settings_refreshFrontmatterOnSave",
        "settings_refreshFrontmatterOnSaveDesc",
      ],
    ],
  ],
  tasks: [
    "tasks_title",
    [
      [
        "tasks_title",
        "tasks_emptyHint",
        "guide_taskExample",
        "tasks_sourceHint",
      ],
      [
        "tasks_systemNotifications",
        "tasks_systemNotificationsHint",
        "tasks_notificationBoundary",
      ],
      ["tasks_reminderTime", "tasks_reminderTimesHint"],
      ["tasks_background", "tasks_backgroundHint"],
      ["tasks_macCalendar", "tasks_macCalendarHint", "tasks_calendarBoundary"],
      ["pref_files", "tasks_removeVaultHint"],
    ],
  ],
  assistant: [
    "settings_tab_index",
    [
      ["settings_tab_index", "guide_assistant"],
      ["writing_ask", "writing_helpAsk", "askVault_followUpHint"],
      ["writing_write", "writing_helpWrite"],
      ["writing_polish", "writing_helpEdit"],
      ["writing_continue", "writing_helpContinue"],
      ["writing_more", "writing_helpMore"],
      ["writing_preview", "writing_helpPrivacy", "writing_helpKeys"],
    ],
  ],
  index: [
    "writing_search",
    [
      ["writing_search", "index_desc"],
      ["index_excludeTitle", "index_excludeDesc", "index_excludeHint"],
      ["index_embeddingTitle", "index_embeddingDesc"],
      [
        "index_embeddingBuiltinModel",
        "index_embeddingBuiltinHint",
        "index_embeddingConsentHint",
      ],
      ["index_embeddingHub", "index_embeddingHubHint"],
      ["pref_privacy", "index_privacyModeDesc"],
    ],
  ],
  ai: [
    "settings_tab_ai",
    [
      [
        "settings_tab_ai",
        "settings_aiContentEnhanceDesc",
        "settings_compatibleApiHint",
        "settings_compatibleKeyLocalOnly",
      ],
      ["settings_geminiApiKey", "settings_localOnlyGoogle"],
      ["settings_deepseekApiKey", "settings_deepseekApiKeyLocalOnly"],
      [
        "settings_openaiApiKey",
        "settings_openaiApiKeyLocalOnly",
        "settings_openaiBillingHint",
      ],
      ["settings_wikiFolder", "settings_wikiFolderDesc"],
      ["settings_systemPrompt", "settings_systemPromptDesc"],
      ["settings_wikiPrompt", "settings_wikiPromptDesc"],
    ],
  ],
  general: [
    "settings_tab_publishing",
    [
      [
        "settings_publishingTabWechat",
        "delivery_hint",
        "settings_wechatGuide1",
        "guide_wechatAccount",
      ],
      ["settings_wechatAppId", "settings_wechatAppIdDesc"],
      [
        "settings_wechatAppSecret",
        "settings_wechatAppSecretDesc",
        "settings_wechatAppSecretHint",
        "publishCheck_wechatHint",
      ],
      [
        "wechatDraftDialog_coverLabel",
        "wechatDraftDialog_coverDesc",
        "wechatDraftDialog_previewHint",
      ],
      ["guide_ip", "settings_wechatGuide3"],
      [
        "settings_simpleBlogSectionTitle",
        "simpleBlogDialog_desc",
        "delivery_blogHint",
      ],
      [
        "settings_blogRepoUrl",
        "settings_blogRepoUrlDesc",
        "publishCheck_readOnlyHint",
      ],
      [
        "settings_githubToken",
        "settings_githubTokenDesc",
        "settings_githubTokenPermission",
      ],
      ["settings_blogSiteUrl", "settings_blogSiteUrlDesc"],
      ["simpleBlogDialog_slugLabel", "simpleBlogDialog_slugDesc"],
      ["simpleBlogDialog_aliasesLabel", "simpleBlogDialog_aliasesDesc"],
    ],
  ],
  readingNotes: [
    "settings_tab_readingNotes",
    [
      [
        "settings_readingNotesTabWeread",
        "settings_wereadSectionDesc",
        "settings_wereadGuide3",
      ],
      [
        "settings_wereadApiKey",
        "settings_wereadApiKeyDesc",
        "settings_wereadApiKeyHint",
      ],
      ["wereadImport_title", "settings_wereadGuide1", "settings_wereadGuide2"],
      ["settings_wereadUpdateSkill", "settings_wereadSkillUpdateDesc"],
      ["settings_wereadImportFolder", "settings_wereadImportFolderDesc"],
      ["settings_wereadSaveCover", "settings_wereadSaveCoverDesc"],
      ["settings_wereadIncludeHot", "settings_wereadIncludeHotDesc"],
    ],
  ],
  imageHosting: [
    "settings_tab_imageHosting",
    [
      ["imageHosting_keepLocalCopy", "imageHosting_keepLocalCopyDesc"],
      ["imageHosting_repository", "imageHosting_repositoryDesc"],
      [
        "imageHosting_customDomainOptional",
        "imageHosting_githubCdnDesc",
        "imageHosting_qiniuDomainDesc",
      ],
      [
        "imageHosting_responseUrlJsonPath",
        "imageHosting_responseUrlJsonPathDesc",
      ],
    ],
  ],
  privacy: [
    "pref_privacy",
    [
      ["history_setting", "history_description"],
      ["guide_privacy", "index_privacyModeDesc", "pref_privacyNote"],
      ["statistics_participate", "statistics_description"],
    ],
  ],
  shortcuts: [
    "settings_tab_shortcuts",
    [
      ["settings_tab_shortcuts", "settings_shortcutsIntro"],
      ["settings_saveFile", "settings_saveFileDesc"],
      ["settings_toggleView", "settings_toggleViewDesc"],
      ["settings_toggleOutline", "settings_toggleOutlineDesc"],
      ["settings_toggleSidebar", "settings_toggleSidebarDesc"],
      ["settings_openKnowledgeBase", "settings_openKnowledgeBaseDesc"],
      ["settings_locateCurrentFile", "settings_locateCurrentFileDesc"],
      ["settings_openSettings", "settings_openSettingsDesc"],
      ["settings_toggleTheme", "settings_toggleThemeDesc"],
      ["settings_zoomUiIn", "settings_zoomUiInDesc"],
      ["settings_zoomUiOut", "settings_zoomUiOutDesc"],
      ["settings_zoomUiReset", "settings_zoomUiResetDesc"],
      ["settings_newNote", "settings_newNoteDesc"],
      ["settings_newFolder", "settings_newFolderDesc"],
      ["settings_newWindow", "settings_newWindowDesc"],
      ["settings_closeTab", "settings_closeTabDesc"],
      ["settings_aiEnhance", "settings_aiEnhanceDesc"],
      ["settings_undo", "settings_undoDesc"],
      ["settings_redo", "settings_redoDesc"],
      ["settings_openSearch", "settings_openSearchDesc"],
      ["settings_commandPalette", "settings_commandPaletteDesc"],
      ["settings_sidebarSearch", "settings_sidebarSearchDesc"],
      ["settings_nextMatch", "settings_nextMatchDesc"],
      ["settings_previousMatch", "settings_previousMatchDesc"],
      ["settings_closeActivePanel", "settings_closeActivePanelDesc"],
      ["settings_exportPdf", "settings_exportPdfDesc"],
      [
        "settings_cleanupUnusedAttachments",
        "settings_cleanupUnusedAttachmentsDesc",
      ],
    ],
  ],
  about: [
    "pref_about",
    [
      ["settings_updatesAutoCheck", "settings_updatesAutoCheckDesc"],
      ["settings_updatesAcceptBeta", "settings_updatesAcceptBetaDesc"],
      [
        "settings_updatesSectionTitle",
        "settings_updatesGuide1",
        "settings_updatesGuide2",
      ],
      ["pref_diag", "pref_desc"],
    ],
  ],
} satisfies Record<string, Topic>;
export type GuideTopic = keyof typeof guideTopics;
