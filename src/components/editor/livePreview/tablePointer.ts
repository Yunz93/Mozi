import { pointerMovedEnoughForDrag } from "../behavior/refocusPointerSelection";

/** 用浏览器排版后的文字位置定位，不能按字符平均宽度估算中文、换行或表情。 */
function pointInCell(cell: HTMLElement, event: MouseEvent) {
  const doc = cell.ownerDocument;
  const { clientX: x, clientY: y } = event;
  const point = doc.caretPositionFromPoint?.(x, y);
  if (point && cell.contains(point.offsetNode))
    return { node: point.offsetNode, offset: point.offset };
  const range = doc.caretRangeFromPoint?.(x, y);
  if (range && cell.contains(range.startContainer))
    return { node: range.startContainer, offset: range.startOffset };
  return null;
}

/** 切换到源码后，尽量让点击落在原来点中的行内文字上，跳过加粗等标记。 */
function sourceOffset(
  cell: HTMLElement,
  point: ReturnType<typeof pointInCell>,
  source: string,
) {
  if (!point || point.node.nodeType !== Node.TEXT_NODE) return null;
  const walker = cell.ownerDocument.createTreeWalker(
    cell,
    NodeFilter.SHOW_TEXT,
  );
  let start = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    const index = source.indexOf(text, start);
    if (index < 0) return null;
    if (node === point.node) return index + point.offset;
    start = index + text.length;
  }
  return null;
}

type PointerActions = {
  activate: (row: number, col: number, extend: boolean) => void;
  selectTable: () => void;
};

/** 首次按下鼠标会替换预览格，后续拖选由稳定的表格容器接收。 */
export function bindTablePointer(wrap: HTMLElement, actions: PointerActions) {
  let drag: {
    origin: HTMLElement;
    anchor: ReturnType<typeof pointInCell>;
    extending: boolean;
    clientX: number;
    clientY: number;
    moved: boolean;
  } | null = null;

  const targetCell = (event: MouseEvent) =>
    (event.target as Element | null)?.closest<HTMLElement>(
      "[data-mp-row][data-mp-col]",
    );

  wrap.addEventListener("mousedown", (event) => {
    drag = null;
    const cell = targetCell(event);
    if (!cell || event.button !== 0) return;
    event.stopPropagation();
    if (event.detail === 3) {
      event.preventDefault();
      actions.selectTable();
      return;
    }
    const editing = cell.contentEditable === "true";
    const row = Number(cell.dataset.mpRow);
    const col = Number(cell.dataset.mpCol);
    const native =
      editing && !event.shiftKey && !cell.hasAttribute("aria-selected");
    const previewPoint =
      !editing && cell.childElementCount ? pointInCell(cell, event) : null;
    if (!native) {
      event.preventDefault();
      actions.activate(row, col, event.shiftKey);
    }
    if (event.shiftKey || event.detail > 1) return;
    const origin = wrap.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    );
    if (!origin) return;
    let anchor = null;
    if (!native) {
      const source = origin.textContent ?? "";
      const offset = sourceOffset(cell, previewPoint, source);
      origin.focus({ preventScroll: true });
      anchor =
        offset !== null && origin.firstChild
          ? { node: origin.firstChild, offset }
          : (pointInCell(origin, event) ?? {
              node: origin,
              offset: origin.childNodes.length,
            });
      origin.ownerDocument.getSelection()?.collapse(anchor.node, anchor.offset);
    }
    if (event.buttons & 1)
      drag = {
        origin,
        anchor,
        extending: false,
        clientX: event.clientX,
        clientY: event.clientY,
        moved: false,
      };
  });

  wrap.addEventListener("mousemove", (event) => {
    if (!drag || !(event.buttons & 1)) {
      drag = null;
      return;
    }
    const cell = targetCell(event);
    if (!cell || (!drag.moved && !pointerMovedEnoughForDrag(drag, event)))
      return;
    drag.moved = true;
    if (cell === drag.origin && !drag.extending) {
      if (!drag.anchor) return;
      const end = pointInCell(cell, event);
      if (!end) return;
      event.preventDefault();
      cell.ownerDocument
        .getSelection()
        ?.setBaseAndExtent(
          drag.anchor.node,
          drag.anchor.offset,
          end.node,
          end.offset,
        );
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    drag.extending = true;
    if (cell.contentEditable !== "true") {
      actions.activate(
        Number(cell.dataset.mpRow),
        Number(cell.dataset.mpCol),
        true,
      );
    }
  });
  wrap.addEventListener("mouseup", () => {
    drag = null;
  });
}
