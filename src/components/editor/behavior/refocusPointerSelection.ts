/**
 * 排除侧栏、工具栏和页边距留下的连击计数，同时保留编辑器内的双击和三击。
 * 单击时重新计算光标落点，避免布局重测或鼠标轻微抖动误选大段内容。
 * 确认拖选后固定文档起点，滚动时只重新计算选区终点。
 */

import { EditorSelection, type Extension } from "@codemirror/state";
import {
  EditorView,
  ViewPlugin,
  type MouseSelectionStyle,
  type ViewUpdate,
} from "@codemirror/view";
import { setEditorPointerSelecting } from "../livePreview/shared";

/** 鼠标位移达到此阈值才开始拖选。 */
export const CLICK_DRAG_THRESHOLD_PX = 4;

export function shouldForceSingleClickSelection(
  viewHasFocus: boolean,
  event: Pick<MouseEvent, "button" | "detail">,
  previousPointerWasOutsideEditor: boolean,
): boolean {
  if (event.button !== 0) return false;
  if (event.detail > 1 && viewHasFocus && !previousPointerWasOutsideEditor) {
    return false;
  }
  return true;
}

export function pointerMovedEnoughForDrag(
  start: Pick<MouseEvent, "clientX" | "clientY">,
  current: Pick<MouseEvent, "clientX" | "clientY">,
): boolean {
  const dx = current.clientX - start.clientX;
  const dy = current.clientY - start.clientY;
  return Math.hypot(dx, dy) >= CLICK_DRAG_THRESHOLD_PX;
}

export function mouseStyleShouldReselect(update: ViewUpdate): boolean {
  return update.geometryChanged || update.heightChanged;
}

function posAtEvent(
  view: EditorView,
  event: Pick<MouseEvent, "clientX" | "clientY">,
): { pos: number; assoc: number } {
  return view.posAndSideAtCoords({ x: event.clientX, y: event.clientY }, false);
}

export function singleClickSelectionStyle(
  view: EditorView,
  event: MouseEvent,
): MouseSelectionStyle {
  const startEvent = {
    clientX: event.clientX,
    clientY: event.clientY,
  };
  const scrollDOM = view.scrollDOM;
  const { scrollTop, scrollLeft } = scrollDOM;
  let anchor = posAtEvent(view, startEvent).pos;
  let isDrag = false;
  let startSel = view.state.selection;
  return {
    update(update) {
      if (update.docChanged) {
        anchor = update.changes.mapPos(anchor);
        startSel = startSel.map(update.changes);
      }
      return mouseStyleShouldReselect(update);
    },
    get(curEvent, extend, multiple) {
      const cur = posAtEvent(view, curEvent);
      if (!isDrag && pointerMovedEnoughForDrag(startEvent, curEvent)) {
        // 未滚动时可校正按下时尚未重测的落点。滚动后，同一屏幕坐标已经对应别的文字。
        if (
          scrollDOM.scrollTop === scrollTop &&
          scrollDOM.scrollLeft === scrollLeft
        ) {
          anchor = posAtEvent(view, startEvent).pos;
        }
        isDrag = true;
      }
      const range =
        !isDrag || anchor === cur.pos
          ? EditorSelection.cursor(cur.pos, cur.assoc)
          : EditorSelection.range(anchor, cur.pos);
      if (extend) {
        return startSel.replaceRange(
          startSel.main.extend(range.from, range.to),
        );
      }
      if (multiple) {
        return startSel.addRange(range);
      }
      return EditorSelection.create([range]);
    },
  };
}

export function resolveRefocusMouseSelectionStyle(
  view: EditorView,
  event: MouseEvent,
  previousPointerWasOutsideEditor: boolean,
): MouseSelectionStyle | null {
  if (
    !shouldForceSingleClickSelection(
      view.hasFocus,
      event,
      previousPointerWasOutsideEditor,
    )
  ) {
    return null;
  }
  return singleClickSelectionStyle(view, event);
}

class RefocusPointerTracker {
  previousPointerWasOutsideEditor = true;
  private lastPointerWasOutsideEditor = true;
  private readonly onMouseDown: (event: MouseEvent) => void;
  private readonly onMouseUp: (event: MouseEvent) => void;

  constructor(readonly view: EditorView) {
    this.onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      const target = event.target;
      const inside = target instanceof Node && this.view.dom.contains(target);
      this.previousPointerWasOutsideEditor = this.lastPointerWasOutsideEditor;
      this.lastPointerWasOutsideEditor = !inside;
      if (inside) {
        setEditorPointerSelecting(true);
      }
    };
    this.onMouseUp = (event: MouseEvent) => {
      if (event.button !== 0) return;
      setEditorPointerSelecting(false, this.view);
    };
    window.addEventListener("mousedown", this.onMouseDown, true);
    window.addEventListener("mouseup", this.onMouseUp, true);
  }

  destroy() {
    window.removeEventListener("mousedown", this.onMouseDown, true);
    window.removeEventListener("mouseup", this.onMouseUp, true);
    setEditorPointerSelecting(false);
  }
}

export const refocusPointerTracker = ViewPlugin.fromClass(
  RefocusPointerTracker,
);

export function createRefocusPointerSelectionExtension(): Extension {
  return [
    refocusPointerTracker,
    EditorView.mouseSelectionStyle.of((view, event) => {
      const tracker = view.plugin(refocusPointerTracker);
      const previousOutside =
        tracker?.previousPointerWasOutsideEditor ?? !view.hasFocus;
      return resolveRefocusMouseSelectionStyle(view, event, previousOutside);
    }),
  ];
}
