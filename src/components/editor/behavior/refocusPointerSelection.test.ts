/** @vitest-environment happy-dom */

import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRefocusPointerSelectionExtension,
  pointerMovedEnoughForDrag,
  refocusPointerTracker,
  resolveRefocusMouseSelectionStyle,
  shouldForceSingleClickSelection,
  singleClickSelectionStyle,
} from "./refocusPointerSelection";
import { setEditorPointerSelecting } from "../livePreview/shared";

describe("shouldForceSingleClickSelection", () => {
  it("ignores non-left clicks", () => {
    expect(
      shouldForceSingleClickSelection(false, { button: 2, detail: 3 }, true),
    ).toBe(false);
  });

  it("takes over every single left click, including a focused in-editor click", () => {
    expect(
      shouldForceSingleClickSelection(true, { button: 0, detail: 1 }, false),
    ).toBe(true);
    expect(
      shouldForceSingleClickSelection(false, { button: 0, detail: 1 }, false),
    ).toBe(true);
    expect(
      shouldForceSingleClickSelection(true, { button: 0, detail: 1 }, true),
    ).toBe(true);
  });

  it("treats a multi-click after chrome / blur as a single caret click", () => {
    expect(
      shouldForceSingleClickSelection(true, { button: 0, detail: 2 }, true),
    ).toBe(true);
    expect(
      shouldForceSingleClickSelection(false, { button: 0, detail: 3 }, false),
    ).toBe(true);
  });

  it("keeps in-editor double and triple click", () => {
    expect(
      shouldForceSingleClickSelection(true, { button: 0, detail: 2 }, false),
    ).toBe(false);
    expect(
      shouldForceSingleClickSelection(true, { button: 0, detail: 3 }, false),
    ).toBe(false);
  });
});

describe("refocus pointer tracker", () => {
  const views: EditorView[] = [];

  afterEach(() => {
    setEditorPointerSelecting(false);
    while (views.length) {
      const view = views.pop();
      view?.destroy();
      view?.dom.parentElement?.remove();
    }
  });

  function mount(doc = "hello world\nsecond line") {
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: createRefocusPointerSelectionExtension(),
      }),
      parent,
    });
    views.push(view);
    return view;
  }

  it("remembers that the previous pointer-down was outside the editor", () => {
    const view = mount();
    const tracker = view.plugin(refocusPointerTracker);
    expect(tracker).toBeTruthy();

    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, bubbles: true }),
    );
    expect(tracker!.previousPointerWasOutsideEditor).toBe(true);

    view.contentDOM.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, bubbles: true, detail: 2 }),
    );
    expect(tracker!.previousPointerWasOutsideEditor).toBe(true);

    view.contentDOM.dispatchEvent(
      new MouseEvent("mousedown", { button: 0, bubbles: true, detail: 1 }),
    );
    expect(tracker!.previousPointerWasOutsideEditor).toBe(false);
    outside.remove();
  });

  it("forces a caret style instead of inheriting a triple-click from chrome", () => {
    const view = mount();
    view.contentDOM.blur();
    const event = new MouseEvent("mousedown", {
      button: 0,
      detail: 3,
      bubbles: true,
      cancelable: true,
      clientX: 8,
      clientY: 8,
    });
    const style = resolveRefocusMouseSelectionStyle(view, event, true);
    expect(style).not.toBeNull();
    const selection = style!.get(event, false, false);
    expect(selection.main.empty).toBe(true);
  });

  it("uses the pixel-stable style for a focused in-editor single click", () => {
    const view = mount();
    view.focus();
    const event = new MouseEvent("mousedown", {
      button: 0,
      detail: 1,
      bubbles: true,
      cancelable: true,
      clientX: 8,
      clientY: 8,
    });
    const style = resolveRefocusMouseSelectionStyle(view, event, false);
    expect(style).not.toBeNull();
  });

  it("does not treat height-map drift as a drag when the pointer barely moved", () => {
    const view = mount("alpha\nbeta\ngamma\ndelta\n");
    const down = new MouseEvent("mousedown", {
      button: 0,
      detail: 1,
      clientX: 12,
      clientY: 40,
    });
    const style = singleClickSelectionStyle(view, down);
    // Stale mousedown mapping would have been 0; after remasure the same
    // pixels resolve to 18. A 2px mouseup must stay a caret, not 0–18.
    vi.spyOn(view, "posAndSideAtCoords").mockReturnValue({
      pos: 18,
      assoc: 1,
    });

    const up = new MouseEvent("mouseup", {
      button: 0,
      detail: 1,
      clientX: 13,
      clientY: 42,
    });
    const selection = style.get(up, false, false);
    expect(selection.main.empty).toBe(true);
    expect(selection.main.head).toBe(18);
  });

  it("keeps the drag anchor as the viewport scrolls, even when the pointer returns", () => {
    const view = mount("alpha\nbeta\ngamma\ndelta\n");
    const down = new MouseEvent("mousedown", { clientX: 12, clientY: 40 });
    const move = new MouseEvent("mousemove", { clientX: 12, clientY: 60 });
    let offset = 0;
    vi.spyOn(view, "posAndSideAtCoords").mockImplementation(({ y }) => ({
      pos: (y === down.clientY ? 2 : 8) + offset,
      assoc: 1,
    }));
    const style = singleClickSelectionStyle(view, down);
    expect(style.get(move, false, false).main).toMatchObject({
      anchor: 2,
      head: 8,
    });

    view.scrollDOM.scrollTop = 40;
    offset = 9;
    expect(style.get(move, false, false).main).toMatchObject({
      anchor: 2,
      head: 17,
    });
    expect(style.get(down, false, false).main).toMatchObject({
      anchor: 2,
      head: 11,
    });
  });

  it("remeasures the initial position when a drag starts before scrolling", () => {
    const view = mount("alpha\nbeta\ngamma\ndelta\n");
    const down = new MouseEvent("mousedown", { clientX: 12, clientY: 40 });
    const move = new MouseEvent("mousemove", { clientX: 12, clientY: 60 });
    const hitTest = vi.spyOn(view, "posAndSideAtCoords").mockReturnValue({
      pos: 0,
      assoc: 1,
    });
    const style = singleClickSelectionStyle(view, down);

    hitTest.mockImplementation(({ y }) => ({
      pos: y === down.clientY ? 6 : 12,
      assoc: 1,
    }));
    expect(style.get(move, false, false).main).toMatchObject({
      anchor: 6,
      head: 12,
    });
  });

  it("keeps the mouse-down position if scrolling precedes the first drag move", () => {
    const view = mount("alpha\nbeta\ngamma\ndelta\n");
    const down = new MouseEvent("mousedown", { clientX: 12, clientY: 40 });
    const move = new MouseEvent("mousemove", { clientX: 12, clientY: 60 });
    const hitTest = vi.spyOn(view, "posAndSideAtCoords").mockReturnValue({
      pos: 2,
      assoc: 1,
    });
    const style = singleClickSelectionStyle(view, down);

    view.scrollDOM.scrollTop = 40;
    hitTest.mockImplementation(({ y }) => ({
      pos: y === down.clientY ? 11 : 17,
      assoc: 1,
    }));
    expect(style.get(move, false, false).main).toMatchObject({
      anchor: 2,
      head: 17,
    });
  });

  it("keeps a real drag when the pointer moves far enough", () => {
    expect(
      pointerMovedEnoughForDrag(
        { clientX: 10, clientY: 10 },
        { clientX: 12, clientY: 12 },
      ),
    ).toBe(false);
    expect(
      pointerMovedEnoughForDrag(
        { clientX: 10, clientY: 10 },
        { clientX: 10, clientY: 20 },
      ),
    ).toBe(true);
  });
});
