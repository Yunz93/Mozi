// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { templateIds } from "../services/deliveryTemplates";
import { describe, expect, it, vi } from "vitest";

vi.mock("./previewImageCache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./previewImageCache")>();
  return {
    ...actual,
    resolvePreviewSource: vi.fn(async (src: string) => {
      if (
        src.startsWith("asset:") ||
        src.startsWith("file:") ||
        src.startsWith("tauri:")
      ) {
        return src;
      }
      if (src.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(src)) {
        return `blob:wechat-${src}`;
      }
      return src;
    }),
  };
});

import {
  applyWechatDraftPublishInput,
  extractWechatDraftDefaults,
  hydrateWechatPreviewImages,
  prepareWechatDraftPublish,
  stripLeadingWechatTitleHeading,
} from "./wechatPublish";
import { clearMarkdownCache, renderMarkdown } from "./markdown";

describe("extractWechatDraftDefaults", () => {
  it("摘要保留链接文字而不是替换占位符", () => {
    expect(
      extractWechatDraftDefaults(
        "阅读 [Example](https://example.com) 获取信息。",
        "/note.md",
      ).digest,
    ).toBe("阅读 Example 获取信息。");
  });
  it("prefers frontmatter values when available", () => {
    const defaults = extractWechatDraftDefaults(
      `---
title: 自定义标题
author: 张三
digest: 自定义摘要
content_source_url: https://example.com/source
show_cover_pic: false
wechat_cover_image: /covers/thumb.jpg
wechat_draft_media_id: MEDIA123
---

正文内容
`,
      "/tmp/post.md",
    );

    expect(defaults).toEqual({
      title: "自定义标题",
      author: "张三",
      digest: "自定义摘要",
      contentSourceUrl: "https://example.com/source",
      showCoverPic: false,
      coverImagePath: "/covers/thumb.jpg",
      existingDraftMediaId: "MEDIA123",
    });
  });

  it("falls back to file name and body excerpt", () => {
    const defaults = extractWechatDraftDefaults(
      `

第一段正文会被用来生成摘要。这里还有一些补充内容，保证摘要不是空字符串。

第二段内容。
`,
      "/notes/my-article.md",
    );

    expect(defaults.title).toBe("my-article");
    expect(defaults.author).toBe("");
    expect(defaults.digest).toContain("第一段正文会被用来生成摘要");
    expect(defaults.existingDraftMediaId).toBe("");
    expect(defaults.showCoverPic).toBe(true);
    expect(defaults.coverImagePath).toBe("");
  });
});

describe("applyWechatDraftPublishInput", () => {
  it("writes draft form fields into frontmatter and keeps the body", () => {
    const next = applyWechatDraftPublishInput(
      `---
title: old
---

正文
`,
      {
        title: "新标题",
        author: "李四",
        digest: "新摘要",
        contentSourceUrl: "https://example.com",
        showCoverPic: false,
        coverImagePath: "/covers/a.jpg",
      },
    );

    expect(next).toContain("title: 新标题");
    expect(next).toContain("author: 李四");
    expect(next).toContain("digest: 新摘要");
    expect(next).toContain("content_source_url: https://example.com");
    expect(next).toContain("show_cover_pic: false");
    expect(next).toContain("wechat_cover_image: /covers/a.jpg");
    expect(next).toContain("正文");

    expect(extractWechatDraftDefaults(next, "/tmp/post.md")).toEqual({
      title: "新标题",
      author: "李四",
      digest: "新摘要",
      contentSourceUrl: "https://example.com",
      showCoverPic: false,
      coverImagePath: "/covers/a.jpg",
      existingDraftMediaId: "",
    });
  });
});

describe("stripLeadingWechatTitleHeading", () => {
  it("removes the first H1 when it matches the draft title", () => {
    const host = document.createElement("div");
    host.innerHTML =
      '<h1 class="heading-1">墨知正式版发布</h1><p>正文</p><h1>后记</h1>';

    stripLeadingWechatTitleHeading(host, "墨知正式版发布");

    expect(host.querySelectorAll("h1")).toHaveLength(1);
    expect(host.querySelector("h1")?.textContent).toBe("后记");
    expect(host.textContent).toContain("正文");
  });

  it("keeps a leading H1 that is not the draft title", () => {
    const host = document.createElement("div");
    host.innerHTML = "<h1>章节标题</h1><p>正文</p>";

    stripLeadingWechatTitleHeading(host, "文章标题");

    expect(host.querySelector("h1")?.textContent).toBe("章节标题");
  });

  it("does not remove a matching H1 that is not the first block", () => {
    const host = document.createElement("div");
    host.innerHTML = "<p>引言</p><h1>文章标题</h1>";

    stripLeadingWechatTitleHeading(host, "文章标题");

    expect(host.querySelector("h1")?.textContent).toBe("文章标题");
  });
});

describe("prepareWechatDraftPublish", () => {
  it("示例文章的六款模板有不同的章节样式，预览和公众号正文保持一致", async () => {
    const currentFilePath = resolve(
      import.meta.dirname,
      "../../src-tauri/resources/sample-notes/04-发布排版示例.md",
    );
    const markdownContent = readFileSync(currentFilePath, "utf8");
    const headings = new Set<string>();
    const quotes = new Set<string>();
    const dividers = new Set<string>();
    const headers = new Set<string>();
    for (const palette of templateIds) {
      const prepared = await prepareWechatDraftPublish({
        files: [],
        currentFilePath,
        markdownContent,
        palette,
        settings: {
          previewFontFamily: "Arial",
          codeFontFamily: "Menlo",
          fontSize: 16,
          markdownStylePreset: "nord",
        },
      });
      expect(prepared.contentHtml).toBe(prepared.previewHtml);
      expect(prepared.unresolvedImages).toEqual([]);
      const article = document.createElement("article");
      article.innerHTML = prepared.previewHtml;
      expect(article.querySelector("h1")).toBeNull();
      expect(article.querySelector("h2")?.textContent).toContain(
        "六点的第一声响",
      );
      for (const [selector, styles] of [
        ["h2", headings],
        ["blockquote", quotes],
        ["hr", dividers],
        ["th", headers],
      ] as const) {
        const style = article.querySelector(selector)?.getAttribute("style");
        expect(style).toBeTruthy();
        styles.add(style!);
      }
    }
    expect(headings.size).toBe(6);
    expect(quotes.size).toBe(6);
    expect(dividers.size).toBe(4);
    expect(headers.size).toBe(4);
  });

  const prepareLinks = (markdownContent: string) =>
    prepareWechatDraftPublish({
      files: [],
      currentFilePath: "/notes/link-post.md",
      markdownContent,
      settings: {
        previewFontFamily: "Arial",
        codeFontFamily: "Menlo",
        fontSize: 16,
        markdownStylePreset: "nord",
      },
    });

  it.each([
    "[文字](https://example.com)",
    '<a href="https://example.com">文字</a>',
  ])(
    "keeps a copyable URL outside the external anchor: %s",
    async (markdown) => {
      const prepared = await prepareLinks(markdown);
      for (const html of [prepared.contentHtml, prepared.previewHtml]) {
        const host = document.createElement("div");
        host.innerHTML = html;
        const anchor = host.querySelector("a")!;
        expect(anchor.getAttribute("href")).toBe("https://example.com");
        expect(anchor.textContent).toBe("文字");
        expect(anchor.nextSibling?.nodeType).toBe(Node.TEXT_NODE);
        expect(anchor.nextSibling?.textContent).toBe("（https://example.com）");
        expect(host.textContent?.trim()).toBe("文字（https://example.com）");
      }
    },
  );

  it("escapes URL query parameters as text in content and preview", async () => {
    const href = "https://example.com/path?a=1&next=%3Ctag%3E";
    const prepared = await prepareLinks(`[查询](${href})`);
    for (const html of [prepared.contentHtml, prepared.previewHtml]) {
      const host = document.createElement("div");
      host.innerHTML = html;
      expect(host.querySelector("a")?.getAttribute("href")).toBe(href);
      expect(host.textContent?.trim()).toBe(`查询（${href}）`);
      expect(html).toContain("&amp;next=");
      expect(host.querySelector("tag")).toBeNull();
    }
  });

  it.each([
    "https://example.com",
    "[https://example.com](https://example.com/)",
    '<a href="https://example.com/">https://EXAMPLE.com</a>',
  ])(
    "does not repeat an address already used as link text: %s",
    async (markdown) => {
      const prepared = await prepareLinks(markdown);
      for (const html of [prepared.contentHtml, prepared.previewHtml]) {
        const host = document.createElement("div");
        host.innerHTML = html;
        expect(host.querySelectorAll("a")).toHaveLength(1);
        expect(host.textContent).not.toContain("（");
      }
    },
  );

  it("does not repeat an existing copyable suffix after an HTML link", async () => {
    const prepared = await prepareLinks(
      '<a href="https://example.com">文字</a>（https://example.com）',
    );
    for (const html of [prepared.contentHtml, prepared.previewHtml]) {
      const host = document.createElement("div");
      host.innerHTML = html;
      expect(host.textContent?.trim()).toBe("文字（https://example.com）");
    }
  });

  it("keeps WeChat article links unchanged", async () => {
    const prepared = await prepareLinks(
      "[公众号文章](https://mp.weixin.qq.com/s/article)",
    );
    for (const html of [prepared.contentHtml, prepared.previewHtml]) {
      const host = document.createElement("div");
      host.innerHTML = html;
      const anchor = host.querySelector("a")!;
      expect(anchor.getAttribute("href")).toBe(
        "https://mp.weixin.qq.com/s/article",
      );
      expect(anchor.getAttribute("tab")).toBe("innerlink");
      expect(host.textContent?.trim()).toBe("公众号文章");
    }
  });

  it("does not add addresses to local, wiki, fragment, or unsafe links", async () => {
    const prepared = await prepareLinks(
      '[本地](note.md)\n\n[[笔记]]\n\n[片段](#section)\n\n<a href="javascript:alert(1)">危险</a>\n\n<a href="mailto:test@example.com">邮箱</a>',
    );
    for (const html of [prepared.contentHtml, prepared.previewHtml]) {
      const host = document.createElement("div");
      host.innerHTML = html;
      expect(host.textContent).toContain("本地");
      expect(host.textContent).toContain("笔记");
      expect(host.textContent).toContain("片段");
      expect(host.textContent).toContain("危险");
      expect(host.textContent).not.toContain("（");
      expect(html).not.toContain("javascript:");
    }
  });

  it("applies the selected markdown style preset to the prepared HTML", async () => {
    const prepared = await prepareWechatDraftPublish({
      files: [],
      currentFilePath: "/notes/styled-post.md",
      markdownContent: "# 标题\n\n> 引用\n\n`code`",
      settings: {
        previewFontFamily: "Arial",
        codeFontFamily: "Menlo",
        fontSize: 16,
        markdownStylePreset: "topaz",
      },
    });

    expect(prepared.contentHtml).toContain('data-markdown-style="topaz"');
    expect(prepared.contentHtml).toContain("color: #1f6f6d");
    expect(prepared.contentHtml).toContain("color: #255f5d");
  });

  it("keeps markdown links as WeChat-compatible hyperlinks", async () => {
    const prepared = await prepareWechatDraftPublish({
      files: [],
      currentFilePath: "/notes/link-post.md",
      markdownContent: "[OpenAI](https://openai.com/)",
      settings: {
        previewFontFamily: "Arial",
        codeFontFamily: "Menlo",
        fontSize: 16,
        markdownStylePreset: "nord",
      },
    });

    expect(prepared.contentHtml).toContain('href="https://openai.com/"');
    expect(prepared.contentHtml).toContain('target="_blank"');
    expect(prepared.contentHtml).toContain('data-linktype="2"');
    expect(prepared.contentHtml).toContain('linktype="text"');
    expect(prepared.contentHtml).toContain('tab="outerlink"');
    expect(prepared.contentHtml).toContain('textvalue="OpenAI"');
  });

  it("does not send preview-only blank-line markers to WeChat drafts", async () => {
    clearMarkdownCache();
    const markdownContent = [
      "引言",
      "",
      "- 第一项",
      "",
      "- 第二项",
      "",
      "结尾",
    ].join("\n");
    const settings = {
      previewFontFamily: "Arial",
      codeFontFamily: "Menlo",
      fontSize: 16,
      markdownStylePreset: "nord" as const,
    };

    expect(
      renderMarkdown(markdownContent, {
        themeMode: "light",
        markdownStylePreset: "nord",
      }),
    ).toContain("preview-source-blank-line");

    const prepared = await prepareWechatDraftPublish({
      files: [],
      currentFilePath: "/notes/list-post.md",
      markdownContent,
      settings,
    });

    expect(prepared.contentHtml).not.toContain("preview-source-blank-line");
    expect(prepared.contentHtml).not.toMatch(/<li[^>]*>\s*<\/li>/);
    expect(prepared.contentHtml).toContain("第一项");
    expect(prepared.contentHtml).toContain("第二项");
    expect(prepared.previewHtml).toContain("第一项");
    expect(prepared.previewHtml).not.toContain("preview-source-blank-line");
  });

  it("keeps local image paths in preview HTML and placeholders in publish HTML", async () => {
    const prepared = await prepareWechatDraftPublish({
      files: [
        {
          id: "/notes/cover.png",
          name: "cover.png",
          type: "file",
          path: "/notes/cover.png",
        },
      ],
      rootFolderPath: "/notes",
      currentFilePath: "/notes/post.md",
      markdownContent:
        "![内联图](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB)\n\n![封面](cover.png)",
      settings: {
        previewFontFamily: "Arial",
        codeFontFamily: "Menlo",
        fontSize: 16,
        markdownStylePreset: "nord",
      },
    });

    expect(prepared.imageAssets).toHaveLength(1);
    expect(prepared.defaultCoverImagePath).toBe("/notes/cover.png");
    expect(prepared.contentHtml).toContain("__WECHAT_LOCAL_IMAGE_1__");
    expect(prepared.previewHtml).toContain("/notes/cover.png");
    expect(prepared.previewHtml).not.toContain('loading="lazy"');
    expect(prepared.contentHtml).not.toContain('loading="lazy"');
    expect(prepared.previewHtml).not.toContain("__WECHAT_LOCAL_IMAGE_1__");
    expect(prepared.unresolvedImages).toHaveLength(0);
  });

  it("strips a leading H1 that repeats the WeChat draft title", async () => {
    const prepared = await prepareWechatDraftPublish({
      files: [],
      currentFilePath: "/notes/release.md",
      markdownContent: `---
title: 墨知正式版发布：Live 模式、一键发布与小知助手
---

# 墨知正式版发布：Live 模式、一键发布与小知助手

最近抽空做了比较大的重构。

## 新功能
`,
      settings: {
        previewFontFamily: "Arial",
        codeFontFamily: "Menlo",
        fontSize: 16,
        markdownStylePreset: "nord",
      },
    });

    expect(prepared.contentHtml).not.toMatch(/<h1\b[^>]*>墨知正式版发布/);
    expect(prepared.previewHtml).not.toMatch(/<h1\b[^>]*>墨知正式版发布/);
    expect(prepared.contentHtml).toContain("最近抽空做了比较大的重构");
    expect(prepared.contentHtml).toMatch(/<h2\b[^>]*>新功能/);
  });

  it("keeps a leading H1 that differs from the draft title", async () => {
    const prepared = await prepareWechatDraftPublish({
      files: [],
      currentFilePath: "/notes/release.md",
      markdownContent: `---
title: 正式版发布说明
---

# 新功能一览

正文从这里开始。
`,
      settings: {
        previewFontFamily: "Arial",
        codeFontFamily: "Menlo",
        fontSize: 16,
        markdownStylePreset: "nord",
      },
    });

    expect(prepared.contentHtml).toMatch(/<h1\b[^>]*>新功能一览/);
    expect(prepared.contentHtml).toContain("正文从这里开始");
  });

  it("uses the explicit draft title when stripping a duplicate H1", async () => {
    const prepared = await prepareWechatDraftPublish({
      files: [],
      currentFilePath: "/notes/post.md",
      title: "自定义发布标题",
      markdownContent: "# 自定义发布标题\n\n正文内容",
      settings: {
        previewFontFamily: "Arial",
        codeFontFamily: "Menlo",
        fontSize: 16,
        markdownStylePreset: "nord",
      },
    });

    expect(prepared.contentHtml).not.toMatch(/<h1\b/);
    expect(prepared.contentHtml).toContain("正文内容");
  });
});

describe("hydrateWechatPreviewImages", () => {
  it("turns local attachment paths into blob URLs for the phone preview", async () => {
    const hydrated = await hydrateWechatPreviewImages(
      '<img src="/notes/cover.png" alt="封面">',
      "/notes/post.md",
    );

    expect(hydrated).toContain('src="blob:wechat-/notes/cover.png"');
    expect(hydrated).not.toContain('src="/notes/cover.png"');
  });

  it("keeps remote images and refuses Tauri asset protocol URLs", async () => {
    const hydrated = await hydrateWechatPreviewImages(
      [
        '<img src="https://cdn.example/a.png" alt="remote">',
        '<img src="asset://localhost/notes/cover.png" alt="asset">',
        '<img src="blob:already" alt="blob">',
      ].join(""),
      "/notes/post.md",
    );

    expect(hydrated).toContain('src="https://cdn.example/a.png"');
    expect(hydrated).toContain('src="asset://localhost/notes/cover.png"');
    expect(hydrated).toContain('src="blob:already"');
  });
});

it("交付标题跳过代码块，摘要保留双链别名和短标题", () => {
  const data = extractWechatDraftDefaults(
    "```sh\n# 注释\n```\n# 正文标题\n在 [[采访/江边|码头]] 读 [[笔记/晨报]]。",
    "/note.md",
  );
  expect(data.title).toBe("正文标题");
  expect(data.digest).toContain("在 码头 读 晨报");
});
