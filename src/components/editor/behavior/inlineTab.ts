import { completionStatus } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { Facet, type EditorState, type Transaction } from "@codemirror/state";

export const inlineSmartTabEnabled = Facet.define<boolean, boolean>({
  combine: (values) => values.includes(true),
});

const marks = new Map([
  ["Emphasis", "EmphasisMark"],
  ["StrongEmphasis", "EmphasisMark"],
  ["Strikethrough", "StrikethroughMark"],
  ["InlineCode", "CodeMark"],
  ["Link", "LinkMark"],
]);

function inlineTarget(state: EditorState, direction: 1 | -1): number | null {
  const pos = state.selection.main.head;
  // 朝移动方向取紧邻的标记，嵌套格式每次只跨过一层。
  const mark = syntaxTree(state).resolve(pos, direction);
  const format = mark.parent;
  if (!format || marks.get(format.name) !== mark.name) return null;
  if ((direction === 1 ? mark.from : mark.to) !== pos) return null;

  // 仅允许顶层段落内的完整格式，排除图片、引用、列表续行和非行内链接。
  let node = format;
  while (marks.has(node.name)) {
    const first = node.firstChild;
    const last = node.lastChild;
    if (!first || !last || first.to >= last.from || !node.parent) return null;
    if (
      node.name === "Link" &&
      (state.sliceDoc(last.from, last.to) !== ")" ||
        state.sliceDoc(first.to, first.to + 2) === "](")
    ) {
      return null;
    }
    node = node.parent;
  }
  if (node.name !== "Paragraph" || node.parent?.name !== "Document")
    return null;

  if (direction === -1) return mark.from === format.from ? format.from : null;
  if (format.name === "Link") {
    // 只从链接文字末尾跳出，不接管地址或标题中的 Tab。
    return state.sliceDoc(pos, pos + 2) === "](" ? format.to : null;
  }
  return mark.to === format.to ? format.to : null;
}

export function moveAcrossInlineFormat(
  state: EditorState,
  dispatch: (transaction: Transaction) => void,
  direction: 1 | -1,
): boolean {
  if (
    !state.facet(inlineSmartTabEnabled) ||
    state.readOnly ||
    state.selection.ranges.length !== 1 ||
    !state.selection.main.empty ||
    completionStatus(state)
  ) {
    return false;
  }
  const anchor = inlineTarget(state, direction);
  if (anchor === null) return false;
  dispatch(state.update({ selection: { anchor }, scrollIntoView: true }));
  return true;
}
