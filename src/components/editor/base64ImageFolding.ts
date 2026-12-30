import {
  RangeSetBuilder,
  StateField,
  type Range,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import {
  LARGE_IMAGE_PAYLOAD,
  largeImagePayloads,
} from "../../utils/base64Images";

class EllipsisWidget extends WidgetType {
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-foldPlaceholder";
    span.textContent = "…";
    return span;
  }
}

const ellipsis = Decoration.replace({ widget: new EllipsisWidget() });

function scanLines(doc: Text, from: number, to: number): Range<Decoration>[] {
  if (to - from < LARGE_IMAGE_PAYLOAD) return [];
  const ranges: Range<Decoration>[] = [];
  let pos = from;
  for (const line of doc.iterLines(
    doc.lineAt(from).number,
    doc.lineAt(to).number + 1,
  )) {
    for (const range of largeImagePayloads(line)) {
      ranges.push(ellipsis.range(pos + range.from, pos + range.to));
    }
    pos += line.length + 1;
  }
  return ranges;
}

// 必须在 CodeMirror 估算换行高度前折叠编码。文档、选区、复制和撤销均沿用原文坐标。
export const base64ImageFolding = StateField.define<DecorationSet>({
  create: ({ doc }) => Decoration.set(scanLines(doc, 0, doc.length)),
  update(previous, tr) {
    if (!tr.docChanged) return previous;
    const doc = tr.newDoc;
    if (doc.length < LARGE_IMAGE_PAYLOAD) return Decoration.none;
    // 只重新检查改动涉及的行，避免在正文输入时扫描所有图片。
    let ranges = previous.map(tr.changes);
    let lastEnd = -1;
    tr.changes.iterChangedRanges((_a, _b, start, end) => {
      const from = Math.max(lastEnd + 1, doc.lineAt(start).from);
      const to = doc.lineAt(end).to;
      if (from > to) return;
      ranges = ranges.update({
        filterFrom: from,
        filterTo: to,
        filter: () => false,
        add: scanLines(doc, from, to),
      });
      lastEnd = to;
    });
    return ranges;
  },
  provide: (field) =>
    EditorView.decorations.compute([field, "selection"], (state) => {
      const ranges = state.field(field);
      if (!ranges.size) return Decoration.none;
      const builder = new RangeSetBuilder<Decoration>();
      // 保留首尾片段，搜索或移动光标进入编码时也显示落点附近的原文。
      for (const it = ranges.iter(); it.value; it.next()) {
        let start = it.from + 12;
        const end = it.to - 12;
        for (const selection of state.selection.ranges) {
          for (const pos of [selection.from, selection.to]) {
            if (pos < it.from || pos > it.to) continue;
            if (pos - 64 > start) builder.add(start, pos - 64, ellipsis);
            start = Math.max(start, pos + 64);
          }
        }
        if (start < end) builder.add(start, end, ellipsis);
      }
      return builder.finish();
    }),
});
