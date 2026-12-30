/** @vitest-environment happy-dom */
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { base64ImageFolding } from "./base64ImageFolding";
import {
  compactImagePayloads,
  LARGE_IMAGE_PAYLOAD,
} from "../../utils/base64Images";

const payload = "Af+/".repeat(LARGE_IMAGE_PAYLOAD / 4);
const url = "data:image/png;base64," + payload;
const image = `![示例](${url})`;

describe("Base64 图片折叠", () => {
  it("保留短图片、非图片和普通长文本，仅缩短连续的长图片编码", () => {
    const plain = [
      payload,
      `data:text/plain;base64,${payload}`,
      url.slice(0, -1),
      "data:image/png,abc",
    ].join("\n");
    expect(compactImagePayloads(plain)).toBe(plain);
    const ref = `[图片]: <data:image/svg+xml;charset=utf-8;base64,${payload}=>`;
    expect(compactImagePayloads(ref)).toBe(
      "[图片]: <data:image/svg+xml;charset=utf-8;base64,…>",
    );
  });

  it("折叠位置随前文编辑移动，光标进入编码时显示落点并能撤销", () => {
    const source = `开头\n${image}\n\n结尾`;
    const view = new EditorView({
      state: EditorState.create({
        doc: source,
        extensions: [history(), base64ImageFolding],
      }),
      parent: document.createElement("div"),
    });
    try {
      expect(view.contentDOM.textContent?.length).toBeLessThan(100);
      view.dispatch({
        changes: { from: 0, insert: "序\n" },
        selection: { anchor: 1 },
      });
      const pos = view.state.doc.toString().indexOf(payload) + 2000;
      view.dispatch({ selection: { anchor: pos } });
      expect(
        view.contentDOM.querySelectorAll(".cm-foldPlaceholder"),
      ).toHaveLength(2);
      expect(view.state.selection.main.head).toBe(pos);
      view.dispatch({ changes: { from: pos, to: pos + 1, insert: "Z" } });
      expect(view.contentDOM.textContent).toContain("Z");
      expect(view.contentDOM.textContent?.length).toBeLessThan(250);
      expect(undo(view)).toBe(true);
      expect(view.state.sliceDoc()).toBe("序\n" + source);
    } finally {
      view.destroy();
    }
  });

  it("多处粘贴、断行和删除后，增量结果与重新打开一致", () => {
    let state = EditorState.create({
      doc: "A\nB\nC",
      extensions: [base64ImageFolding],
    });
    function verify() {
      const ranges: string[] = [];
      state
        .field(base64ImageFolding)
        .between(0, state.doc.length, (from, to) => {
          ranges.push(state.sliceDoc(from, to));
        });
      return ranges;
    }
    state = state.update({
      changes: [
        { from: 0, insert: image },
        { from: 2, insert: image + image },
        { from: 4, insert: image },
      ],
    }).state;
    expect(verify()).toEqual(Array(4).fill(payload));
    const pos = state.doc.line(2).from + 200;
    state = state.update({ changes: { from: pos, insert: "\n" } }).state;
    expect(verify()).toEqual(Array(3).fill(payload));
    state = state.update({
      changes: { from: 0, to: state.doc.line(3).to },
    }).state;
    expect(verify()).toEqual([payload]);
  });
});
