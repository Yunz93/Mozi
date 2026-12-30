// 只匹配连续的图片编码，不能吞掉后面的标题、正文或换行。
const imagePrefix = /data:image\/[\w.+-]+(?:;[\w.-]+=[\w.%+-]+)*;base64,/i;
const imageData = new RegExp(
  String.raw`\b(${imagePrefix.source})([a-z0-9+/]+={0,2})`,
  "gi",
);
export const LARGE_IMAGE_PAYLOAD = 4096;

export function isLargeInlineImage(url: string): boolean {
  if (url.length < LARGE_IMAGE_PAYLOAD || !/^data:image\//i.test(url))
    return false;
  const prefix = imagePrefix.exec(url);
  return (
    prefix?.index === 0 && url.length - prefix[0].length >= LARGE_IMAGE_PAYLOAD
  );
}

export function* largeImagePayloads(text: string) {
  if (text.length < LARGE_IMAGE_PAYLOAD) return;
  for (const match of text.matchAll(imageData)) {
    if (match[2].length < LARGE_IMAGE_PAYLOAD) continue;
    yield {
      from: match.index + match[1].length,
      to: match.index + match[0].length,
    };
  }
}

/** 只供文本分析使用，编辑、保存、双链偏移始终使用原文。 */
export function compactImagePayloads(text: string): string {
  let result = "";
  let start = 0;
  for (const { from, to } of largeImagePayloads(text)) {
    result += text.slice(start, from) + "…";
    start = to;
  }
  return start ? result + text.slice(start) : text;
}
