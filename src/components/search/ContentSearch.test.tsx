/** @vitest-environment happy-dom */

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import {
  ContentSearch,
  findClosestMatchIndex,
  findContentSearchMatches,
  MAX_MATCHES,
} from "./ContentSearch";
import {
  clearActiveEditorView,
  registerActiveEditorView,
} from "../../utils/editorSelectionBridge";
import { defaultSettings, useAppStore } from "../../store/appStore";
import { ViewMode } from "../../types";

describe("findContentSearchMatches", () => {
  it("按 Unicode 字符边界区分独立词和词内片段", () => {
    const content = "苹果汁 苹果，青苹果 _苹果 (Café) Café2 cafe\u0301";
    const { matches } = findContentSearchMatches(content, "苹果|café|cafe", {
      caseSensitive: false,
      useRegex: true,
      wholeWord: true,
    });
    expect(
      matches.map(({ index, length }) => content.slice(index, index + length)),
    ).toEqual(["苹果", "Café"]);
  });

  it("跳过表情前的零长度匹配并继续搜索", () => {
    const { matches } = findContentSearchMatches("🍎 苹果", "(?=🍎)|苹果", {
      caseSensitive: false,
      useRegex: true,
      wholeWord: true,
    });
    expect(matches).toEqual([{ index: 3, length: 2 }]);
  });

  it("正则全字匹配对每个备选词都检查左右边界", () => {
    const { matches } = findContentSearchMatches(
      "food xbar foo bar",
      "foo|bar",
      {
        caseSensitive: false,
        useRegex: true,
        wholeWord: true,
      },
    );
    expect(matches.map((match) => match.index)).toEqual([10, 14]);
  });

  it("finds matches without computing line/column", () => {
    const { matches, truncated } = findContentSearchMatches(
      "foo bar foo",
      "foo",
      { caseSensitive: false, useRegex: false, wholeWord: false },
    );
    expect(truncated).toBe(false);
    expect(matches).toEqual([
      { index: 0, length: 3 },
      { index: 8, length: 3 },
    ]);
  });

  it("finds 5000 matches in a 1MB document within 300ms", () => {
    const needle = "MATCHTOK";
    const padding = "x".repeat(200);
    const chunk = `${needle}${padding}`;
    const repeats = 5000;
    const content = chunk.repeat(repeats);
    expect(content.length).toBeGreaterThan(1_000_000);

    const started = performance.now();
    const { matches, truncated } = findContentSearchMatches(content, needle, {
      caseSensitive: true,
      useRegex: false,
      wholeWord: false,
    });
    const elapsed = performance.now() - started;

    expect(elapsed).toBeLessThan(300);
    expect(matches.length).toBe(MAX_MATCHES);
    expect(truncated).toBe(true);
  });
});

describe("findClosestMatchIndex", () => {
  it("keeps the nearest match after content changes", () => {
    const matches = [
      { index: 10, length: 3 },
      { index: 80, length: 3 },
      { index: 200, length: 3 },
    ];
    expect(findClosestMatchIndex(matches, 78)).toBe(1);
    expect(findClosestMatchIndex(matches, 0)).toBe(0);
  });
});

describe("ContentSearch replace history", () => {
  beforeEach(() => {
    useAppStore.setState({
      files: [
        {
          id: "/vault/a.md",
          name: "a.md",
          type: "file",
          path: "/vault/a.md",
        },
      ],
      openTabs: ["/vault/a.md"],
      activeTabId: "/vault/a.md",
      fileContents: { "/vault/a.md": "hello world hello" },
      lastSavedContent: { "/vault/a.md": "hello world hello" },
      settings: { ...defaultSettings },
      viewMode: ViewMode.LIVE,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("puts replace into CodeMirror history so undo restores the original text", async () => {
    vi.useFakeTimers();
    const view = new EditorView({
      state: EditorState.create({
        doc: "hello world hello",
        extensions: [history()],
      }),
    });
    registerActiveEditorView(view, "/vault/a.md");

    const { getByPlaceholderText, getByText } = render(
      <ContentSearch onClose={() => undefined} />,
    );

    fireEvent.change(getByPlaceholderText(/搜索|Search/i), {
      target: { value: "hello" },
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    fireEvent.click(getByText(/替换|Replace/i));
    const replaceInput = document.querySelector(
      'input[placeholder*="替换"], input[placeholder*="Replace"]',
    ) as HTMLInputElement | null;
    expect(replaceInput).toBeTruthy();
    fireEvent.change(replaceInput!, { target: { value: "hi" } });
    const replaceCurrent = Array.from(document.querySelectorAll("button")).find(
      (button) =>
        /替换|Replace/.test(button.textContent ?? "") &&
        button.getAttribute("aria-pressed") == null &&
        !(button as HTMLButtonElement).disabled,
    );
    expect(replaceCurrent).toBeTruthy();
    fireEvent.click(replaceCurrent!);
    expect(document.activeElement).toBe(getByPlaceholderText(/搜索|Search/i));

    expect(view.state.doc.toString()).toBe("hi world hello");
    undo(view);
    expect(view.state.doc.toString()).toBe("hello world hello");

    clearActiveEditorView(view);
    view.destroy();
  });

  it("仅有一个匹配时可重新定位，搜索词变更后不会替换旧结果", async () => {
    vi.useFakeTimers();
    const source = "hello world hello";
    const view = new EditorView({ doc: source });
    registerActiveEditorView(view, "/vault/a.md");
    try {
      const panel = render(<ContentSearch onClose={() => undefined} />);
      const input = panel.getByPlaceholderText(/搜索|Search/i);
      fireEvent.change(input, { target: { value: "world" } });
      await act(() => vi.advanceTimersByTimeAsync(200));
      view.dispatch({ selection: { anchor: 0 } });
      fireEvent.click(panel.getByTitle(/下一个匹配|Next match/i));
      expect(view.state.selection.main).toMatchObject({ from: 6, to: 11 });

      fireEvent.click(panel.getByText(/替换|Replace/i));
      fireEvent.change(input, { target: { value: "hello" } });
      const button = panel.getByText(/^(替换|Replace)$/i, {
        selector: "button:not([aria-pressed])",
      });
      expect((button as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(button);
      expect(view.state.doc.toString()).toBe(source);
      await act(() => vi.advanceTimersByTimeAsync(200));
      registerActiveEditorView(view, "/vault/b.md");
      fireEvent.click(button);
      expect(view.state.doc.toString()).toBe(source);
      registerActiveEditorView(view, "/vault/a.md");
      fireEvent.click(button);
      expect(view.state.doc.toString()).toBe(" world hello");
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });

  it.each([
    ["hello", "hi", "hi world hello", false],
    ["(hel)(lo)(?= world)", "$2-$1", "lo-hel world hello", true],
  ])(
    "快速连续替换 %s 不会再次覆盖旧位置",
    async (pattern, replacement, expected, useRegex) => {
      vi.useFakeTimers();
      const source = "hello world hello";
      const view = new EditorView({
        state: EditorState.create({ doc: source, extensions: [history()] }),
      });
      registerActiveEditorView(view, "/vault/a.md");
      try {
        const panel = render(<ContentSearch onClose={() => undefined} />);
        fireEvent.change(panel.getByPlaceholderText(/搜索|Search/i), {
          target: { value: pattern },
        });
        if (useRegex) fireEvent.click(panel.getByTitle(/正则|Regex/i));
        await act(() => vi.advanceTimersByTimeAsync(200));
        fireEvent.click(panel.getByText(/替换|Replace/i));
        fireEvent.change(panel.getByPlaceholderText(/替换|Replace/i), {
          target: { value: replacement },
        });
        const button = panel.getByText(/^(替换|Replace)$/i, {
          selector: "button:not([aria-pressed])",
        });
        fireEvent.click(button);
        fireEvent.click(button);
        expect(view.state.doc.toString()).toBe(expected);
        undo(view);
        expect(view.state.doc.toString()).toBe(source);
      } finally {
        clearActiveEditorView(view);
        view.destroy();
      }
    },
  );

  it.each([
    {
      source: "foobar",
      pattern: "foo(?=bar)",
      replacement: "baz",
      expected: "bazbar",
    },
    {
      source: "foobar",
      pattern: "(?<=foo)bar",
      replacement: "baz",
      expected: "foobaz",
    },
    {
      source: "foobar",
      pattern: "(foo)(?=bar)",
      replacement: "$1!",
      expected: "foo!bar",
    },
    {
      source: "foobar",
      pattern: "foo(?=bar)",
      replacement: "$&-$'",
      expected: "foo-barbar",
    },
    {
      source: "foobar",
      pattern: "(?<word>foo)(?=bar)",
      replacement: "$<word>!",
      expected: "foo!bar",
    },
    {
      source: "foobar",
      pattern: "(foo)(z)?(?=bar)",
      replacement: "$2-$10-$$",
      expected: "-foo0-$bar",
    },
    {
      source: "pre foobar",
      pattern: "foo(?=bar)",
      replacement: "$`x",
      expected: "pre pre xbar",
    },
  ])(
    "全部替换保留正则上下文：$pattern",
    async ({ source, pattern, replacement, expected }) => {
      vi.useFakeTimers();
      useAppStore.getState().updateTabContent("/vault/a.md", source);
      const view = new EditorView({
        state: EditorState.create({ doc: source, extensions: [history()] }),
      });
      registerActiveEditorView(view, "/vault/a.md");
      try {
        const { getByPlaceholderText, getByTitle, getByText } = render(
          <ContentSearch onClose={() => undefined} />,
        );
        fireEvent.change(getByPlaceholderText(/搜索|Search/i), {
          target: { value: pattern },
        });
        fireEvent.click(getByTitle(/正则|Regex/i));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(200);
        });
        fireEvent.click(getByText(/替换|Replace/i));
        fireEvent.change(getByPlaceholderText(/替换|Replace/i), {
          target: { value: replacement },
        });
        fireEvent.click(getByText(/全部替换|Replace all/i));
        expect(view.state.doc.toString()).toBe(expected);
        undo(view);
        expect(view.state.doc.toString()).toBe(source);
      } finally {
        clearActiveEditorView(view);
        view.destroy();
      }
    },
  );

  it("全部替换保持未改动文本中的光标位置和撤销选区", async () => {
    vi.useFakeTimers();
    const source = "foobar untouched foobar";
    useAppStore.getState().updateTabContent("/vault/a.md", source);
    const view = new EditorView({
      state: EditorState.create({ doc: source, extensions: [history()] }),
    });
    registerActiveEditorView(view, "/vault/a.md");
    try {
      const { getByPlaceholderText, getByTitle, getByText } = render(
        <ContentSearch onClose={() => undefined} />,
      );
      fireEvent.change(getByPlaceholderText(/搜索|Search/i), {
        target: { value: "foo(?=bar)" },
      });
      fireEvent.click(getByTitle(/正则|Regex/i));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      fireEvent.click(getByText(/替换|Replace/i));
      fireEvent.change(getByPlaceholderText(/替换|Replace/i), {
        target: { value: "x" },
      });
      const anchor = source.indexOf("untouched") + 2;
      view.dispatch({ selection: { anchor } });
      fireEvent.click(getByText(/全部替换|Replace all/i));
      expect(view.state.doc.toString()).toBe("xbar untouched xbar");
      expect(view.state.selection.main.anchor).toBe(anchor - 2);
      undo(view);
      expect(view.state.doc.toString()).toBe(source);
      expect(view.state.selection.main.anchor).toBe(anchor);
    } finally {
      clearActiveEditorView(view);
      view.destroy();
    }
  });
});
