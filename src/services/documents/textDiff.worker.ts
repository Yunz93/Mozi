import MarkdownIt from "markdown-it";
import { applyTextEdits, type TextEdit } from "./textDiff";

const markdown = new MarkdownIt().disable("lheading");

// 属性区与首段独立审阅，新增属性时也能单独选择。
function frontmatter(text: string): string {
  const header = /^(?:\uFEFF)?---[ \t]*\r?\n(?:[^\n]*\n)*?---[ \t]*(?:\r?\n|$)/;
  return text.match(header)?.[0] ?? "";
}

// 用块级行号保护代码、表格等结构，所有替换仍取自未格式化的原文。
function units(body: string): string[] {
  const lines = body.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const ends = new Map<number, number>();
  for (const token of markdown.parse(body, {})) {
    if (token.level === 0 && token.map && token.map[1] > token.map[0] + 1) {
      ends.set(token.map[0], token.map[1]);
    }
  }
  const parts: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const end = ends.get(i) ?? i + 1;
    parts.push(lines.slice(i, end).join(""));
    i = end;
  }
  return parts;
}

// 有界 Myers 搜索。每一层只保留可达对角线，超出预算交回全文审阅。
function matches(a: string[], b: string[]): [number, number][] | null {
  const trace: Int32Array[] = [];
  for (let d = 0; d <= Math.min(1024, a.length + b.length); d++) {
    const row = new Int32Array(d + 1);
    const prev = trace[d - 1];
    trace.push(row);
    for (let i = 0; i <= d; i++) {
      const k = 2 * i - d;
      let x =
        d === 0 ? 0 : Math.max(i ? prev[i - 1] + 1 : -1, i < d ? prev[i] : -1);
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x++;
        y++;
      }
      row[i] = x;
      if (x !== a.length || y !== b.length) continue;
      const pairs: [number, number][] = [];
      for (let depth = d; depth > 0; depth--) {
        const last = trace[depth - 1];
        const slot = (x - y + depth) / 2;
        const insert =
          slot === 0 || (slot < depth && last[slot - 1] < last[slot]);
        const px = last[insert ? slot : slot - 1];
        const py = px - (x - y + (insert ? 1 : -1));
        while (x > px && y > py) pairs.push([--x, --y]);
        x = px;
        y = py;
      }
      while (x > 0 && y > 0) pairs.push([--x, --y]);
      return pairs.reverse();
    }
  }
  return null;
}

function compare(before: string, after: string): TextEdit[] | null {
  const originalHeader = frontmatter(before);
  const nextHeader = frontmatter(after);
  const a = units(before.slice(originalHeader.length));
  const b = units(after.slice(nextHeader.length));
  const pairs = matches(a, b);
  if (!pairs) return null;
  const edits: TextEdit[] = [];
  if (originalHeader !== nextHeader) {
    edits.push({ from: 0, to: originalHeader.length, insert: nextHeader });
  }
  let i = 0,
    j = 0,
    from = originalHeader.length;
  for (const [endA, endB] of [...pairs, [a.length, b.length]]) {
    const to = from + a.slice(i, endA).join("").length;
    if (endA !== i || endB !== j) {
      edits.push({ from, to, insert: b.slice(j, endB).join("") });
    }
    from = to + (a[endA]?.length ?? 0);
    i = endA + 1;
    j = endB + 1;
  }
  return applyTextEdits(before, edits) === after ? edits : null;
}

self.onmessage = ({
  data,
}: MessageEvent<{ before: string; after: string }>) => {
  self.postMessage(compare(data.before, data.after));
};
