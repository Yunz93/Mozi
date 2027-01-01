// @vitest-environment happy-dom
import { afterEach, describe, it, expect } from "vitest";
import { EditorState, type StateCommand } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { indentUnit, syntaxTree } from "@codemirror/language";
import { history, undo, redo } from "@codemirror/commands";
import { createEditorMarkdownLanguage } from "@/components/editor/editorMarkdown";
import {
  handleSmartEnter,
  createHandleSmartTab,
  createHandleSmartShiftTab,
  handleSmartBackspace,
  handleStructuredPaste,
} from "@/components/editor/behavior/input";
import {
  toggleInlineCode,
  toggleBold,
  toggleItalic,
  insertCodeBlock,
} from "@/components/editor/behavior/commands/inline";
import { insertTableRowBelow } from "@/components/editor/behavior/tables";
import { renderMarkdown } from "@/utils/markdown";
import { isInsideFencedCode } from "@/components/editor/behavior/core";
import { getStrictOrderedListNormalizationChanges } from "./nestedListBehavior";
import { findClickableEditorLinkAt } from "../livePreview/clickableLinks";

function state(doc: string, pos = doc.length, head = pos, unit = "    ") {
  return EditorState.create({
    doc,
    selection: { anchor: pos, head },
    extensions: [
      createEditorMarkdownLanguage(),
      indentUnit.of(unit),
      EditorState.tabSize.of(unit === "  " ? 2 : 4),
      history(),
    ],
  });
}
function run(before: EditorState, cmd: StateCommand) {
  let next = before;
  const handled = cmd({
    state: before,
    dispatch: (tr) => {
      next = tr.state;
    },
  });
  expect(handled).toBe(true);
  return next;
}
function html(doc: string) {
  const host = document.createElement("div");
  host.innerHTML = renderMarkdown(doc);
  return host;
}
const views: EditorView[] = [];
afterEach(() => {
  for (const v of views.splice(0)) v.destroy();
});
function view(before: EditorState) {
  const v = new EditorView({ state: before, parent: document.body });
  views.push(v);
  return v;
}
function paste(text: string) {
  const data = new DataTransfer();
  data.setData("text/plain", text);
  return new ClipboardEvent("paste", { clipboardData: data });
}

describe("independent edit edge probes", () => {
  it("keeps a fake closing fence with info text inside the existing fenced block", () => {
    const doc = "```markdown\n```not-a-close\n- literal\n```";
    const pos = doc.indexOf("- literal") + "- literal".length;
    const before = state(doc, pos);
    expect(syntaxTree(before).toString()).toContain("FencedCode");
    const after = run(before, handleSmartEnter);
    expect(after.doc.toString()).toBe(
      "```markdown\n```not-a-close\n- literal\n\n```",
    );
  });
  it("does not continue list markers inside a blockquote fenced code block", () => {
    const doc = "> ```text\n> - literal\n> ```";
    const pos = doc.indexOf("- literal") + "- literal".length;
    const before = state(doc, pos);
    expect(syntaxTree(before).toString()).toContain("FencedCode");
    const after = run(before, handleSmartEnter);
    expect(after.doc.toString()).toBe("> ```text\n> - literal\n> \n> ```");
  });
  it("outdents one configured two-space level outside code", () => {
    let before = state("word", 0, 0, "  ");
    before = run(before, createHandleSmartTab("strict"));
    before = run(before, createHandleSmartTab("strict"));
    expect(before.doc.toString()).toBe("    word");
    const after = run(before, createHandleSmartShiftTab("strict"));
    expect(after.doc.toString()).toBe("  word");
  });
  it("outdents one configured two-space level inside code", () => {
    const doc = "```\n    const x = 1;\n```";
    const pos = doc.indexOf("const");
    const after = run(
      state(doc, pos, pos, "  "),
      createHandleSmartShiftTab("strict"),
    );
    expect(after.doc.toString()).toBe("```\n  const x = 1;\n```");
  });
  it("keeps the caret at content start after removing a quote marker with Backspace", () => {
    const after = run(state("> hello", 2), handleSmartBackspace);
    expect(after.doc.toString()).toBe("hello");
    expect(after.selection.main.head).toBe(0);
  });
  it("restores the original selected text when bold is toggled twice", () => {
    const original = state("foo", 0, 3);
    const once = run(original, toggleBold);
    expect(once.doc.toString()).toBe("**foo**");
    const twice = run(once, toggleBold);
    expect(twice.doc.toString()).toBe("foo");
  });
  it("quotes selected literal backticks as one inline-code span", () => {
    const text = "name`part";
    const after = run(state(text, 0, text.length), toggleInlineCode);
    const rendered = html(after.doc.toString());
    expect(rendered.querySelectorAll("code")).toHaveLength(1);
    expect(rendered.querySelector("code")?.textContent).toBe(text);
  });
  it("preserves literal backslashes in table inline-code cells across row insertion", () => {
    const doc = "| path | label |\n| --- | --- |\n| `C:\\Temp\\notes` | x |";
    const pos = doc.indexOf("C:");
    const before = html(doc).querySelector("code")?.textContent;
    expect(before).toBe("C:\\Temp\\notes");
    const after = run(state(doc, pos), insertTableRowBelow);
    expect(html(after.doc.toString()).querySelector("code")?.textContent).toBe(
      before,
    );
  });
  it("recognizes a one-column table produced by the table picker", () => {
    const doc = "| only |\n| --- |\n| value |";
    const pos = doc.indexOf("value");
    expect(html(doc).querySelectorAll("table")).toHaveLength(1);
    const before = state(doc, pos);
    const after = run(before, createHandleSmartTab("strict"));
    expect(after.doc.toString()).toBe(doc + "\n|  |");
  });
  it("pastes a URL with an unmatched closing parenthesis without truncating the destination", () => {
    const v = view(state("link", 0, 4));
    const url = "https://example.com/a)b";
    expect(handleStructuredPaste(v, paste(url))).toBe(true);
    expect(
      html(v.state.doc.toString()).querySelector("a")?.getAttribute("href"),
    ).toBe(url);
  });
  it("preserves Unicode selection across bold formatting and Undo/Redo", () => {
    const doc = "前😀é后";
    const before = state(doc, 1, doc.length - 1);
    const after = run(before, toggleBold);
    expect(after.doc.toString()).toBe("前**😀é**后");
    const undone = run(after, undo);
    expect(undone.doc.toString()).toBe(doc);
    const redone = run(undone, redo);
    expect(redone.doc.toString()).toBe(after.doc.toString());
  });
  it("restores the full original document after undoing a table mutation", () => {
    const doc = "before\n\n| x | y |\n| --- | --- |\n| 😄 | 中文 |\n\nafter";
    const pos = doc.indexOf("😄");
    const changed = run(state(doc, pos), insertTableRowBelow);
    const undone = run(changed, undo);
    expect(undone.doc.toString()).toBe(doc);
  });
});

it.each([
  [
    "```markdown\n> example\n- literal\n```",
    "```markdown\n> example\n- literal\n\n```",
  ],
  [
    "> ```markdown\n> > example\n> - literal\n> ```",
    "> ```markdown\n> > example\n> - literal\n> \n> ```",
  ],
  ["```text\n    ```\n- literal\n```", "```text\n    ```\n- literal\n\n```"],
  ["- ```text\n  - literal\n  ```", "- ```text\n  - literal\n  \n  ```"],
])(
  "keeps code literal under container and fence variations: %s",
  (doc, expected) => {
    const pos = doc.indexOf("- literal") + "- literal".length;
    const before = state(doc, pos);
    let node = syntaxTree(before).resolveInner(pos, -1);
    while (node.parent && node.name !== "FencedCode") node = node.parent;
    expect(node.name).toBe("FencedCode");
    expect(run(before, handleSmartEnter).doc.toString()).toBe(expected);
  },
);

it.each([
  "``",
  "`",
  "```literal``",
  "name`part",
  "a`b``c",
  " foo ",
  "`foo",
  "bar`",
])("preserves literal code and toggles it back: %s", (text) => {
  const once = run(state(text, 0, text.length), toggleInlineCode);
  expect(html(once.doc.toString()).querySelector("code")?.textContent).toBe(
    text,
  );
  expect(run(once, toggleInlineCode).doc.toString()).toBe(text);
});

it("formats a large selection without spreading matches onto the call stack", () => {
  const text = "a`".repeat(150000) + "a";
  const after = run(state(text, 0, text.length), toggleInlineCode);
  expect(html(after.doc.toString()).querySelector("code")?.textContent).toBe(
    text,
  );
});

it.each([
  "`C:\\Temp`",
  "``C:\\Temp ` x``",
  "\\`C:\\Temp\\`",
  "a\\*b",
  "`a\\|b`",
  "`\\\\|`",
  "a\\\\",
])("preserves table cell rendering across a structural edit: %s", (cell) => {
  const doc = "| A | B |\n| --- | --- |\n| " + cell + " | keep |";
  const original = html(doc).querySelector("tbody td")?.innerHTML;
  expect(original).toBeTruthy();
  const after = run(
    state(doc, doc.lastIndexOf("| keep") - 1),
    insertTableRowBelow,
  );
  expect(html(after.doc.toString()).querySelector("tbody td")?.innerHTML).toBe(
    original,
  );
});

it.each([false, true])(
  "keeps a parenthesized URL clickable in Live and Reading, selection=%s",
  (selected) => {
    const url = "https://example.com/a)b";
    const v = view(state("link", 0, selected ? 4 : 0));
    expect(handleStructuredPaste(v, paste(url))).toBe(true);
    const doc = v.state.doc.toString();
    expect(html(doc).querySelector("a")?.getAttribute("href")).toBe(url);
    expect(findClickableEditorLinkAt(doc, 1)).toEqual({
      kind: "href",
      href: url,
    });
  },
);

it.each([
  "```text\n1. literal one\n9. literal nine\n```",
  "> ```text\n> 1. literal one\n> 9. literal nine\n> ```",
  "- ```text\n  1. literal one\n  9. literal nine\n  ```",
  "    1. literal one\n    9. literal nine",
  "1. parent\n\n        9. literal one\n        8. literal two\n\n2. outside",
])(
  "does not normalize code markers or count them as external list items: %s",
  (doc) => {
    const source = doc + "\n\n1. actual one\n8. actual two";
    const before = state(source);
    const changes = getStrictOrderedListNormalizationChanges(before);
    expect(changes).not.toBeNull();
    expect(before.update({ changes: changes! }).state.doc.toString()).toBe(
      doc + "\n\n1. actual one\n2. actual two",
    );
  },
);

it("keeps ordered examples in YAML literal blocks unchanged when editing the body", () => {
  const metadata =
    "---\ndescription: |\n  ---\n  1. first\n  9. literal\n---\n\n";
  const before = state(metadata + "1. one\n9. two");
  const changes = getStrictOrderedListNormalizationChanges(before);
  expect(before.update({ changes: changes! }).state.doc.toString()).toBe(
    metadata + "1. one\n2. two",
  );
});

it("does not continue numbered text inside indented code", () => {
  const source = "    # sample\n    1. literal";
  const next = run(state(source), handleSmartEnter);
  expect(next.doc.toString().trimEnd()).toBe(source);
  expect(next.doc.lines).toBe(3);
});

it.each(["````", "~~~~"])(
  "preserves shorter fences and pseudo-closers inside %s",
  (fence) => {
    const code = [
      fence.slice(1),
      "A. example",
      fence + "info",
      "B. literal",
      "2.AIGC",
    ].join("\n");
    const host = html(
      [fence + "md", code, fence, "", "A. real", "B. list"].join("\n"),
    );
    expect(host.querySelector("code")?.textContent?.trimEnd()).toBe(code);
    expect(host.querySelector("ol")?.getAttribute("type")).toBe("A");
  },
);

it("keeps a pipe table literal after a pseudo-closer in a code sample", () => {
  const code = [
    "```info",
    "| left | right |",
    "",
    "| — | — |",
    "| a | b |",
  ].join("\n");
  expect(
    html(["```md", code, "```"].join("\n"))
      .querySelector("code")
      ?.textContent?.trimEnd(),
  ).toBe(code);
});

describe("选区格式和原文保护", () => {
  it.each([
    ["前甲乙后", 1, 3, "前\n```\n甲乙\n```\n后"],
    ["甲\n乙\n丙", 0, 4, "```\n甲\n乙\n```\n丙"],
    ["```md\n正文\n```", 0, 12, "````\n```md\n正文\n```\n````"],
    ["左右", 1, 1, "左\n```\n\n```\n右"],
  ] as const)("插入代码块保留正文 %s", (doc, from, to, expected) => {
    const next = run(state(doc, to, from), insertCodeBlock);
    expect(next.doc.toString()).toBe(expected);
    expect(
      next.sliceDoc(next.selection.main.from, next.selection.main.to),
    ).toBe(doc.slice(from, to).replace(/\n$/, ""));
    expect(run(next, undo).doc.toString()).toBe(doc);
  });

  it.each([
    ["**正文**", 0, 6, "***正文***"],
    ["**正文**", 2, 4, "***正文***"],
    [" 正文 ", 0, 4, " *正文* "],
  ] as const)("斜体叠加和取消 %s", (doc, from, to, expected) => {
    const next = run(state(doc, to, from), toggleItalic);
    expect(next.doc.toString()).toBe(expected);
    expect(html(expected).querySelector("em")?.textContent).toBe("正文");
    expect(run(next, toggleItalic).doc.toString()).toBe(doc);
  });

  it.each(["    code", "`code`", "```md\ncode\n```"])(
    "代码中的网址按原文粘贴 %s",
    (doc) => {
      const v = view(state(doc, doc.indexOf("code") + 1));
      expect(handleStructuredPaste(v, paste("https://a.test"))).toBe(false);
    },
  );

  it.each(["[链接]()", "![图片]()", "[链接](old)"])(
    "替换链接目标时不嵌套链接 %s",
    (doc) => {
      const v = view(state(doc, doc.indexOf("(") + 1, doc.length - 1));
      expect(handleStructuredPaste(v, paste("https://a.test/a)b"))).toBe(true);
      expect(v.state.doc.toString()).toBe(
        doc.replace(/\(.*\)/, "(<https://a.test/a)b>)"),
      );
    },
  );
});

it.each([
  ["- [x] 已完成", "- [ ] "],
  ["> - [X] 已完成", "> - [ ] "],
  ["```md\n> 代码", ""],
  ["> ```md\n> > 代码", "> "],
])("回车只延续需要的标记 %s", (doc, continuation) => {
  const next = run(state(doc), handleSmartEnter);
  expect(next.doc.toString()).toBe(doc + "\n" + continuation);
});

it("多行粘贴保留已完成项，新增任务默认为未完成", () => {
  const v = view(state("- [x] 原任务"));
  expect(handleStructuredPaste(v, paste("。\n新任务"))).toBe(true);
  expect(v.state.doc.toString()).toBe("- [x] 原任务。\n- [ ] 新任务");
});

it("公式中的负号和序号不参与列表续写和自动编号", () => {
  const doc = "$$\n- x\n1. a\n9. b\n$$\n\n1. 甲\n8. 乙";
  const before = state(doc, doc.indexOf("x") + 1);
  expect(run(before, handleSmartEnter).doc.toString()).toBe(
    doc.replace("x", "x\n"),
  );
  const changes = getStrictOrderedListNormalizationChanges(before);
  expect(before.update({ changes: changes! }).state.doc.toString()).toBe(
    doc.replace("8. 乙", "2. 乙"),
  );
});

it.each([
  ["A. 甲\nB. 乙\nC. 丙", "D. "],
  ["C. 第三项", "D. "],
  ["H. 甲\nI. 乙", "J. "],
  ["i. 甲\nii. 乙", "iii. "],
  ["IV. 甲\nV. 乙", "VI. "],
])("字母和罗马数字续写 %s", (doc, marker) => {
  expect(run(state(doc), handleSmartEnter).doc.toString()).toBe(
    doc + "\n" + marker,
  );
  expect(getStrictOrderedListNormalizationChanges(state(doc))).toBeNull();
});

it.each(["\n\n", "\n\n\n"])("独立编号组保留各自的标记 %j", (separator) => {
  const doc = [
    "1. 数字\n2. 数字",
    "A. 字母\nB. 字母",
    "i. 罗马\nii. 罗马",
  ].join(separator);
  expect(getStrictOrderedListNormalizationChanges(state(doc))).toBeNull();
});

it("阅读模式保留空行分隔的数字、字母和罗马数字组", () => {
  const doc = "1. 数字\n2. 数字\n\nA. 字母\nB. 字母\n\ni. 罗马\nii. 罗马";
  expect(
    Array.from(html(doc).querySelectorAll("ol"), (list) =>
      list.getAttribute("type"),
    ),
  ).toEqual([null, "A", "i"]);
});
