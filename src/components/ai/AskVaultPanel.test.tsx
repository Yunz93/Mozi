// @vitest-environment happy-dom
import React from "react";
import { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { registerActiveEditorView } from "../../utils/editorSelectionBridge";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskVaultPanel } from "./AskVaultPanel";
import { defaultSettings, useAppStore } from "../../store/appStore";
import { ViewMode } from "../../types";
import {
  __resetPreviewNavigationBridgeForTests,
  registerPreviewPane,
} from "../../utils/previewNavigationBridge";
import type { RetrieveHit } from "../../types/vaultIndex";

const mocks = vi.hoisted(() => ({
  retrieve: vi.fn(),
  answer: vi.fn(),
  history: vi.fn(),
  editorFocus: vi.fn(),
  ensureAi: vi.fn(),
}));
vi.mock("../../utils/editorSelectionBridge", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../utils/editorSelectionBridge")
  >()),
  requestEditorRangeFocus: mocks.editorFocus,
}));
vi.mock("../../hooks/useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key, language: "en" }),
}));
vi.mock("../../services/secureSettingsService", () => ({
  hydrateSensitiveSettingsIntoStore: async () =>
    useAppStore.getState().settings,
}));
vi.mock("../../services/aiService", () => ({
  ensureAIConfiguration: (...args: unknown[]) => mocks.ensureAi(...args),
}));
vi.mock("../../utils/markdown", () => ({
  renderMarkdown: (markdown: string) => markdown,
}));
vi.mock("../../services/vault/askVaultService", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("../../services/vault/askVaultService")
    >();
  return {
    ...original,
    retrieveAskVaultHits: (...args: unknown[]) => mocks.retrieve(...args),
    answerAskVaultFromHits: (...args: unknown[]) => mocks.answer(...args),
    loadAskVaultHistory: async () => [],
    appendAskVaultHistory: (...args: unknown[]) => mocks.history(...args),
  };
});

function hit(path: string): RetrieveHit {
  return {
    chunk: {
      id: path,
      path,
      relPath: path,
      text: path,
      titlePath: [],
      headingAnchor: null,
      startLine: 1,
      endLine: 1,
      contentHash: "hash",
    },
    score: 1,
    source: "keyword",
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function renderPanel(
  overrides: Partial<React.ComponentProps<typeof AskVaultPanel>> = {},
) {
  return render(
    <AskVaultPanel
      open
      onClose={() => {}}
      onOpenFile={() => {}}
      readFile={async (file) => file.path}
      {...overrides}
    />,
  );
}
function chooseScope(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "askVault_scope" }));
  fireEvent.click(screen.getByRole("option", { name }));
}
async function send() {
  fireEvent.click(screen.getByRole("button", { name: "askVault_ask" }));
  const confirm = await screen.findByRole("button", { name: "xz_confirm" });
  expect(mocks.answer).not.toHaveBeenCalled();
  fireEvent.click(confirm);
}
async function retrieve() {
  fireEvent.click(screen.getByRole("button", { name: "xz_options" }));
  fireEvent.click(screen.getByRole("button", { name: "askVault_retrieve" }));
  await waitFor(() =>
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "askVault_ask" })
        .disabled,
    ).toBe(false),
  );
}

beforeEach(() => {
  mocks.ensureAi.mockReset().mockReturnValue({ ok: true });
  mocks.retrieve.mockReset().mockResolvedValue([hit("/vault/a.md")]);
  mocks.answer.mockReset().mockResolvedValue({
    answerMarkdown: "Answer [1]",
    citations: [
      { ...hit("/vault/a.md").chunk, index: 1, snippet: "/vault/a.md" },
    ],
    usedChunkIds: [],
    model: "test",
    retrievedAt: 0,
  });
  mocks.history.mockReset().mockResolvedValue(undefined);
  mocks.editorFocus.mockReset();
  __resetPreviewNavigationBridgeForTests();
  useAppStore.setState({
    settings: {
      ...defaultSettings,
      language: "en",
      aiProvider: "codex",
      codexApiKey: "test-key",
    },
    fileContents: {},
    rootFolderPath: "/vault",
    currentFilePath: "/vault/a.md",
    activeTabId: "/vault/a.md",
    viewMode: ViewMode.LIVE,
    linkIndexProgress: {
      phase: "idle",
      done: 0,
      total: 0,
      currentPath: null,
      error: null,
      builtAt: null,
    },
    chunkIndex: {
      version: 1,
      vaultRoot: "/vault",
      builtAt: 0,
      byPath: { "/vault/a.md": [hit("/vault/a.md").chunk] },
    },
  });
});
afterEach(() => {
  cleanup();
  registerActiveEditorView(null, null);
  vi.restoreAllMocks();
  __resetPreviewNavigationBridgeForTests();
  vi.unstubAllGlobals();
});

it("切换小知页签和写作模式只标记当前项，并保留输入内容", () => {
  renderPanel({ analyze: vi.fn() });
  const button = (name: string) => screen.getByRole("button", { name });
  const ask = button("writing_ask");
  const write = button("writing_tab");
  expect(ask.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(write);
  expect(ask.getAttribute("aria-pressed")).toBe("false");
  expect(write.getAttribute("aria-pressed")).toBe("true");
  const input = screen.getByRole("textbox", { name: "writing_input" });
  fireEvent.change(input, { target: { value: "渡口" } });
  fireEvent.click(button("writing_more"));
  fireEvent.click(button("writing_full"));
  expect(
    button("writing_full · writing_more").getAttribute("aria-pressed"),
  ).toBe("true");
  expect(button("writing_write").getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByText("writing_helpFull")).toBeTruthy();
  fireEvent.click(button("writing_write"));
  expect(button("writing_more").getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByDisplayValue("渡口")).toBeTruthy();
});
describe("AskVaultPanel 来源定位视图", () => {
  it.each(["keyword", "semantic"] as const)(
    "未配置生成模型时仍可进行 %s 检索并定位来源",
    async (mode) => {
      mocks.ensureAi.mockImplementation(() => {
        throw new Error("AI is not configured");
      });
      useAppStore.setState((state) => ({
        settings: {
          ...state.settings,
          codexApiKey: "",
          embeddingProvider: mode === "keyword" ? "none" : "builtin",
          searchModeDefault: mode,
        },
        semanticReady: mode === "semantic",
      }));
      const onOpenFile = vi.fn();
      renderPanel({ onOpenFile });
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "question" },
      });
      expect(screen.queryByRole("button", { name: "askVault_ask" })).toBeNull();
      const retrieveButton = screen.getByRole<HTMLButtonElement>("button", {
        name: "askVault_retrieve",
      });
      expect(retrieveButton.disabled).toBe(false);
      fireEvent.click(retrieveButton);
      await waitFor(() => expect(mocks.retrieve).toHaveBeenCalledOnce());
      fireEvent.click(
        await waitFor(() => {
          const source = document.querySelector<HTMLButtonElement>(
            ".ask-vault-source-item",
          );
          expect(source).not.toBeNull();
          return source!;
        }),
      );
      await waitFor(() => expect(onOpenFile).toHaveBeenCalledOnce());
      expect(mocks.answer).not.toHaveBeenCalled();
    },
  );

  it("纯语义索引未就绪时提示准备条件，不执行空检索", () => {
    useAppStore.setState((state) => ({
      settings: {
        ...state.settings,
        embeddingProvider: "builtin",
        searchModeDefault: "semantic",
      },
      semanticReady: false,
    }));
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    fireEvent.click(screen.getByRole("button", { name: "xz_options" }));
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "askVault_retrieve",
      }).disabled,
    ).toBe(true);
    expect(screen.getByText("askVault_needSemantic")).toBeTruthy();
    expect(mocks.retrieve).not.toHaveBeenCalled();
  });

  it("丢弃切库后延迟完成的来源打开请求", async () => {
    const opening = deferred<void>();
    const target = hit("/vault/source.md");
    mocks.retrieve.mockResolvedValueOnce([target]);
    const onOpenFile = vi.fn((file) => {
      useAppStore.setState({
        activeTabId: file.id,
        currentFilePath: file.path,
        fileContents: { [file.id]: "source" },
      });
      return opening.promise;
    });
    renderPanel({ onOpenFile });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    await retrieve();
    fireEvent.click(
      document.querySelector<HTMLButtonElement>(".ask-vault-source-item")!,
    );
    await waitFor(() => expect(onOpenFile).toHaveBeenCalledOnce());
    await act(async () => {
      useAppStore.setState({ rootFolderPath: "/other-vault" });
      opening.resolve();
    });
    expect(mocks.editorFocus).not.toHaveBeenCalled();
  });

  it("读盘期间有新缓冲时用最新内容计算来源选区", async () => {
    const reading = deferred<string>();
    const target = hit("/vault/source.md");
    target.chunk.startLine = 3;
    target.chunk.endLine = 3;
    target.chunk.text = "latest text";
    mocks.retrieve.mockResolvedValueOnce([target]);
    const readFile = vi.fn(() => reading.promise);
    renderPanel({
      readFile,
      onOpenFile: async (file) => {
        useAppStore.setState({
          activeTabId: file.id,
          currentFilePath: file.path,
          fileContents: {},
        });
      },
    });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    await retrieve();
    fireEvent.click(
      document.querySelector<HTMLButtonElement>(".ask-vault-source-item")!,
    );
    await waitFor(() => expect(readFile).toHaveBeenCalledOnce());
    const latest = "# Updated longer\n\nlatest text\n";
    await act(async () => {
      useAppStore.setState({ fileContents: { [target.chunk.path]: latest } });
      reading.resolve("old\n\nstale\n");
    });
    expect(mocks.editorFocus).toHaveBeenCalledWith(
      target.chunk.path,
      latest.indexOf("latest text"),
      latest.length,
      { alignTopRatio: 0.25 },
    );
  });

  it("读盘后若已选择另一篇文档，不发送迟到的定位", async () => {
    const reading = deferred<string>();
    const target = hit("/vault/source.md");
    mocks.retrieve.mockResolvedValueOnce([target]);
    const readFile = vi.fn(() => reading.promise);
    renderPanel({
      readFile,
      onOpenFile: async (file) => {
        useAppStore.setState({
          activeTabId: file.id,
          currentFilePath: file.path,
          fileContents: {},
        });
      },
    });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    await retrieve();
    fireEvent.click(
      document.querySelector<HTMLButtonElement>(".ask-vault-source-item")!,
    );
    await waitFor(() => expect(readFile).toHaveBeenCalledOnce());
    await act(async () => {
      useAppStore.setState({
        activeTabId: "/vault/other.md",
        currentFilePath: "/vault/other.md",
      });
      reading.resolve("source\n");
    });
    expect(mocks.editorFocus).not.toHaveBeenCalled();
  });

  it.each([ViewMode.PREVIEW, ViewMode.LIVE])(
    "在%s只定位可见面板并读取新打开的正文",
    async (mode) => {
      const target = hit("/vault/source.md");
      target.chunk.headingAnchor = "conclusion";
      target.chunk.startLine = 3;
      target.chunk.endLine = 3;
      target.chunk.text = "## Conclusion";
      mocks.retrieve.mockResolvedValueOnce([target]);
      useAppStore.setState({ viewMode: mode, fileContents: {} });
      const content = "# Intro\n\n## Conclusion\nLatest source text";
      const container = document.createElement("div");
      container.innerHTML =
        '<article class="markdown-body"><h2 id="conclusion">Conclusion</h2></article>';
      document.body.appendChild(container);
      Object.defineProperties(container, {
        clientHeight: { value: 400 },
        scrollHeight: { value: 3000 },
      });
      const heading = container.querySelector("h2")!;
      heading.getBoundingClientRect = () =>
        ({ top: 1600, height: 40 }) as DOMRect;
      container.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
      const scrollTo = vi.fn();
      container.scrollTo = scrollTo;
      registerPreviewPane(target.chunk.path, container);
      vi.stubGlobal(
        "requestAnimationFrame",
        (callback: FrameRequestCallback) => {
          callback(0);
          return 1;
        },
      );
      const readFile = vi.fn(async () => "stale disk contents");
      renderPanel({
        readFile,
        onOpenFile: async (file) => {
          useAppStore.setState({
            activeTabId: file.id,
            currentFilePath: file.path,
            fileContents: { [file.id]: content },
          });
        },
      });
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "question" },
      });
      await retrieve();
      fireEvent.click(
        document.querySelector<HTMLButtonElement>(".ask-vault-source-item")!,
      );
      await waitFor(() => {
        if (mode === ViewMode.PREVIEW) expect(scrollTo).toHaveBeenCalled();
        else expect(mocks.editorFocus).toHaveBeenCalled();
      });
      expect(readFile).not.toHaveBeenCalled();
      if (mode === ViewMode.PREVIEW) {
        expect(mocks.editorFocus).not.toHaveBeenCalled();
        expect(scrollTo).toHaveBeenCalledWith({ top: 1528, behavior: "auto" });
      } else {
        expect(scrollTo).not.toHaveBeenCalled();
        expect(mocks.editorFocus).toHaveBeenCalledWith(
          target.chunk.path,
          9,
          23,
          { alignTopRatio: 0.25 },
        );
      }
      container.remove();
    },
  );

  it("无标题的阅读来源只打开文档，不聚焦隐藏编辑器", async () => {
    mocks.retrieve.mockResolvedValueOnce([hit("/vault/plain.md")]);
    useAppStore.setState({ viewMode: ViewMode.PREVIEW });
    const onOpenFile = vi.fn(async (file) => {
      useAppStore.setState({
        activeTabId: file.id,
        currentFilePath: file.path,
        fileContents: { [file.id]: "Plain source" },
      });
    });
    renderPanel({ onOpenFile });
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    await retrieve();
    fireEvent.click(
      document.querySelector<HTMLButtonElement>(".ask-vault-source-item")!,
    );
    await waitFor(() => expect(onOpenFile).toHaveBeenCalledOnce());
    expect(mocks.editorFocus).not.toHaveBeenCalled();
  });
});

describe("AskVaultPanel 检索身份", () => {
  it("问题和范围不变时复用已预览片段", async () => {
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    await retrieve();
    await send();
    await waitFor(() => expect(mocks.answer).toHaveBeenCalledTimes(1));
    expect(mocks.retrieve).toHaveBeenCalledTimes(1);
  });

  it("仅检索显示片段数量，不调用生成模型，并提示自定义语义接口", async () => {
    useAppStore.setState({
      settings: {
        ...useAppStore.getState().settings,
        embeddingProvider: "openai-compatible",
        searchModeDefault: "hybrid",
      },
    });
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "渡轮" },
    });
    await retrieve();
    expect(await screen.findByText("askVault_sourceCount")).toBeTruthy();
    expect(screen.getByTitle("askVault_embeddingNotice")).toBeTruthy();
    expect(mocks.answer).not.toHaveBeenCalled();
  });

  it.each(["scope", "file", "vault"])("%s 改变后重新检索", async (change) => {
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    if (change === "file") chooseScope("askVault_scopeCurrent");
    await retrieve();
    const newRoot = change === "vault" ? "/other" : "/vault";
    const resultPath = newRoot + (change === "file" ? "/b.md" : "/a.md");
    const newHits = [hit(resultPath)];
    newHits[0].chunk.id = "updated";
    mocks.retrieve.mockResolvedValueOnce(newHits);
    if (change === "scope") chooseScope("askVault_scopeCurrent");
    else
      act(() =>
        useAppStore.setState(
          change === "file"
            ? { currentFilePath: "/vault/b.md" }
            : { rootFolderPath: "/other" },
        ),
      );
    act(() =>
      useAppStore.setState({
        chunkIndex: {
          version: 1,
          vaultRoot: newRoot,
          builtAt: 1,
          byPath: { [resultPath]: [newHits[0].chunk] },
        },
      }),
    );
    if (change === "vault")
      fireEvent.change(screen.getByRole("textbox"), {
        target: { value: "question" },
      });
    await send();
    await waitFor(() => expect(mocks.answer).toHaveBeenCalledTimes(1));
    expect(mocks.retrieve).toHaveBeenCalledTimes(2);
    expect(mocks.answer.mock.calls[0][1]).toEqual(newHits);
  });

  it("丢弃旧范围延迟返回的检索片段", async () => {
    const oldRequest = deferred<RetrieveHit[]>();
    mocks.retrieve.mockReturnValueOnce(oldRequest.promise);
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    fireEvent.click(screen.getByRole("button", { name: "xz_options" }));
    fireEvent.click(screen.getByRole("button", { name: "askVault_retrieve" }));
    await waitFor(() => expect(mocks.retrieve).toHaveBeenCalledTimes(1));
    chooseScope("askVault_scopeCurrent");
    await act(async () => {
      oldRequest.resolve([hit("/vault/outside.md")]);
    });
    const newHits = [hit("/vault/a.md")];
    mocks.retrieve.mockResolvedValueOnce(newHits);
    await send();
    await waitFor(() => expect(mocks.answer).toHaveBeenCalledTimes(1));
    expect(mocks.answer.mock.calls[0][1]).toEqual(newHits);
  });

  it("切换知识库后丢弃旧回答，不写入新面板历史", async () => {
    const oldAnswer = deferred<unknown>();
    mocks.answer.mockReturnValueOnce(oldAnswer.promise);
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    await send();
    await waitFor(() => expect(mocks.answer).toHaveBeenCalledTimes(1));
    act(() => useAppStore.setState({ rootFolderPath: "/other" }));
    await act(async () => {
      oldAnswer.resolve({
        answerMarkdown: "Old vault answer",
        citations: [],
        usedChunkIds: [],
        model: "test",
        retrievedAt: 0,
      });
    });
    expect(screen.queryByText("Old vault answer")).toBeNull();
    expect(mocks.history).not.toHaveBeenCalled();
  });

  it("新范围请求仍在进行时，旧请求完成不能解除忙碌状态", async () => {
    const oldRequest = deferred<RetrieveHit[]>();
    const newRequest = deferred<RetrieveHit[]>();
    mocks.retrieve
      .mockReturnValueOnce(oldRequest.promise)
      .mockReturnValueOnce(newRequest.promise);
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "question" },
    });
    fireEvent.click(screen.getByRole("button", { name: "xz_options" }));
    fireEvent.click(screen.getByRole("button", { name: "askVault_retrieve" }));
    await waitFor(() => expect(mocks.retrieve).toHaveBeenCalledTimes(1));
    chooseScope("askVault_scopeCurrent");
    fireEvent.click(screen.getByRole("button", { name: "xz_options" }));
    fireEvent.click(screen.getByRole("button", { name: "askVault_retrieve" }));
    await waitFor(() => expect(mocks.retrieve).toHaveBeenCalledTimes(2));
    await act(async () => {
      oldRequest.resolve([hit("/vault/outside.md")]);
    });
    expect(
      screen
        .getAllByRole<HTMLButtonElement>("button", {
          name: "askVault_retrieving",
        })
        .every((button) => button.disabled),
    ).toBe(true);
    await act(async () => {
      newRequest.resolve([hit("/vault/a.md")]);
    });
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "askVault_ask" })
          .disabled,
      ).toBe(false),
    );
    await send();
    await waitFor(() => expect(mocks.answer).toHaveBeenCalledTimes(1));
    expect(mocks.answer.mock.calls[0][1]).toEqual([hit("/vault/a.md")]);
  });

  it("追问成功后仍将新回答追加到可见历史", async () => {
    vi.stubGlobal("crypto", {
      getRandomValues: crypto.getRandomValues.bind(crypto),
    });
    const now = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
    renderPanel();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "first" },
    });
    await send();
    await waitFor(() => expect(mocks.history).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "also more" },
    });
    fireEvent.click(screen.getByRole("button", { name: "askVault_ask" }));
    await waitFor(() => expect(mocks.history).toHaveBeenCalledTimes(2));
    const firstId = mocks.history.mock.calls[0][1].id;
    const secondId = mocks.history.mock.calls[1][1].id;
    now.mockRestore();
    expect(secondId).not.toBe(firstId);
    expect(mocks.answer.mock.calls[1][3]).toBe("first");
    fireEvent.click(screen.getByRole("button", { name: "askVault_history" }));
    expect(screen.getByRole("button", { name: /first/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /also more/ })).toBeTruthy();
  });
});

it("阅读或无笔记时提前引导，回到编辑后保留要求并清除过期错误", () => {
  const analyze = vi.fn();
  renderPanel({ analyze });
  fireEvent.click(screen.getByText("writing_tab"));
  const input = screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "writing_input",
  });
  const preview = screen.getByRole<HTMLButtonElement>("button", {
    name: "writing_preview",
  });
  fireEvent.change(input, { target: { value: "渡口的清晨" } });
  fireEvent.click(preview);
  expect(screen.getByRole("alert").textContent).toBe("writing_open");
  act(() => useAppStore.setState({ viewMode: ViewMode.PREVIEW }));
  expect(input.disabled).toBe(true);
  expect(preview.disabled).toBe(true);
  expect(screen.getByText("writing_readOnly")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  act(() =>
    useAppStore.setState({
      viewMode: ViewMode.LIVE,
      currentFilePath: null,
      activeTabId: null,
    }),
  );
  expect(input.disabled).toBe(true);
  expect(preview.disabled).toBe(true);
  expect(screen.getByText("writing_open")).toBeTruthy();
  act(() =>
    useAppStore.setState({
      currentFilePath: "/vault/a.md",
      activeTabId: "/vault/a.md",
    }),
  );
  expect(input.disabled).toBe(false);
  expect(preview.disabled).toBe(false);
  expect(input.value).toBe("渡口的清晨");
  expect(screen.queryByText("writing_open")).toBeNull();
  expect(analyze).not.toHaveBeenCalled();
});

it("审阅期间改动笔记会撤下插入按钮，并允许带原要求重新预览", async () => {
  const path = "/vault/a.md";
  function load(doc: string) {
    registerActiveEditorView(
      { state: EditorState.create({ doc }) } as EditorView,
      path,
    );
    act(() => useAppStore.setState({ fileContents: { [path]: doc } }));
  }
  load("原文");
  const analyze = vi.fn(async () => ({ optimizedMarkdown: "建议内容" }));
  renderPanel({ analyze });
  fireEvent.click(screen.getByText("writing_tab"));
  fireEvent.change(screen.getByRole("textbox", { name: "writing_input" }), {
    target: { value: "渡口的清晨" },
  });
  fireEvent.click(screen.getByText("writing_preview"));
  expect(await screen.findByText("xz_atCursor")).toBeTruthy();
  load("改动后的正文");
  expect(screen.queryByText("xz_atCursor")).toBeNull();
  expect(screen.getByText("writing_recheck")).toBeTruthy();
  expect(screen.getByDisplayValue("渡口的清晨")).toBeTruthy();
  expect(analyze).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText("writing_retry"));
  expect(await screen.findByText("xz_atCursor")).toBeTruthy();
  expect(analyze).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("writing_recheck")).toBeNull();
});

it("生成中切到阅读再返回，旧请求完成也不会恢复失效建议", async () => {
  const path = "/vault/a.md";
  registerActiveEditorView(
    { state: EditorState.create({ doc: "原文" }) } as EditorView,
    path,
  );
  useAppStore.setState({ fileContents: { [path]: "原文" } });
  const pending = deferred<{ optimizedMarkdown: string }>();
  const analyze = vi.fn(() => pending.promise);
  renderPanel({ analyze });
  fireEvent.click(screen.getByText("writing_tab"));
  fireEvent.change(screen.getByRole("textbox", { name: "writing_input" }), {
    target: { value: "渡口" },
  });
  fireEvent.click(screen.getByText("writing_preview"));
  expect(analyze).toHaveBeenCalledOnce();
  act(() => useAppStore.setState({ viewMode: ViewMode.PREVIEW }));
  act(() => useAppStore.setState({ viewMode: ViewMode.LIVE }));
  await act(async () => pending.resolve({ optimizedMarkdown: "过期建议" }));
  expect(screen.queryByText("xz_atCursor")).toBeNull();
  expect(screen.getByDisplayValue("渡口")).toBeTruthy();
  expect(screen.getByText("writing_preview")).toBeTruthy();
});

it("小知优先缩窄到能与正文并排，放宽后恢复原宽度", () => {
  const key = "markdown-press.ask-vault-width";
  window.localStorage.setItem(key, "500");
  let resize!: () => void;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const { container } = renderPanel();
  const panel = container.querySelector<HTMLElement>(".ask-vault-module")!;
  const measure = (width: number) => {
    Object.defineProperty(container, "clientWidth", {
      value: width,
      configurable: true,
    });
    act(() => resize());
  };
  try {
    measure(680);
    expect(panel.style.width).toBe("320px");
    expect(panel.classList.contains("xz-overlay")).toBe(false);
    measure(760);
    expect(panel.style.width).toBe("400px");
    expect(window.localStorage.getItem(key)).toBe("500");
    measure(600);
    expect(panel.classList.contains("xz-overlay")).toBe(true);
    measure(940);
    expect(panel.classList.contains("xz-overlay")).toBe(false);
    expect(panel.style.width).toBe("500px");
  } finally {
    window.localStorage.removeItem(key);
  }
});
