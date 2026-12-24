// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FileNode } from "../../../types";
import { defaultSettings, useAppStore } from "../../../store/appStore";
import { createEmptyChunkIndex } from "../../../services/vault/chunkIndexService";
import { chunkMarkdownFile } from "../../../services/vault/chunkService";
import * as providers from "../../../services/vault/embeddingProvider";
import * as runtime from "../../../services/vault/semanticIndexRuntime";
import { VectorStore } from "../../../services/vault/vectorStore";
import { searchResultPath, useSidebarSearch } from "./useSidebarSearch";

const node = (name: string): FileNode => ({
  id: `/vault/${name}.md`,
  path: `/vault/${name}.md`,
  name: `${name}.md`,
  type: "file",
});
beforeEach(() =>
  useAppStore.setState({
    rootFolderPath: "/vault",
    semanticReady: false,
    settings: {
      ...defaultSettings,
      embeddingProvider: "none",
      searchModeDefault: "keyword",
    },
    chunkIndex: null,
  }),
);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each([true, false])(
  "混合搜索保留短笔记和未保存文字，旧索引 %s",
  async (legacy) => {
    const files = [node("long"), node("short"), node("unsaved")];
    const texts = new Map([
      [
        files[0].path,
        "# Long\n\nA sufficiently long paragraph with needle and enough context to create a semantic chunk for retrieval.",
      ],
      [files[1].path, "# Short\n\nneedle"],
      [files[2].path, "# Original"],
    ]);
    const index = createEmptyChunkIndex("/vault");
    for (const file of files)
      index.byPath[file.path] = chunkMarkdownFile({
        path: file.path,
        vaultRoot: "/vault",
        content: texts.get(file.path)!,
      });
    expect(index.byPath[files[1].path]).toHaveLength(1);
    if (legacy) index.byPath[files[1].path] = [];
    useAppStore.setState({
      chunkIndex: index,
      settings: {
        ...useAppStore.getState().settings,
        searchModeDefault: "hybrid",
      },
    });
    const readFile = vi.fn(async (file: FileNode) => texts.get(file.path)!);
    const options = {
      files,
      fileContents: { [files[2].id]: "# Unsaved needle" },
      readFile,
    };
    const hook = renderHook(() =>
      useSidebarSearch(options, { onFileSelect: vi.fn(), onClose: vi.fn() }),
    );
    act(() => hook.result.current.setSearchQuery("needle"));
    await waitFor(() =>
      expect(hook.result.current.searchResults).toHaveLength(3),
    );
    expect(
      hook.result.current.searchResults.map((result) => result.file.id),
    ).toEqual(files.map((file) => file.id));
    expect(readFile).not.toHaveBeenCalledWith(files[2]);
    expect(hook.result.current.searchResults[1].snippets[0].text).toBe(
      "needle",
    );
  },
);

it("bounds outstanding reads and stops admitting work after cancellation", async () => {
  vi.useFakeTimers();
  const files = Array.from({ length: 50 }, (_, i) => node(`n${i}`));
  const pending: (() => void)[] = [];
  const readFile = vi.fn(
    () =>
      new Promise<string>((resolve) => pending.push(() => resolve("needle"))),
  );
  const options = { files, fileContents: {}, readFile };
  const hook = renderHook(() =>
    useSidebarSearch(options, { onFileSelect: vi.fn(), onClose: vi.fn() }),
  );
  act(() => hook.result.current.setSearchQuery("needle"));
  await act(async () => {
    vi.advanceTimersByTime(150);
  });
  expect(readFile).toHaveBeenCalledTimes(8);
  hook.unmount();
  await act(async () => pending.forEach((resolve) => resolve()));
  expect(readFile).toHaveBeenCalledTimes(8);
});

it("reuses small texts but does not retain an oversized document", async () => {
  const files = [node("small"), node("large")];
  const readFile = vi.fn(async (file: FileNode) =>
    file === files[0] ? "needle small" : `needle ${"x".repeat(1_000_001)}`,
  );
  const options = { files, fileContents: {}, readFile };
  const hook = renderHook(() =>
    useSidebarSearch(options, { onFileSelect: vi.fn(), onClose: vi.fn() }),
  );
  act(() => hook.result.current.setSearchQuery("needle"));
  await waitFor(() =>
    expect(hook.result.current.searchResults).toHaveLength(2),
  );
  act(() => hook.result.current.setSearchQuery("need"));
  await waitFor(() =>
    expect(
      readFile.mock.calls.filter(([file]) => file === files[1]),
    ).toHaveLength(2),
  );
  expect(
    readFile.mock.calls.filter(([file]) => file === files[0]),
  ).toHaveLength(1);
});

it("invalidates cached disk text after an index update and isolates read failures", async () => {
  const files = [node("working"), node("unreadable")];
  let content = "needle";
  const readFile = vi.fn(async (file: FileNode) => {
    if (file === files[1]) throw new Error("locked");
    return content;
  });
  const options = { files, fileContents: {}, readFile };
  const hook = renderHook(() =>
    useSidebarSearch(options, { onFileSelect: vi.fn(), onClose: vi.fn() }),
  );
  act(() => hook.result.current.setSearchQuery("needle"));
  await waitFor(() =>
    expect(hook.result.current.searchResults).toHaveLength(1),
  );
  content = "external edit";
  act(() =>
    useAppStore.setState({ chunkIndex: createEmptyChunkIndex("/vault") }),
  );
  await waitFor(() => expect(hook.result.current.isSearching).toBe(false));
  expect(hook.result.current.searchResults).toHaveLength(0);
  expect(hook.result.current.unreadableCount).toBe(1);
  expect(
    readFile.mock.calls.filter(([file]) => file === files[0]),
  ).toHaveLength(2);
});

it("未就绪时显示关键词，向量可用后再显示混合", () => {
  useAppStore.setState({
    semanticReady: false,
    settings: {
      ...defaultSettings,
      embeddingProvider: "builtin",
      searchModeDefault: "hybrid",
    },
  });
  const opts = { files: [], fileContents: {}, readFile: vi.fn() };
  const deps = { onFileSelect: vi.fn(), onClose: vi.fn() };
  const hook = renderHook(() => useSidebarSearch(opts, deps));
  expect(hook.result.current.searchMode).toBe("keyword");
  act(() => useAppStore.setState({ semanticReady: true }));
  expect(hook.result.current.searchMode).toBe("hybrid");
  act(() => useAppStore.setState({ semanticReady: false }));
});

it("同名文件保留可区分的目录，兼容 Windows 和相邻目录", () => {
  expect(searchResultPath("/vault/本周/待办.md", "/vault/")).toBe(
    "本周/待办.md",
  );
  expect(searchResultPath("C:\\vault\\下周\\待办.md", "C:\\vault")).toBe(
    "下周/待办.md",
  );
  expect(searchResultPath("/vault-2/待办.md", "/vault")).toBe(
    "/vault-2/待办.md",
  );
});

function delayedSearch() {
  vi.useFakeTimers();
  const files = [
    node("待办"),
    node("正文"),
    node("向量"),
    { ...node("已删除待办"), isTrash: true },
  ];
  const index = createEmptyChunkIndex("/vault");
  const chunk = chunkMarkdownFile({
    path: files[2].path,
    vaultRoot: "/vault",
    content: "# 计划\n\n安排下周的创作计划和具体行动。",
  })[0]!;
  index.byPath[chunk.path] = [chunk];
  const vectors = new VectorStore();
  vectors.upsert([
    {
      id: chunk.id,
      contentHash: chunk.contentHash,
      values: Float32Array.of(1, 0),
    },
  ]);
  vi.spyOn(runtime, "getActiveVectorStore").mockReturnValue(vectors);
  const embed = vi
    .fn<providers.EmbeddingProvider["embed"]>()
    .mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 6000));
      return [Float32Array.of(1, 0)];
    });
  vi.spyOn(providers, "createEmbeddingProvider").mockReturnValue({
    id: "builtin",
    dims: 2,
    embed,
  });
  useAppStore.setState({
    chunkIndex: index,
    semanticReady: true,
    settings: {
      ...defaultSettings,
      embeddingProvider: "builtin",
      searchModeDefault: "hybrid",
    },
  });
  const readFile = vi.fn(async () => "");
  const opts = {
    files,
    fileContents: { [files[1].id]: "序\n我的待办" },
    readFile,
  };
  const hook = renderHook(() =>
    useSidebarSearch(opts, { onFileSelect: vi.fn(), onClose: vi.fn() }),
  );
  act(() => hook.result.current.setSearchQuery("待办"));
  return { result: hook.result, embed, readFile, files };
}
it("混合检索等待六秒时先给出文件名和正文，完成后合并语义结果且不读取回收站", async () => {
  const { result, readFile, files } = delayedSearch();
  await act(() => vi.advanceTimersByTimeAsync(5200));
  expect(result.current.semanticPending).toBe(true);
  expect(result.current.semanticUnavailable).toBe(false);
  expect(result.current.searchResults.map((r) => r.file)).toEqual(
    files.slice(0, 2),
  );
  expect(readFile).not.toHaveBeenCalledWith(files[3]);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(result.current.isSearching).toBe(false);
  expect(result.current.searchResults).toHaveLength(3);
  expect(
    result.current.searchResults.find((r) => r.file === files[1])?.snippets[0]
      .start,
  ).toBe(2);
});
it("切换关键词搜索后中止旧请求，延迟结果不覆盖新查询", async () => {
  const { result, embed } = delayedSearch();
  await act(() => vi.advanceTimersByTimeAsync(300));
  act(() => {
    result.current.setSearchMode("keyword");
    result.current.setSearchQuery("正文");
  });
  expect(embed.mock.calls[0][1]?.aborted).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(6500));
  expect(result.current.searchResults.map((r) => r.file.name)).toEqual([
    "正文.md",
  ]);
  expect(result.current.semanticUnavailable).toBe(false);
});
it.each(["semantic", "hybrid"] as const)(
  "只有 %s 检索不可用时才提示降级，并保留正文命中",
  async (mode) => {
    const { result, embed } = delayedSearch();
    embed.mockRejectedValueOnce(new Error("unavailable"));
    act(() => result.current.setSearchMode(mode));
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(result.current.semanticUnavailable).toBe(true);
    expect(result.current.isSearching).toBe(false);
    expect(result.current.searchResults).toHaveLength(2);
  },
);

it("语义检索正常返回空结果时不误报失败或偷偷切到正文搜索", async () => {
  const { result, readFile } = delayedSearch();
  act(() => {
    result.current.setSearchMode("semantic");
    result.current.setSearchQuery("正文以外");
    useAppStore.setState({ chunkIndex: createEmptyChunkIndex("/vault") });
  });
  await act(() => vi.advanceTimersByTimeAsync(6500));
  expect(result.current.searchResults).toEqual([]);
  expect(result.current.semanticUnavailable).toBe(false);
  expect(result.current.isSearching).toBe(false);
  expect(readFile).not.toHaveBeenCalled();
});
