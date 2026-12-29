import type { MountedExportRasterHost } from "./exportRasterHost";

// html2canvas 不读取 ::marker 的颜色。把常规项目符号交给伪元素绘制，保留特殊编号和待办。
function prepareListMarkers(article: HTMLElement): void {
  // 截图时原生复选框会被重绘为灰色，改用即时预览的静态勾选样式。
  for (const input of article.querySelectorAll<HTMLInputElement>(
    "input.task-list-item-checkbox",
  )) {
    const box = document.createElement("span");
    box.className = "cm-live-preview-task";
    box.dataset.checked = String(input.checked);
    input.replaceWith(box);
  }
  for (const list of article.querySelectorAll("ul, ol")) {
    const ordered = list instanceof HTMLOListElement;
    if (ordered && (list.reversed || (list.type && list.type !== "1")))
      continue;
    let index = ordered ? list.start : 1;
    for (const item of list.children) {
      if (!(item instanceof HTMLLIElement)) continue;
      if (item.hasAttribute("value")) index = item.value;
      if (!item.classList.contains("task-list-item")) {
        item.dataset.pngMarker = ordered ? `${index}.` : "•";
      }
      index++;
    }
  }
}

/** 只读取当前文稿的版面，不复制预览节点，以免带入折叠状态、临时控件或未加载的附件。 */
export function applyLongImageLayout({
  host,
  renderTarget,
}: MountedExportRasterHost): void {
  const article = renderTarget.querySelector<HTMLElement>(
    "article.preview-pane-document",
  );
  if (!article) return;

  const preview = document.querySelector<HTMLElement>(
    ".preview-scroll-container article.preview-pane-document",
  );
  const source = preview?.clientWidth
    ? preview
    : document.querySelector<HTMLElement>(
        ".editor-pane-layout[data-density] .editor-pane-sheet",
      );

  if (source?.clientWidth) {
    const css = getComputedStyle(source);
    const metric = (key: string) => css.getPropertyValue(key).trim();
    const compact = source.closest('[data-density="compact"]');
    const lineHeight =
      metric("--preview-line-height") || (compact ? "1.85" : "1.95");
    // 克隆窗口按图片宽度重新计算媒体查询，需固定原文的行高与版心宽度。
    host.style.width = `${source.getBoundingClientRect().width}px`;
    renderTarget.style.maxWidth = "none";
    renderTarget.style.padding = "0";
    article.style.setProperty("--preview-line-height", lineHeight);
    article.style.lineHeight = lineHeight;
    article.style.paddingInline = metric("--pane-content-px");
    article.style.paddingTop = metric("--pane-content-top");
    // 底部只留纸张边距，排除阅读时额外的滚动空间。
    article.style.paddingBottom = metric("--pane-content-bottom");
    const heading = source.querySelector("h1");
    if (heading) {
      const size = getComputedStyle(heading).fontSize;
      article
        .querySelectorAll<HTMLElement>("h1")
        .forEach((el) => (el.style.fontSize = size));
    }
  }

  prepareListMarkers(article);
  // 仅在本次长图捕获期间覆盖独立 HTML 的默认排版。
  const style = document.createElement("style");
  style.textContent = `
    /* html2canvas 用 1px 行内图片测量字体基线，全局 img 块级重置会让文字偏下。 */
    body > div[style*="visibility: hidden"] > img[width="1"][height="1"] {
      display: inline;
    }
    .mp-export-raster-host .export-document .markdown-body {
      letter-spacing: normal;
      min-width: 0;
    }
    .mp-export-raster-host .export-document .markdown-body .preview-source-blank-line {
      height: 1lh;
    }
    .mp-export-raster-host .export-document .markdown-body .preview-source-blank-line + * {
      margin-top: 0;
    }
    .mp-export-raster-host .export-document .markdown-body > :has(+ .preview-source-blank-line) {
      margin-bottom: 0;
    }
    .mp-export-raster-host .export-document .markdown-body blockquote :is(p, li) {
      color: inherit;
    }
    .mp-export-raster-host .export-document .markdown-body :is(ul, ol).mp-export-raster-list {
      padding-left: 2rem;
      list-style-position: outside;
    }
    .mp-export-raster-host .export-document .markdown-body li > :is(ul, ol),
    .mp-export-raster-host .export-document .markdown-body li + li,
    .mp-export-raster-host .export-document .markdown-body .task-list-item + .task-list-item {
      margin-block: 0;
    }
    .mp-export-raster-host .export-document .markdown-body li[data-png-marker] {
      position: relative;
      list-style: none;
    }
    .mp-export-raster-host .export-document .markdown-body li[data-png-marker]::before {
      content: attr(data-png-marker);
      position: absolute;
      white-space: nowrap;
      width: max-content;
      right: calc(100% + 0.5rem);
      top: 0;
      color: ${getComputedStyle(article).getPropertyValue("--mp-doc-list-marker")};
    }
    .mp-export-raster-host .export-document .markdown-body .task-list-item {
      padding-left: max(0px, calc(1.5em - 1.18rem));
    }
    .mp-export-raster-host .export-document .markdown-body .cm-live-preview-task {
      position: absolute;
      left: -1.18rem;
      top: calc((1lh - 1em) / 2);
      bottom: auto;
      margin: 0;
      line-height: inherit;
    }
    .mp-export-raster-host .export-document .markdown-body .mp-export-raster-code > span {
      background: ${getComputedStyle(article).getPropertyValue("--mp-doc-code-bg")};
      padding-inline: 0;
      padding-block: 0.15rem;
      border-radius: 0;
    }
    .mp-export-raster-host .export-document .markdown-body .mp-export-raster-code > span:first-child {
      padding-left: 0.35rem;
      border-radius: 0.45rem 0 0 0.45rem;
    }
    .mp-export-raster-host .export-document .markdown-body .mp-export-raster-code > span:last-child {
      padding-right: 0.35rem;
      border-top-right-radius: 0.45rem;
      border-bottom-right-radius: 0.45rem;
    }
    .mp-export-raster-host .export-document .markdown-body img {
      content-visibility: visible;
    }
    .mp-export-raster-host .export-document .markdown-body .mp-shiki-block > pre.shiki {
      background: inherit !important;
    }
  `;
  host.appendChild(style);
  article
    .querySelectorAll<HTMLElement>(".mp-shiki-block > pre.shiki")
    .forEach((pre) => {
      const wrapper = pre.parentElement;
      if (wrapper && pre.style.backgroundColor) {
        wrapper.style.backgroundColor = pre.style.backgroundColor;
      }
    });
}
