// 所有偏移量均基于原始字符串，保留换行和末尾空白。
export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

export function applyTextEdits(
  text: string,
  edits: readonly TextEdit[],
): string {
  let cursor = 0;
  const pieces: string[] = [];
  for (const { from, to, insert } of edits) {
    if (from < cursor || to < from || to > text.length) {
      throw new RangeError("Invalid text edit");
    }
    pieces.push(text.slice(cursor, from), insert);
    cursor = to;
  }
  return pieces.join("") + text.slice(cursor);
}

export function canCompare(text: string): boolean {
  if (text.length > 512 * 1024) return false;
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10 && ++lines > 10000) return false;
  }
  return new TextEncoder().encode(text).length <= 512 * 1024;
}
