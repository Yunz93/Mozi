import { useAppStore } from "../../../store/appStore";
import { t } from "../../../utils/i18n";
import { pointerMovedEnoughForDrag } from "../behavior/refocusPointerSelection";

export type TableAxis = "row" | "column";

type TableActions = {
  append: (axis: TableAxis) => void;
  select: (axis: TableAxis, index: number) => void;
  move: (axis: TableAxis, from: number, to: number) => void;
};

/** 按每行或每列的中点找到插入缝隙。表头始终在所有正文行之前。 */
function insertionIndex(
  rail: HTMLElement,
  axis: TableAxis,
  event: PointerEvent,
) {
  const vertical = axis === "row";
  const coordinate = vertical ? event.clientY : event.clientX;
  let low = vertical ? 1 : 0;
  let high = rail.children.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const rect = rail.children[middle].getBoundingClientRect();
    const center = vertical
      ? (rect.top + rect.bottom) / 2
      : (rect.left + rect.right) / 2;
    if (coordinate < center) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** 手柄在表格外层，不进入可编辑文本和剪贴板。 */
export function bindTableControls(
  frame: HTMLElement,
  table: HTMLTableElement,
  actions: TableActions,
) {
  const doc = frame.ownerDocument;
  const language = useAppStore.getState().settings.language;
  const marker = doc.createElement("div");
  marker.className = "cm-table-drop-line";
  marker.hidden = true;
  frame.append(marker);

  function button(className: string, title: string) {
    const el = doc.createElement("button");
    el.type = "button";
    el.tabIndex = -1;
    el.className = className;
    el.title = title;
    el.setAttribute("aria-label", title);
    return el;
  }

  let cancelDrag: (() => void) | undefined;

  function createRail(axis: TableAxis, count: number) {
    const vertical = axis === "row";
    const rail = doc.createElement("div");
    rail.className = "cm-table-handles";
    rail.dataset.axis = axis;
    for (let index = 0; index < count; index++) {
      const header = vertical && index === 0;
      const label = header
        ? "table_selectHeader"
        : vertical
          ? "table_rowHandle"
          : "table_columnHandle";
      const grip = button(
        "cm-table-grip",
        t(language, label, { index: index + 1 }),
      );
      grip.dataset.index = String(index);
      rail.append(grip);
    }
    const add = button(
      "cm-table-add",
      t(language, vertical ? "table_appendRow" : "table_appendColumn"),
    );
    add.dataset.axis = axis;
    add.addEventListener("click", () => actions.append(axis));
    frame.append(rail, add);

    let suppressClick = false;
    rail.addEventListener("click", (event) => {
      if (suppressClick && event.detail) return;
      const grip = (event.target as Element).closest<HTMLElement>(
        ".cm-table-grip",
      );
      if (grip) actions.select(axis, Number(grip.dataset.index));
    });

    rail.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      const grip = (event.target as Element).closest<HTMLElement>(
        ".cm-table-grip",
      );
      if (!grip) return;
      suppressClick = false;
      const from = Number(grip.dataset.index);
      if (vertical && from === 0) return;
      cancelDrag?.();
      const pointer = event.pointerId;
      grip.setPointerCapture(pointer);
      const controller = new AbortController();
      const { signal } = controller;
      const stop = () => {
        controller.abort();
        if (grip.hasPointerCapture(pointer))
          grip.releasePointerCapture(pointer);
        frame.classList.remove("is-reordering");
        grip.classList.remove("is-dragging");
        marker.hidden = true;
        cancelDrag = undefined;
      };
      cancelDrag = stop;
      let target = from;
      const update = (move: PointerEvent) => {
        if (move.pointerId !== pointer) return;
        if (!suppressClick && !pointerMovedEnoughForDrag(event, move)) return;
        const rect = frame.getBoundingClientRect();
        if (!suppressClick) {
          suppressClick = true;
          frame.classList.add("is-reordering");
          grip.classList.add("is-dragging");
          grip.style.setProperty(
            "--drag-span",
            (vertical ? rect.width : rect.height) + "px",
          );
        }
        const outside =
          move.clientX < rect.left - 24 ||
          move.clientX > rect.right + 24 ||
          move.clientY < rect.top - 24 ||
          move.clientY > rect.bottom + 24;
        const gap = insertionIndex(rail, axis, move);
        target = outside ? from : gap > from ? gap - 1 : gap;
        marker.hidden = target === from;
        if (marker.hidden) return;
        const boundary = rail.children[gap]?.getBoundingClientRect();
        marker.dataset.axis = axis;
        marker.style.setProperty(
          "--drop-offset",
          (vertical
            ? (boundary?.top ?? rect.bottom) - rect.top
            : (boundary?.left ?? rect.right) - rect.left) + "px",
        );
      };
      grip.addEventListener("pointermove", update, { signal });
      grip.addEventListener(
        "pointerup",
        (up) => {
          if (up.pointerId !== pointer) return;
          update(up);
          stop();
          if (target !== from) actions.move(axis, from, target);
        },
        { signal },
      );
      grip.addEventListener("lostpointercapture", stop, { signal });
      grip.addEventListener("pointercancel", stop, { signal });
      doc.defaultView?.addEventListener("blur", stop, { signal });
      doc.addEventListener(
        "keydown",
        (key) => {
          if (key.key !== "Escape") return;
          key.preventDefault();
          key.stopPropagation();
          suppressClick = true;
          stop();
        },
        { capture: true, signal },
      );
    });
    return rail;
  }

  const rows = createRail("row", table.rows.length);
  createRail("column", table.rows[0].cells.length);

  // 正文换行、字号变化和拖动重排都会改变行高，仅同步尺寸有变化的手柄。
  const observer =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver((entries) => {
          for (const entry of entries) {
            const index = (entry.target as HTMLTableRowElement).rowIndex;
            const grip = rows.children[index] as HTMLElement | undefined;
            if (grip) grip.style.flexBasis = entry.contentRect.height + "px";
          }
        });
  for (const row of table.rows) observer?.observe(row);

  // 保持当前输入焦点，避免失焦提交与控件操作先后重写表格。
  for (const type of ["mousedown", "click"] as const) {
    frame.addEventListener(type, (event) => {
      if (!(event.target as Element).closest(".cm-table-grip, .cm-table-add"))
        return;
      event.preventDefault();
      event.stopPropagation();
    });
  }
  return () => {
    cancelDrag?.();
    observer?.disconnect();
  };
}
