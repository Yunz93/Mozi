import { parseMarkdownDestination } from "./markdownDestination";

/**
 * CommonMark / Lezer stop a bare destination at the first space. These
 * collectors keep the full `![alt](dest)` / `[label](dest)` span, including
 * leading space after `(` and spaces inside the path.
 */
export const MARKDOWN_IMAGE_INLINE_RE =
  /!\[((?:\\.|[^\\\]])*)\]\(\s*(<[^>\n]+>|[^)\n]+)\s*\)/g;
export const MARKDOWN_LINK_INLINE_RE =
  /(?<!!)\[((?:\\.|[^\\\]])*)\]\(\s*(<[^>\n]+>|[^)\n]+)\s*\)/g;

export interface MarkdownInlineRange {
  from: number;
  to: number;
  alt: string;
  url: string;
  urlFrom: number;
  urlTo: number;
}

function collectInlineRanges(
  pattern: RegExp,
  docText: string,
  from: number,
  to: number,
): MarkdownInlineRange[] {
  const slice = docText.slice(from, to);
  const results: MarkdownInlineRange[] = [];
  // 只在候选起点判断链接前是否有 !，避免 WKWebView 对每个编码字符做后顾匹配。
  const marker = pattern === MARKDOWN_IMAGE_INLINE_RE ? "![" : "[";
  const re = new RegExp(pattern.source, "y");
  let cursor = 0;
  while (cursor < slice.length) {
    const start = slice.indexOf(marker, cursor);
    if (start < 0) break;
    re.lastIndex = start;
    const match = re.exec(slice);
    cursor = match ? re.lastIndex : start + 1;
    if (!match) continue;
    const full = match[0];
    const rawAlt = match[1] ?? "";
    const alt = rawAlt.replace(/\\([\\[\]])/g, "$1");
    const destRaw = match[2] ?? "";
    const fullFrom = from + match.index;
    const fullTo = fullFrom + full.length;
    const parsed = parseMarkdownDestination(destRaw);
    if (!parsed.path) continue;

    // 从左括号跳过空白及可选的尖括号，避免用整段 Base64 做子串搜索。
    let offset = marker.length + rawAlt.length + 2;
    while (/\s/.test(full[offset])) offset++;
    if (parsed.angleBrackets) {
      offset++;
      while (/\s/.test(full[offset])) offset++;
    }
    const pathFrom = fullFrom + offset;
    const pathTo = pathFrom + parsed.path.length;

    results.push({
      from: fullFrom,
      to: fullTo,
      alt,
      url: parsed.path,
      urlFrom: pathFrom,
      urlTo: pathTo,
    });
  }
  return results;
}

export function collectMarkdownImageRanges(
  docText: string,
  from = 0,
  to = docText.length,
): MarkdownInlineRange[] {
  return collectInlineRanges(MARKDOWN_IMAGE_INLINE_RE, docText, from, to);
}

export function collectMarkdownLinkRanges(
  docText: string,
  from = 0,
  to = docText.length,
): MarkdownInlineRange[] {
  return collectInlineRanges(MARKDOWN_LINK_INLINE_RE, docText, from, to);
}
