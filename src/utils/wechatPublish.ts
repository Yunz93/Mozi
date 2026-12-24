import { parseHeadings } from "./outline";
import { palettes, type Palette } from "../services/delivery";
import {
  createAttachmentResolverContext,
  resolveAttachmentTarget,
} from "./attachmentResolver";
import { generateFrontmatter, parseFrontmatter } from "./frontmatter";
import { renderMarkdown } from "./markdown";
import {
  getResolvedCodeFontFamily,
  getResolvedPreviewFontFamily,
} from "./fontSettings";
import {
  getMarkdownStyleTokens,
  normalizeMarkdownStylePreset,
} from "./markdownStyle";
import { getPathBasename } from "../app/appShellUtils";
import { isRemoteTarget } from "./publish/markdownAssetPipeline";
import {
  isUsablePreviewDisplaySrc,
  resolvePreviewSource,
} from "./previewImageCache";
import type { AppSettings, FileNode, Frontmatter } from "../types";

export interface WechatDraftDefaults {
  palette?: Palette;
  account?: string;
  title: string;
  author: string;
  digest: string;
  contentSourceUrl: string;
  showCoverPic: boolean;
  coverImagePath: string;
  existingDraftMediaId: string;
}

export interface WechatDraftPublishInput {
  palette?: Palette;
  account?: string;
  title: string;
  author: string;
  digest: string;
  contentSourceUrl: string;
  showCoverPic: boolean;
  coverImagePath: string;
  existingDraftMediaId?: string | null;
}

export interface WechatImageAsset {
  placeholder: string;
  sourcePath?: string;
  sourceUrl?: string;
}

export interface PreparedWechatDraftPublish {
  contentHtml: string;
  /** Styled HTML for the in-app phone preview; image srcs are still local/remote URLs. */
  previewHtml: string;
  imageAssets: WechatImageAsset[];
  localLinkCount?: number;
  unresolvedImages: string[];
  /** 正文首图解析成功时，供未设置封面的草稿使用。 */
  defaultCoverImagePath: string;
}

interface PrepareWechatDraftPublishOptions {
  palette?: Palette;
  files: FileNode[];
  rootFolderPath?: string | null;
  currentFilePath: string;
  markdownContent: string;
  /** Draft title shown by WeChat; used to drop a duplicate leading H1. */
  title?: string;
  settings: Pick<
    AppSettings,
    "previewFontFamily" | "codeFontFamily" | "fontSize" | "markdownStylePreset"
  >;
}

const IMAGE_FILE_PATTERN = /\.(png|jpe?g|gif|svg|webp|bmp|avif)$/i;

function stripMarkdownExtension(fileName: string): string {
  return fileName.replace(/\.(md|markdown)$/i, "");
}

function resolveTitle(
  frontmatter: Frontmatter | null,
  currentFilePath: string,
  body: string,
): string {
  const title =
    typeof frontmatter?.title === "string" ? frontmatter.title.trim() : "";
  if (title) {
    return title;
  }

  const heading = parseHeadings(body).find((h) => h.level === 1)?.text;
  return (
    heading ||
    stripMarkdownExtension(getPathBasename(currentFilePath)) ||
    "Untitled"
  );
}

function resolveDigest(frontmatter: Frontmatter | null, body: string): string {
  const frontmatterDigest =
    typeof frontmatter?.digest === "string"
      ? frontmatter.digest.trim()
      : typeof frontmatter?.description === "string"
        ? frontmatter.description.trim()
        : "";

  if (frontmatterDigest) {
    return frontmatterDigest;
  }

  const plainText = body
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/!\[\[[^\]]+\]\]/g, " ")
    .replace(
      /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
      (_, target: string, label?: string) =>
        label || target.split("#")[0].split("/").pop() || target,
    )
    .replace(/[*_>#-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return plainText.slice(0, 120);
}

export function extractWechatDraftDefaults(
  markdownContent: string,
  currentFilePath: string,
): WechatDraftDefaults {
  const { frontmatter, body } = parseFrontmatter(markdownContent);

  return {
    title: resolveTitle(frontmatter, currentFilePath, body),
    author:
      typeof frontmatter?.author === "string" ? frontmatter.author.trim() : "",
    digest: resolveDigest(frontmatter, body),
    contentSourceUrl:
      typeof frontmatter?.content_source_url === "string"
        ? frontmatter.content_source_url.trim()
        : "",
    showCoverPic: frontmatter?.show_cover_pic === false ? false : true,
    coverImagePath:
      typeof frontmatter?.wechat_cover_image === "string"
        ? frontmatter.wechat_cover_image.trim()
        : "",
    existingDraftMediaId:
      typeof frontmatter?.wechat_draft_media_id === "string"
        ? frontmatter.wechat_draft_media_id.trim()
        : "",
  };
}

export function applyWechatDraftPublishInput(
  markdownContent: string,
  input: Pick<
    WechatDraftPublishInput,
    | "title"
    | "author"
    | "digest"
    | "contentSourceUrl"
    | "showCoverPic"
    | "coverImagePath"
  >,
): string {
  const { frontmatter, body } = parseFrontmatter(markdownContent);
  const nextFrontmatter: Frontmatter = {
    ...(frontmatter || {}),
    title: input.title.trim(),
    author: input.author.trim(),
    digest: input.digest.trim(),
    content_source_url: input.contentSourceUrl.trim(),
    show_cover_pic: input.showCoverPic,
    wechat_cover_image: input.coverImagePath.trim(),
  };

  if (!nextFrontmatter.author) {
    delete nextFrontmatter.author;
  }
  if (!nextFrontmatter.digest) {
    delete nextFrontmatter.digest;
  }
  if (!nextFrontmatter.content_source_url) {
    delete nextFrontmatter.content_source_url;
  }
  if (!nextFrontmatter.wechat_cover_image) {
    delete nextFrontmatter.wechat_cover_image;
  }

  return `${generateFrontmatter(nextFrontmatter)}${body}`;
}

function isWechatPublishableHref(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function resolveWechatLinkTab(value: string): "innerlink" | "outerlink" {
  try {
    const url = new URL(value);
    return url.hostname === "mp.weixin.qq.com" ||
      url.hostname.endsWith(".mp.weixin.qq.com")
      ? "innerlink"
      : "outerlink";
  } catch {
    return "outerlink";
  }
}

function linkTextShowsUrl(text: string, href: string): boolean {
  try {
    return new URL(text).href === new URL(href).href;
  } catch {
    return false;
  }
}

function isImagePath(value: string): boolean {
  return IMAGE_FILE_PATTERN.test(value);
}

function normalizeWechatTitleText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function firstMeaningfulChild(host: ParentNode): ChildNode | null {
  for (const child of Array.from(host.childNodes)) {
    if (child.nodeType === Node.COMMENT_NODE) {
      continue;
    }
    if (child.nodeType === Node.TEXT_NODE && !child.textContent?.trim()) {
      continue;
    }
    return child;
  }
  return null;
}

/**
 * WeChat already renders the draft title above the article body.
 * Drop the first H1 when it repeats that title so the published HTML
 * and in-app phone preview do not show two identical headings.
 */
export function stripLeadingWechatTitleHeading(
  host: HTMLElement,
  title: string,
): void {
  const normalizedTitle = normalizeWechatTitleText(title);
  if (!normalizedTitle) {
    return;
  }

  const first = firstMeaningfulChild(host);
  if (!(first instanceof HTMLElement) || first.tagName !== "H1") {
    return;
  }

  if (normalizeWechatTitleText(first.textContent ?? "") === normalizedTitle) {
    first.remove();
  }
}

function setInlineStyle(
  element: HTMLElement,
  styles: Record<string, string | null | undefined>,
): void {
  Object.entries(styles).forEach(([key, value]) => {
    if (value === null || value === undefined || value === "") {
      element.style.removeProperty(key);
      return;
    }
    element.style.setProperty(key, value);
  });
}

function applyWechatPreviewStyles(
  host: HTMLDivElement,
  settings: Pick<
    AppSettings,
    "previewFontFamily" | "codeFontFamily" | "fontSize" | "markdownStylePreset"
  >,
): void {
  const markdownStylePreset = normalizeMarkdownStylePreset(
    settings.markdownStylePreset,
  );
  const tokens = getMarkdownStyleTokens(markdownStylePreset, "light");
  const previewFontFamily = getResolvedPreviewFontFamily(settings);
  const codeFontFamily = getResolvedCodeFontFamily(settings);
  const previewFontSize = `${settings.fontSize}px`;
  const codeFontSize = `${Math.max(12, settings.fontSize - 2)}px`;
  const headingColors = [
    tokens.heading1,
    tokens.heading2,
    tokens.heading3,
    tokens.heading4,
    tokens.heading5,
    tokens.heading6,
  ];

  host.setAttribute("data-markdown-style", markdownStylePreset);

  setInlineStyle(host, {
    "font-family": previewFontFamily,
    "font-size": previewFontSize,
    "line-height": "1.95",
    color: tokens.text,
    "overflow-wrap": "anywhere",
    "word-break": "break-word",
  });

  const blockElements = Array.from(
    host.querySelectorAll<HTMLElement>("p, ul, ol, blockquote, pre, table, hr"),
  );
  blockElements.forEach((element) => {
    if (!element.style.marginTop) element.style.marginTop = "1em";
    if (!element.style.marginBottom) element.style.marginBottom = "1em";
  });

  host
    .querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")
    .forEach((heading) => {
      const headingLevel = Number(heading.tagName.slice(1));
      const fontSizes = ["2.1em", "1.7em", "1.4em", "1.18em", "1em", "0.92em"];
      setInlineStyle(heading, {
        color: headingColors[headingLevel - 1] ?? tokens.accent,
        "letter-spacing": "0.01em",
        "font-weight": tokens.headingWeight,
        "line-height": "1.35",
        "margin-top": headingLevel === 1 ? "1.1em" : "1em",
        "margin-bottom": "0.55em",
        "font-size": fontSizes[headingLevel - 1] ?? "1em",
      });

      if (headingLevel === 2) {
        setInlineStyle(heading, {
          "padding-bottom": "0.3em",
          "border-bottom": `1px solid ${tokens.headingBorder}`,
        });
      }
    });

  host.querySelectorAll<HTMLAnchorElement>("a").forEach((link) => {
    const href = link.getAttribute("href")?.trim() || "";
    if (isWechatPublishableHref(href)) {
      const tab = resolveWechatLinkTab(href);
      link.setAttribute("target", "_blank");
      link.setAttribute("data-linktype", "2");
      link.setAttribute("linktype", "text");
      link.setAttribute("tab", tab);
      const textValue = link.textContent?.trim();
      if (textValue) {
        link.setAttribute("textvalue", textValue);
      }
      if (tab === "outerlink" && !linkTextShowsUrl(textValue ?? "", href)) {
        const address = `（${href}）`;
        let followingText = "";
        for (
          let sibling = link.nextSibling;
          sibling && followingText.trimStart().length < address.length;
          sibling = sibling.nextSibling
        ) {
          followingText += sibling.textContent ?? "";
        }
        // 地址放在链接标签之外，微信移除超链接后仍可选中复制；不重复已有后缀。
        if (!followingText.trimStart().startsWith(address)) {
          link.after(host.ownerDocument.createTextNode(address));
        }
      }
    }

    setInlineStyle(link, {
      color: tokens.link,
      "text-decoration": "underline",
      "text-decoration-thickness": "1.5px",
      "text-underline-offset": "0.12em",
    });
  });

  host.querySelectorAll<HTMLElement>("blockquote").forEach((blockquote) => {
    setInlineStyle(blockquote, {
      "border-left": `4px solid ${tokens.headingBorder}`,
      color: tokens.quoteText,
      background: tokens.quoteBg,
      "border-radius": "0 14px 14px 0",
      padding: "0.9rem 1rem",
      margin: "1rem 0",
    });
  });

  host.querySelectorAll<HTMLElement>("code").forEach((code) => {
    const parentPre = code.closest("pre");
    if (parentPre) {
      setInlineStyle(code, {
        background: "transparent",
        padding: "0",
        "border-radius": "0",
        "font-family": codeFontFamily,
        "font-size": codeFontSize,
        color: "inherit",
      });
      return;
    }

    setInlineStyle(code, {
      background: tokens.codeBg,
      border: `1px solid ${tokens.codeBorder}`,
      "border-radius": "0.45rem",
      padding: "0.15rem 0.35rem",
      "font-family": codeFontFamily,
      "font-size": codeFontSize,
      color: tokens.codeText,
    });
  });

  host.querySelectorAll<HTMLElement>("pre").forEach((pre) => {
    setInlineStyle(pre, {
      background: tokens.codeBg,
      color: tokens.codeText,
      border: `1px solid ${tokens.codeBorder}`,
      "border-radius": "1rem",
      padding: "1rem 1.1rem",
      overflow: "auto",
      "max-width": "100%",
      "box-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.55)",
      "line-height": "1.75",
      margin: "1rem 0",
    });
  });

  host.querySelectorAll<HTMLElement>("table").forEach((table) => {
    setInlineStyle(table, {
      width: "100%",
      "max-width": "100%",
      "border-collapse": "collapse",
      color: tokens.text,
      margin: "1rem 0",
      "font-size": "0.95em",
    });
  });

  host.querySelectorAll<HTMLElement>("thead tr").forEach((row) => {
    setInlineStyle(row, {
      background: tokens.tableHeaderBg,
    });
  });

  host.querySelectorAll<HTMLElement>("tbody tr").forEach((row, index) => {
    setInlineStyle(row, {
      background: index % 2 === 0 ? "transparent" : tokens.tableRowAltBg,
      "border-top": `1px solid ${tokens.border}`,
    });
  });

  host.querySelectorAll<HTMLElement>("th").forEach((cell) => {
    setInlineStyle(cell, {
      background: tokens.tableHeaderBg,
      color: tokens.text,
      "font-weight": "600",
      border: `1px solid ${tokens.border}`,
      padding: "0.55rem 0.75rem",
      "text-align": "left",
    });
  });

  host.querySelectorAll<HTMLElement>("td").forEach((cell) => {
    setInlineStyle(cell, {
      border: `1px solid ${tokens.border}`,
      padding: "0.55rem 0.75rem",
    });
  });

  host.querySelectorAll<HTMLElement>("ul, ol").forEach((list) => {
    setInlineStyle(list, {
      "padding-left": "2rem",
      margin: "0.5rem 0",
    });
  });

  host.querySelectorAll<HTMLElement>("li").forEach((listItem) => {
    setInlineStyle(listItem, {
      "margin-top": "0.2rem",
      "margin-bottom": "0.2rem",
    });
  });

  host.querySelectorAll<HTMLHRElement>("hr").forEach((rule) => {
    setInlineStyle(rule, {
      border: "none",
      "border-top": `1px solid ${tokens.headingBorder}`,
      margin: "1.5rem 0",
    });
  });

  host.querySelectorAll<HTMLElement>("strong").forEach((strong) => {
    setInlineStyle(strong, {
      color: tokens.strong,
      "font-weight": "700",
    });
  });

  host.querySelectorAll<HTMLElement>("em").forEach((emphasis) => {
    setInlineStyle(emphasis, {
      color: tokens.emphasis,
    });
  });

  host.querySelectorAll<HTMLElement>("del, s").forEach((deleted) => {
    setInlineStyle(deleted, {
      color: tokens.strikethrough,
      "text-decoration": "line-through",
    });
  });

  host.querySelectorAll<HTMLElement>("mark").forEach((mark) => {
    setInlineStyle(mark, {
      background: tokens.markBg,
      color: tokens.markText,
      padding: "0.1rem 0.2rem",
      "border-radius": "0.25rem",
    });
  });

  host.querySelectorAll<HTMLElement>("img").forEach((image) => {
    setInlineStyle(image, {
      display: "block",
      "max-width": "100%",
      height: "auto",
      margin: "1rem auto",
      "border-radius": "1rem",
      "box-shadow": "0 16px 40px rgba(15, 23, 42, 0.08)",
    });
  });
}

export async function prepareWechatDraftPublish(
  options: PrepareWechatDraftPublishOptions,
): Promise<PreparedWechatDraftPublish> {
  const { files, rootFolderPath, currentFilePath, markdownContent, settings } =
    options;

  if (typeof document === "undefined") {
    throw new Error(
      "WeChat publish preparation requires a browser environment.",
    );
  }

  const { frontmatter, body } = parseFrontmatter(markdownContent);
  const draftTitle =
    options.title?.trim() || resolveTitle(frontmatter, currentFilePath, "");
  const markdownStylePreset = normalizeMarkdownStylePreset(
    settings.markdownStylePreset,
  );
  const renderedHtml = renderMarkdown(body, {
    themeMode: "light",
    markdownStylePreset,
    preserveSourceBlankLines: false,
  });
  const host = document.createElement("div");
  host.innerHTML = renderedHtml;
  stripLeadingWechatTitleHeading(host, draftTitle);

  const attachmentResolverContext = createAttachmentResolverContext(
    files,
    rootFolderPath,
    currentFilePath,
  );
  const imageAssets: WechatImageAsset[] = [];
  const unresolvedImages: string[] = [];
  const assetBySource = new Map<string, string>();
  let placeholderIndex = 0;

  const registerImageAsset = (asset: Omit<WechatImageAsset, "placeholder">) => {
    const assetKey = asset.sourcePath
      ? `path:${asset.sourcePath}`
      : `url:${asset.sourceUrl}`;
    const existingPlaceholder = assetBySource.get(assetKey);
    if (existingPlaceholder) {
      return existingPlaceholder;
    }

    placeholderIndex += 1;
    const placeholder = `__WECHAT_LOCAL_IMAGE_${placeholderIndex}__`;
    imageAssets.push({ placeholder, ...asset });
    assetBySource.set(assetKey, placeholder);
    return placeholder;
  };

  const wikiEmbeds = Array.from(
    host.querySelectorAll<HTMLAnchorElement>("a[data-wiki-embed]"),
  );
  for (const embed of wikiEmbeds) {
    const target =
      embed.getAttribute("data-wiki-target")?.trim() ||
      embed.getAttribute("data-wikilink")?.trim() ||
      "";
    if (!target) {
      unresolvedImages.push("");
      continue;
    }

    const resolved = await resolveAttachmentTarget(
      attachmentResolverContext,
      target,
    );
    if (!resolved || !isImagePath(resolved.name)) {
      unresolvedImages.push(target);
      continue;
    }

    const image = document.createElement("img");
    image.setAttribute(
      "alt",
      embed.getAttribute("data-wiki-label")?.trim() || resolved.name,
    );
    applyWechatImageSource(
      image,
      registerImageAsset({ sourcePath: resolved.path }),
      {
        sourcePath: resolved.path,
      },
    );
    embed.replaceWith(image);
  }

  const images = Array.from(host.querySelectorAll<HTMLImageElement>("img"));
  for (const image of images) {
    // 离屏导出或粘贴时没有可见视口，不能依赖进入视口触发图片加载。
    image.removeAttribute("loading");
    const src = image.getAttribute("src")?.trim() || "";
    if (
      !src ||
      src.startsWith("__WECHAT_LOCAL_IMAGE_") ||
      image.hasAttribute("data-wechat-placeholder")
    ) {
      continue;
    }

    if (src.startsWith("data:")) {
      continue;
    }

    if (isRemoteTarget(src)) {
      applyWechatImageSource(image, registerImageAsset({ sourceUrl: src }), {
        sourceUrl: src,
      });
      continue;
    }

    const resolved = await resolveAttachmentTarget(
      attachmentResolverContext,
      src,
    );
    if (!resolved || !isImagePath(resolved.name)) {
      unresolvedImages.push(src);
      continue;
    }

    applyWechatImageSource(
      image,
      registerImageAsset({ sourcePath: resolved.path }),
      {
        sourcePath: resolved.path,
      },
    );
  }

  applyWechatPreviewStyles(host, settings);
  let localLinkCount = 0;
  if (options.palette) {
    const accent = palettes[options.palette];
    for (const el of host.querySelectorAll<HTMLElement>(
      "h1,h2,h3,h4,h5,h6,blockquote,a",
    )) {
      if (el.tagName === "BLOCKQUOTE") {
        el.style.borderLeftColor = accent;
        el.style.backgroundColor = accent + "0e";
      } else el.style.color = accent;
      if (el.tagName === "H2") {
        el.style.borderBottom =
          options.palette === "night" ? "none" : "1px solid " + accent + "50";
        if (options.palette === "bamboo") {
          el.style.borderLeft = "4px solid " + accent;
          el.style.paddingLeft = ".6em";
        }
        if (options.palette === "night") {
          el.style.backgroundColor = accent;
          el.style.color = "white";
          el.style.padding = ".35em .65em";
        }
      }
    }
    for (const a of host.querySelectorAll<HTMLAnchorElement>("a"))
      if (!isWechatPublishableHref(a.getAttribute("href") ?? "")) {
        localLinkCount++;
        a.replaceWith(a.textContent ?? "");
      }
  }
  const previewHost = host.cloneNode(true) as HTMLDivElement;
  previewHost
    .querySelectorAll("[data-wechat-placeholder]")
    .forEach((element) => element.removeAttribute("data-wechat-placeholder"));
  const previewHtml = previewHost.outerHTML;
  swapPreviewSourcesForPlaceholders(host);

  const imageSources = new Set(
    imageAssets.map((asset) => asset.sourcePath || asset.sourceUrl),
  );
  const defaultCoverImagePath =
    Array.from(previewHost.querySelectorAll("img"))
      .map((image) => image.getAttribute("src") || "")
      .find((source) => imageSources.has(source)) || "";

  return {
    contentHtml: host.outerHTML,
    previewHtml,
    imageAssets,
    unresolvedImages,
    localLinkCount,
    defaultCoverImagePath,
  };
}

function applyWechatImageSource(
  image: HTMLImageElement,
  placeholder: string,
  asset: Omit<WechatImageAsset, "placeholder">,
): void {
  const previewSrc = asset.sourceUrl || asset.sourcePath || placeholder;
  image.setAttribute("src", previewSrc);
  image.setAttribute("data-wechat-placeholder", placeholder);
}

function swapPreviewSourcesForPlaceholders(host: HTMLElement): void {
  host
    .querySelectorAll<HTMLImageElement>("img[data-wechat-placeholder]")
    .forEach((image) => {
      const placeholder = image.getAttribute("data-wechat-placeholder");
      if (!placeholder) return;
      image.setAttribute("src", placeholder);
      image.removeAttribute("data-wechat-placeholder");
    });
}

/** Convert local file paths in preview HTML so the phone frame can render them. */
export async function hydrateWechatPreviewImages(
  previewHtml: string,
  sourceFilePath?: string,
): Promise<string> {
  if (typeof document === "undefined") return previewHtml;
  const wrap = document.createElement("div");
  wrap.innerHTML = previewHtml;
  const images = Array.from(wrap.querySelectorAll<HTMLImageElement>("img"));
  if (images.length === 0) return previewHtml;

  await Promise.all(
    images.map(async (image) => {
      const src = image.getAttribute("src")?.trim() || "";
      if (!src || isUsablePreviewDisplaySrc(src)) return;

      try {
        const resolved = await resolvePreviewSource(src, sourceFilePath);
        if (!isUsablePreviewDisplaySrc(resolved)) return;
        image.setAttribute("src", resolved);
      } catch {
        // Keep the original path; the preview still shows alt text.
      }
    }),
  );

  return wrap.innerHTML;
}
