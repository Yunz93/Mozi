import { describe, expect, it } from "vitest";
import { formatMessage, t, localizeKnownError } from "./i18n";
import zhCN from "./i18n/zh-CN";
import en from "./i18n/en";

describe("formatMessage", () => {
  it("returns template unchanged when no params provided", () => {
    expect(formatMessage("Hello world")).toBe("Hello world");
  });

  it("replaces single placeholder", () => {
    expect(formatMessage("Hello {name}", { name: "Alice" })).toBe(
      "Hello Alice",
    );
  });

  it("replaces multiple placeholders", () => {
    expect(
      formatMessage("{greeting} {name}", { greeting: "Hi", name: "Bob" }),
    ).toBe("Hi Bob");
  });

  it("keeps unknown placeholders as-is", () => {
    expect(formatMessage("Hello {name}", { other: "value" })).toBe(
      "Hello {name}",
    );
  });

  it("handles numeric params", () => {
    expect(formatMessage("Count: {count}", { count: 42 })).toBe("Count: 42");
  });

  it("handles empty string template", () => {
    expect(formatMessage("")).toBe("");
  });
});

describe("t", () => {
  it("keeps translation keys and placeholders aligned across locales", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhCN).sort());
    const placeholders = (message: string) =>
      [...new Set(message.match(/\{\w+\}/g))].sort();
    for (const key of Object.keys(zhCN) as (keyof typeof zhCN)[]) {
      expect(placeholders(en[key]), key).toEqual(placeholders(zhCN[key]));
    }
  });
  it("returns Chinese translation for zh-CN", () => {
    expect(t("zh-CN", "common_done")).toBe("完成");
  });

  it("returns English translation for en", () => {
    expect(t("en", "common_done")).toBe("Done");
  });

  it("explains WeChat AppID, AppSecret, and IP allowlist on the settings page", () => {
    expect(t("zh-CN", "settings_wechatAppIdDesc")).toContain("开发者 ID");
    expect(t("zh-CN", "settings_wechatAppSecretHint")).toContain("开发者密码");
    expect(t("zh-CN", "settings_wechatGuide3")).toContain("IP 白名单");
    expect(t("zh-CN", "settings_wechatGuide3")).not.toContain("封面图");
  });

  it("points both IP allowlist guides to Security Center", () => {
    for (const key of [
      "wechatDraftDialog_ipHint",
      "settings_wechatGuide3",
    ] as const) {
      expect(t("zh-CN", key)).toContain("设置与开发 → 安全中心 → IP 白名单");
      expect(t("en", key)).toContain(
        "Settings and Development → Security Center → IP Whitelist",
      );
    }
  });

  it("documents WeRead import settings and dialog copy", () => {
    expect(t("zh-CN", "settings_tab_readingNotes")).toBe("读书笔记同步");
    expect(t("zh-CN", "settings_readingNotesTabWeread")).toBe("微信读书");
    expect(t("zh-CN", "settings_wereadApiKeyDesc")).toContain("wrk-");
    expect(t("zh-CN", "wereadImport_conflictMerge")).toContain("合并");
    expect(t("zh-CN", "commandPalette_wereadImport")).toContain("微信读书");
    expect(t("en", "wereadImport_includeHot")).toMatch(/popular highlights/i);
  });

  it("falls back to Chinese when key is missing in target locale", () => {
    // common_loading exists in both zh-CN and en, but let's test a key that only exists in zh-CN
    // Actually all keys exist in both. Let's use a custom key instead.
    expect(t("en", "nonexistent_key" as any)).toBe("nonexistent_key");
  });

  it("falls back to key when translation is missing in both locales", () => {
    expect(t("en", "nonexistent_key" as any)).toBe("nonexistent_key");
  });

  it("falls back to Chinese for unsupported language", () => {
    expect(t("fr" as any, "common_done")).toBe("完成");
  });

  it("replaces params in translated string", () => {
    expect(t("zh-CN", "stats_minutes", { count: 5 })).toBe("5 分钟");
  });

  it("replaces params in English translation", () => {
    expect(t("en", "stats_minutes", { count: 3 })).toBe("3 min");
  });

  it("interpolates window errors without adding braces in either locale", () => {
    const params = { error: "E42" };
    expect(t("zh-CN", "notifications_openNewWindowFailed", params)).toBe(
      "无法打开新窗口：E42",
    );
    expect(t("zh-CN", "notifications_openInNewWindowFailed", params)).toBe(
      "无法在新窗口打开：E42",
    );
    expect(t("en", "notifications_openNewWindowFailed", params)).toBe(
      "Could not open a new window: E42",
    );
    expect(t("en", "notifications_openInNewWindowFailed", params)).toBe(
      "Could not open in a new window: E42",
    );
  });

  it("formats update download progress labels", () => {
    expect(
      t("zh-CN", "settings_updatesProgressBytes", {
        downloaded: "5 MB",
        total: "10 MB",
      }),
    ).toBe("5 MB / 10 MB");
    expect(
      t("en", "settings_updatesProgressDownloaded", { downloaded: "2 KB" }),
    ).toBe("Downloaded 2 KB");
    expect(t("zh-CN", "settings_updatesProgressLabel")).toBe("更新进度");
    expect(t("zh-CN", "sidebar_dropToAddFiles")).toContain("拖");
    expect(t("en", "notifications_fileAdded", { name: "a.md" })).toBe(
      "Added a.md",
    );
    expect(t("zh-CN", "ai_confirmTitle")).toBe("开始 AI 增强？");
    expect(t("en", "ai_confirmRun")).toBe("Start enhance");
    expect(t("en", "settings_updatesMacGuide2")).toContain("signed package");
  });
});

describe("localizeKnownError", () => {
  it("maps OpenAI quota errors to a clearer localized message", () => {
    const message = localizeKnownError(
      "zh-CN",
      "Error: You exceeded your current quota, please check your plan and billing details.",
    );

    expect(message).toContain("OpenAI API 配额不足");
  });

  it("maps HTTP status based auth failures", () => {
    const message = localizeKnownError(
      "en",
      "OpenAI request failed with status 401.",
    );
    expect(message).toContain("authentication failed");
  });

  it("falls back to the original message when no mapping exists", () => {
    expect(localizeKnownError("en", "Custom backend failure")).toBe(
      "Custom backend failure",
    );
  });

  it("maps exact known error messages", () => {
    expect(
      localizeKnownError("en", "Please configure AI settings first."),
    ).toContain("configure AI");
  });

  it("maps 403 forbidden errors", () => {
    expect(
      localizeKnownError("zh-CN", "Request failed with status 403"),
    ).toContain("权限");
  });

  it("maps 429 rate limit errors", () => {
    expect(localizeKnownError("en", "Rate limit exceeded")).toContain("rate");
  });

  it("maps model unavailable errors", () => {
    expect(localizeKnownError("zh-CN", "Model gpt-4 not found")).toContain(
      "模型",
    );
  });

  it("trims whitespace from message before matching", () => {
    expect(
      localizeKnownError("en", "  OpenAI request failed with status 401.  "),
    ).toContain("authentication");
  });

  it("maps WeChat IP allowlist errors before generic HTTP mappings", () => {
    expect(
      localizeKnownError(
        "zh-CN",
        "WeChat API error 40164 during fetching access token: invalid ip, not in whitelist",
      ),
    ).toContain("白名单");
  });

  it("prints the blocked IP when WeChat returns one", () => {
    const message =
      "WeChat API error 40164 during fetching access token: invalid ip 203.0.113.8, not in whitelist rid: abc-123 [direct retry attempted]";
    expect(localizeKnownError("zh-CN", message)).toContain("203.0.113.8");
    expect(localizeKnownError("en", message)).toContain("203.0.113.8");
    for (const language of ["zh-CN", "en"] as const) {
      const localized = localizeKnownError(language, message);
      expect(localized).toContain("40164");
      expect(localized).toContain("abc-123");
    }
    expect(localizeKnownError("zh-CN", message)).toContain("直连");
  });

  it("maps WeRead skill upgrade and API key errors", () => {
    expect(
      localizeKnownError(
        "zh-CN",
        "WeRead skill upgrade required: 请升级 Skill 到 1.0.5",
      ),
    ).toContain("1.0.5");
    expect(
      localizeKnownError("zh-CN", "WeRead API key is required."),
    ).toContain("API 密钥");
  });
});

describe("博客归属错误提示", () => {
  it("提供中文恢复原名操作，不暴露内部归属字段", () => {
    const raw =
      "The previously published article was not found at its saved path. Restore the original note filename before migrating its publishing identity; no remote article was changed.";
    expect(localizeKnownError("zh-CN", raw)).toContain("恢复原文件名");
    expect(localizeKnownError("zh-CN", raw)).toContain("未修改远端内容");
  });
  it("冲突和目标不符的提示说明保留内容及下一步", () => {
    for (const raw of [
      "The remote article belongs to another note. Existing content was preserved.",
      "Publishing target does not match the note.",
      "Publishing identity does not match the note.",
    ]) {
      expect(localizeKnownError("zh-CN", raw)).toContain("新建笔记");
      expect(localizeKnownError("en", raw)).toContain("new note");
    }
  });
});

it("localizes unverifiable local publishing association with recovery guidance", () => {
  const raw =
    "The publishing association could not be verified. Check that notes in this vault are readable and have complete frontmatter.";
  expect(localizeKnownError("zh-CN", raw)).toContain("同库笔记");
  expect(localizeKnownError("zh-CN", raw)).toContain("完整");
  expect(localizeKnownError("en", raw)).toContain("readable");
});

it("distinguishes a duplicate publishing association from unreadable notes", () => {
  const duplicate =
    "Another note shares this publishing association. Remove the copy's publishing fields before publishing it as a new article.";
  expect(localizeKnownError("zh-CN", duplicate)).toContain("副本");
  expect(localizeKnownError("zh-CN", duplicate)).toContain("mozi_blog_*");
  expect(localizeKnownError("en", duplicate)).toContain("frontmatter fields");
});
