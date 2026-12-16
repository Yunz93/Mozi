/** @vitest-environment happy-dom */

import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, redo, undo } from "@codemirror/commands";
import { afterEach, describe, expect, it } from "vitest";
import { createEditorMarkdownLanguage } from "../editorMarkdown";
import { livePreviewTables } from "./tables";

const views: EditorView[] = [];
const frame = () => new Promise(requestAnimationFrame);

async function editCell() {
  const parent = document.body.appendChild(document.createElement("div"));
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: "| 项目 | 状态 |\n| --- | --- |\n| 写作 | 草稿 |\n\n正文",
      extensions: [
        createEditorMarkdownLanguage(),
        history(),
        livePreviewTables,
      ],
    }),
  });
  views.push(view);
  view.dom
    .querySelector("td")!
    .dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
  await frame();
  await frame();
  return {
    view,
    cell: view.dom.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    )!,
  };
}

afterEach(() => {
  views.splice(0).forEach((view) => {
    const parent = view.dom.parentElement;
    view.destroy();
    parent?.remove();
  });
});

describe("表格输入与正文事务一致", () => {
  it("新增末列后撤销仍在还原后的最后一列编辑", async () => {
    const { view } = await editCell();
    view.dom.querySelectorAll("td")[1].dispatchEvent(
      new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    await frame();
    const cell = view.dom.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    )!;
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        metaKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    await frame();
    const added = view.dom.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    )!;
    expect(added.dataset.mpCol).toBe("2");
    added.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    await frame();
    const restored = view.dom.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    );
    expect(restored?.dataset.mpCol).toBe("1");
    expect(document.activeElement).toBe(restored);
  });
  it("新增末行后撤销仍聚焦到合法单元格，并能继续输入", async () => {
    const { view, cell } = await editCell();
    cell.focus();
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    await frame();
    const added = view.dom.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    )!;
    expect(added.dataset.mpRow).toBe("2");
    added.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    await frame();
    const restored = view.dom.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    );
    expect(restored?.dataset.mpRow).toBe("1");
    expect(document.activeElement).toBe(restored);
    restored!.textContent = "继续写作";
    restored!.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(view.state.doc.toString()).toContain("| 继续写作 | 草稿 |");
  });
  it("超过单元格预算的粘贴保留全部正文，并转到源码", async () => {
    const { view, cell } = await editCell();
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      Array.from({ length: 510 }, () =>
        Array.from({ length: 20 }, () => "数据").join("\t"),
      ).join("\n"),
    );
    cell.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(view.state.doc.lines).toBe(514);
    expect(view.state.doc.line(512).text.match(/数据/g)).toHaveLength(20);
    expect(
      view.dom.querySelector(".cm-live-preview-table-cell-editing"),
    ).toBeNull();
    expect(view.dom.querySelectorAll("td").length).toBe(0);
  });
  it("全选仅选择当前单元格，格式快捷键不会写入整篇正文", async () => {
    const { view, cell } = await editCell();
    cell.focus();
    const selectAll = new KeyboardEvent("keydown", {
      key: "a",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    cell.dispatchEvent(selectAll);
    expect(selectAll.defaultPrevented).toBe(true);
    expect(cell.ownerDocument.getSelection()?.toString()).toBe("写作");
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "b",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(view.state.doc.toString()).toContain("| **写作** | 草稿 |");
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "b",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(view.state.doc.toString()).toContain("| 写作 | 草稿 |");
    expect(view.dom.querySelectorAll("th")).toHaveLength(2);
  });
  it("未切格即写入正文，同时保留正在输入的单元格 DOM", async () => {
    const { view, cell } = await editCell();
    cell.textContent = "最新内容";
    cell.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(view.state.doc.toString()).toContain("| 最新内容 | 草稿 |");
    expect(view.dom.querySelector(".cm-live-preview-table-cell-editing")).toBe(
      cell,
    );
    expect(cell.isConnected).toBe(true);
  });

  it("连续输入时不重写其他单元格，外部修改仍更新相邻格", async () => {
    const { view, cell } = await editCell();
    const neighbor = view.dom.querySelectorAll("td")[1];
    const observer = new MutationObserver(() => {});
    observer.observe(neighbor, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    for (const value of ["写作中", "写作完成"]) {
      cell.textContent = value;
      cell.dispatchEvent(new InputEvent("input", { bubbles: true }));
    }
    const changes = observer.takeRecords();
    observer.disconnect();
    expect(changes).toHaveLength(0);
    const from = view.state.doc.toString().indexOf("草稿");
    view.dispatch({ changes: { from, to: from + 2, insert: "**发布**" } });
    expect(neighbor.querySelector("strong")?.textContent).toBe("发布");
    expect(cell.textContent).toBe("写作完成");
    expect(document.activeElement).toBe(cell);
  });

  it("切格时保留表格和无关单元格，原单元格恢复行内预览", async () => {
    const { view, cell } = await editCell();
    const table = cell.closest("table")!;
    const header = table.querySelector("th");
    cell.textContent = "**编辑**";
    cell.dispatchEvent(new InputEvent("input", { bubbles: true }));
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(table.querySelectorAll("td")[1]);
    await frame();
    expect(view.dom.querySelector("table")).toBe(table);
    expect(table.querySelector("th")).toBe(header);
    expect(table.querySelector("td strong")?.textContent).toBe("编辑");
    const next = table.querySelectorAll("td")[1];
    expect(document.activeElement).toBe(next);
    next.textContent = "完成";
    next.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(view.state.doc.toString()).toContain("| **编辑** | 完成 |");
  });

  it("连续扩选矩形后普通切格清除所有旧高亮", async () => {
    const { view, cell } = await editCell();
    const table = cell.closest("table")!;
    const click = (target: Element, shiftKey: boolean) =>
      target.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          shiftKey,
        }),
      );
    click(table.querySelectorAll("th")[1], true);
    await frame();
    expect(table.querySelectorAll('[aria-selected="true"]')).toHaveLength(4);
    click(table.querySelectorAll("td")[1], true);
    await frame();
    expect(table.querySelectorAll('th[aria-selected="true"]')).toHaveLength(0);
    expect(table.querySelectorAll('td[aria-selected="true"]')).toHaveLength(2);
    click(table.querySelector("th")!, false);
    await frame();
    expect(
      table.querySelectorAll(".cm-live-preview-table-cell-selected"),
    ).toHaveLength(0);
    expect(view.dom.querySelector("th")).toBe(document.activeElement);
  });

  it("首次按下在字间定位，拖选保留起点，延迟聚焦不会把光标推到末尾", async () => {
    const { view } = await editCell();
    const previous = document.caretRangeFromPoint;
    document.caretRangeFromPoint = (x) => {
      const target = view.dom.querySelectorAll("td")[1];
      const range = document.createRange();
      range.setStart(target.firstChild!, x === 10 ? 1 : 2);
      range.collapse(true);
      return range;
    };
    try {
      view.dom.querySelectorAll("td")[1].dispatchEvent(
        new MouseEvent("mousedown", {
          buttons: 1,
          clientX: 10,
          bubbles: true,
          cancelable: true,
        }),
      );
      const next = view.dom.querySelectorAll("td")[1];
      expect(document.activeElement).toBe(next);
      expect(document.getSelection()?.focusOffset).toBe(1);
      next.dispatchEvent(
        new MouseEvent("mousemove", {
          buttons: 1,
          clientX: 25,
          bubbles: true,
          cancelable: true,
        }),
      );
      next.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
      await frame();
      expect(document.getSelection()?.toString()).toBe("稿");
      expect(view.state.selection.main.empty).toBe(true);
    } finally {
      document.caretRangeFromPoint = previous;
    }
  });

  it("跨格粘贴从选区左上角写入，避免意外新增行列", async () => {
    const { view } = await editCell();
    view.dom.querySelector("th")!.dispatchEvent(
      new MouseEvent("mousedown", {
        buttons: 1,
        bubbles: true,
        cancelable: true,
      }),
    );
    view.dom.querySelectorAll("td")[1].dispatchEvent(
      new MouseEvent("mousemove", {
        buttons: 1,
        clientX: 25,
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "作者\t进度\n小明\t完成");
    document.activeElement!.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(view.state.doc.toString()).toBe(
      "| 作者 | 进度 |\n| --- | --- |\n| 小明 | 完成 |\n\n正文",
    );
    expect(view.dom.querySelectorAll("[aria-selected=true]")).toHaveLength(0);
  });

  it("从格尾向右跨格落在相邻格开头", async () => {
    const { view, cell } = await editCell();
    document.getSelection()?.collapse(cell.firstChild!, 2);
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      }),
    );
    await frame();
    const next = view.dom.querySelectorAll("td")[1];
    expect(document.activeElement).toBe(next);
    expect(document.getSelection()?.focusOffset).toBe(0);
  });

  it("空格首次写入时保留两侧间距，末尾反斜杠不会转义分隔符", async () => {
    const { view, cell } = await editCell();
    cell.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    );
    const next = view.dom.querySelector<HTMLElement>(
      ".cm-live-preview-table-cell-editing",
    )!;
    next.textContent = "路径\\";
    next.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(view.state.doc.line(4).text).toBe("| 路径\\ |  |");
  });

  it("中文组合输入不重建节点，最终输入进入共享撤销历史", async () => {
    const { view, cell } = await editCell();
    cell.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    cell.textContent = "正在输入";
    cell.dispatchEvent(
      new InputEvent("input", { bubbles: true, isComposing: true }),
    );
    expect(view.dom.querySelector(".cm-live-preview-table-cell-editing")).toBe(
      cell,
    );
    cell.textContent = "输入完成";
    cell.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true }),
    );
    expect(view.state.doc.toString()).toContain("| 输入完成 | 草稿 |");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toContain("| 写作 | 草稿 |");
    expect(redo(view)).toBe(true);
    expect(view.state.doc.toString()).toContain("| 输入完成 | 草稿 |");
  });

  it("表格之前插入文字后保留单元格节点，继续输入写入映射后的位置", async () => {
    const { view, cell } = await editCell();
    view.dispatch({ changes: { from: 0, insert: "前言\n\n" } });
    expect(view.dom.querySelector(".cm-live-preview-table-cell-editing")).toBe(
      cell,
    );
    cell.textContent = "继续写作";
    cell.dispatchEvent(new InputEvent("input", { bubbles: true }));
    expect(view.state.doc.toString()).toContain("前言\n\n| 项目 | 状态 |");
    expect(view.state.doc.toString()).toContain("| 继续写作 | 草稿 |");
  });
});
