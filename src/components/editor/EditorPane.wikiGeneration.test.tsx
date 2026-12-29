/** @vitest-environment happy-dom */

import React from "react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings, useAppStore } from "../../store/appStore";
import { ViewMode } from "../../types";
import type { UseCodeMirrorOptions } from "./hooks/useCodeMirror";
import { EditorPane } from "./EditorPane";
import { livePreviewImages } from "./livePreview/images";
import { livePreviewWiki } from "./livePreview/wiki";

const mocks = vi.hoisted(() => ({
  useCodeMirror: vi.fn(),
  showNotification: vi.fn(),
  uploadImageToHosting: vi.fn(),
  resolveAttachmentTarget: vi.fn(),
  readBinaryFile: vi.fn(async () => new Uint8Array([1, 2, 3])),
  scroll: {
    handleScroll: vi.fn(),
    cancelScrollSync: vi.fn(),
    syncScrollTo: vi.fn(),
    registerView: vi.fn(),
  },
  wikiLinks: { completionSource: vi.fn(), buildPreview: vi.fn() },
  wikiNavigation: { navigateToWikilink: vi.fn() },
  fileSystem: {
    writeBinaryFile: vi.fn(),
    refreshFileTree: vi.fn(),
    readFile: vi.fn(),
  },
  fileOperations: { handleFileSelect: vi.fn() },
}));

vi.mock("./hooks", () => ({
  useCodeMirror: mocks.useCodeMirror,
  useWikiLinks: () => mocks.wikiLinks,
  useImagePaste: () => ({ handlePastedImage: vi.fn() }),
  useScrollSync: () => mocks.scroll,
  useWikiLinkNavigation: () => mocks.wikiNavigation,
}));
vi.mock("../../hooks/useFileSystem", () => ({
  useFileSystem: () => mocks.fileSystem,
}));
vi.mock("../../hooks/useFileOperations", () => ({
  useFileOperations: () => mocks.fileOperations,
}));
vi.mock("../../services/imageHostingService", () => ({
  isImageHostingEnabled: () => true,
  uploadImageToHosting: mocks.uploadImageToHosting,
}));
vi.mock("../../utils/attachmentResolver", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../utils/attachmentResolver")>()),
  resolveAttachmentTarget: mocks.resolveAttachmentTarget,
}));
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: mocks.readBinaryFile }));
vi.mock("../../utils/imageHostingFilename", () => ({
  buildHostedImageFilename: async () => "image.png",
}));
vi.mock("./livePreview/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./livePreview/shared")>()),
  posAtClientPoint: () => 2,
}));

const sourceText = "alpha and original A";
const a = {
  id: "/vault/a.md",
  path: "/vault/a.md",
  name: "a.md",
  type: "file" as const,
};
const b = {
  id: "/vault/b.md",
  path: "/vault/b.md",
  name: "b.md",
  type: "file" as const,
};
let view: EditorView;

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.setState({
    settings: { ...defaultSettings, language: "zh-CN" },
    files: [a, b],
    rootFolderPath: "/vault",
    activeTabId: a.id,
    currentFilePath: a.path,
    openTabs: [a.id, b.id],
    fileContents: { [a.id]: sourceText, [b.id]: "B must remain unchanged" },
    viewMode: ViewMode.EDITOR,
    liveSourceMarkdown: false,
    showNotification: mocks.showNotification,
  });
  view = new EditorView({
    state: EditorState.create({
      doc: sourceText,
      selection: { anchor: 0, head: 5 },
    }),
  });
  const api = {
    view,
    editorRef: (element: HTMLDivElement | null) =>
      element?.appendChild(view.dom),
    flushPendingContentChange: vi.fn(),
  };
  mocks.useCodeMirror.mockReturnValue(api);
});

afterEach(() => {
  cleanup();
  view.destroy();
  vi.unstubAllGlobals();
});

it("切换到源码模式后不再用系统打开附件", async () => {
  const invoke = vi.fn(async () => {});
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  useAppStore.setState({ viewMode: ViewMode.LIVE, liveSourceMarkdown: false });
  render(<EditorPane />);
  act(() => useAppStore.getState().toggleLiveSourceMarkdown());
  const options = mocks.useCodeMirror.mock.calls.at(
    -1,
  )![0] as UseCodeMirrorOptions;
  expect(options.livePreviewEnabled).toBe(false);
  await options.livePreviewContext!.onOpenLink!("./资料.pdf");
  await options.livePreviewContext!.onOpenWiki!("附件.docx");
  expect(mocks.resolveAttachmentTarget).not.toHaveBeenCalled();
  expect(invoke).not.toHaveBeenCalledWith(
    "open_local_attachment",
    expect.anything(),
    undefined,
  );
});

it("实时编辑时打开本地附件，解析失败时保留原笔记", async () => {
  useAppStore.setState({ viewMode: ViewMode.LIVE, liveSourceMarkdown: false });
  const invoke = vi.fn(async () => {});
  vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
  mocks.resolveAttachmentTarget
    .mockResolvedValueOnce({ path: "/vault/附件 1.pdf", name: "附件 1.pdf" })
    .mockResolvedValueOnce(null);
  render(<EditorPane />);
  const options = mocks.useCodeMirror.mock.calls.at(
    -1,
  )![0] as UseCodeMirrorOptions;
  expect(options.livePreviewEnabled).toBe(true);
  await act(async () => {
    await options.livePreviewContext!.onOpenLink!(
      "./附件%201.pdf?download=1#page=2",
    );
    await options.livePreviewContext!.onOpenWiki!("丢失.pdf");
  });
  expect(mocks.resolveAttachmentTarget).toHaveBeenCalledWith(
    expect.anything(),
    "./附件%201.pdf",
  );
  expect(invoke).toHaveBeenCalledWith(
    "open_local_attachment",
    { path: "/vault/附件 1.pdf" },
    undefined,
  );
  expect(mocks.showNotification).toHaveBeenCalledWith("无法打开附件", "error");
  expect(mocks.wikiNavigation.navigateToWikilink).not.toHaveBeenCalled();
  expect(useAppStore.getState().activeTabId).toBe(a.id);
});

function beginGeneration(beforeClick?: () => void) {
  let finish!: (replacement: string | null) => void;
  const generate = vi.fn(
    () => new Promise<string | null>((resolve) => (finish = resolve)),
  );
  const mounted = render(<EditorPane onGenerateWikiFromSelection={generate} />);
  const options = mocks.useCodeMirror.mock.calls.at(
    -1,
  )![0] as UseCodeMirrorOptions;
  act(() => {
    options.onContextMenu!(new MouseEvent("contextmenu"), view);
  });
  if (beforeClick) act(beforeClick);
  fireEvent.click(
    screen.getByRole("button", { name: "用 AI 生成词条解读 Wiki" }),
  );
  if (!beforeClick) {
    expect(generate).toHaveBeenCalledWith({ text: "alpha", from: 0, to: 5 });
  }
  return {
    ...mounted,
    generate,
    finish: async () => {
      await act(async () => {
        finish("[[wiki/Alpha|alpha]]");
        await Promise.resolve();
      });
    },
  };
}

describe("EditorPane asynchronous Wiki replacement", () => {
  it("replaces the selected text when the source document is unchanged", async () => {
    const generation = beginGeneration();
    await generation.finish();
    expect(view.state.doc.toString()).toBe(
      "[[wiki/Alpha|alpha]] and original A",
    );
    expect(mocks.showNotification).not.toHaveBeenCalled();
  });

  it("keeps a newer caret when Wiki generation finishes", async () => {
    const generation = beginGeneration();
    act(() => view.dispatch({ selection: { anchor: sourceText.length } }));
    await generation.finish();
    expect(view.state.doc.toString()).toBe(
      "[[wiki/Alpha|alpha]] and original A",
    );
    expect(view.state.selection.main.head).toBe(view.state.doc.length);
    expect(view.state.selection.main.empty).toBe(true);
  });

  it("preserves another tab when the same EditorView is reused", async () => {
    const generation = beginGeneration();
    act(() => {
      useAppStore.setState({ activeTabId: b.id, currentFilePath: b.path });
      view.setState(EditorState.create({ doc: "B must remain unchanged" }));
    });
    await generation.finish();
    expect(view.state.doc.toString()).toBe("B must remain unchanged");
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.any(String),
      "warning",
    );
  });

  it("does not replace stale offsets after editing the source document", async () => {
    const generation = beginGeneration();
    act(() => view.dispatch({ changes: { from: 0, insert: "new input " } }));
    await generation.finish();
    expect(view.state.doc.toString()).toBe("new input " + sourceText);
    expect(mocks.showNotification).toHaveBeenCalledWith(
      expect.any(String),
      "warning",
    );
  });

  it("does not dispatch to a destroyed editor after the pane closes", async () => {
    const generation = beginGeneration();
    generation.unmount();
    view.destroy();
    const dispatch = vi.spyOn(view, "dispatch");
    await generation.finish();
    expect(dispatch).not.toHaveBeenCalled();
    expect(view.state.doc.toString()).toBe(sourceText);
  });

  it("does not reactivate a request after switching away and back", async () => {
    const generation = beginGeneration();
    act(() => {
      useAppStore.setState({ activeTabId: b.id, currentFilePath: b.path });
      useAppStore.setState({ activeTabId: a.id, currentFilePath: a.path });
    });
    await generation.finish();
    expect(view.state.doc.toString()).toBe(sourceText);
  });

  it("preserves the note after switching knowledge bases", async () => {
    const generation = beginGeneration();
    act(() => useAppStore.setState({ rootFolderPath: "/other-vault" }));
    await generation.finish();
    expect(view.state.doc.toString()).toBe(sourceText);
  });

  it("does not use stale offsets if the document changes while the selection menu is open", async () => {
    const generation = beginGeneration(() => {
      view.dispatch({ changes: { from: 0, insert: "new input " } });
    });
    if (generation.generate.mock.calls.length > 0) await generation.finish();
    expect(view.state.doc.toString()).toBe("new input " + sourceText);
  });
});

describe("EditorPane Live 图片菜单", () => {
  it.each([
    ["![图片](https://example.com/a.png)", livePreviewImages],
    ["![[resources/a.png|100]]", livePreviewWiki],
    ["![[resources/a.ico]]", livePreviewWiki],
  ] as const)(
    "只在右键菜单提供复制原图，选区保持不变 %s",
    (source, extension) => {
      const doc = "正文\n\n" + source;
      view.setState(EditorState.create({ doc, extensions: [extension] }));
      useAppStore.setState({
        fileContents: { [a.id]: doc },
        viewMode: ViewMode.LIVE,
        liveSourceMarkdown: false,
      });
      render(<EditorPane />);
      const image = view.contentDOM.querySelector(".cm-live-preview-image")!;
      const selection = view.state.selection;
      fireEvent.doubleClick(image);
      expect(screen.queryByText("复制原图")).toBeNull();
      expect(fireEvent.contextMenu(image, { button: 2 })).toBe(false);
      const menu = screen.getByText("复制原图").parentElement;
      expect(menu?.textContent).toContain("图片属性");
      expect(menu?.textContent).toContain("上传到图床");
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByText("复制原图")).toBeNull();
      expect(view.state.selection.eq(selection)).toBe(true);
    },
  );

  it("复制相邻图片中的第二张，内嵌 PNG 不经过 fetch", async () => {
    const src = "data:image/png;base64,iVBORw0KGgo=";
    const doc = "正文\n\n![a](a.png)![b](" + src + ")";
    view.setState(EditorState.create({ doc, extensions: [livePreviewImages] }));
    useAppStore.setState({
      fileContents: { [a.id]: doc },
      viewMode: ViewMode.LIVE,
      liveSourceMarkdown: false,
    });
    render(<EditorPane />);
    const images = view.contentDOM.querySelectorAll(".cm-live-preview-image");
    fireEvent.contextMenu(images[1]!, { button: 2 });
    expect(screen.getByText(src)).toBeTruthy();
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue();
    const fetchSpy = vi.spyOn(window, "fetch");
    try {
      await act(async () => {
        fireEvent.click(screen.getByText("复制原图"));
      });
      expect(screen.queryByText("复制原图")).toBeNull();
      expect(write).toHaveBeenCalledOnce();
      expect(fetchSpy).not.toHaveBeenCalled();
      const item = write.mock.calls[0]![0][0]!;
      const png = await item.getType("image/png");
      expect(Array.from(new Uint8Array(await png.arrayBuffer()))).toEqual([
        137, 80, 78, 71, 13, 10, 26, 10,
      ]);
    } finally {
      write.mockRestore();
      fetchSpy.mockRestore();
    }
  });
});

describe("EditorPane asynchronous image upload replacement", () => {
  it("keeps a newer selection when a local image finishes uploading", async () => {
    const doc = "![image](resources/image.png)\n\n继续编辑正文";
    view.setState(EditorState.create({ doc }));
    useAppStore.setState({
      fileContents: { [a.id]: doc },
      settings: {
        ...defaultSettings,
        imageHosting: { ...defaultSettings.imageHosting, provider: "github" },
      },
    });
    let finish!: (value: { url: string }) => void;
    mocks.uploadImageToHosting.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    mocks.resolveAttachmentTarget.mockResolvedValue({
      path: "/vault/resources/image.png",
      name: "image.png",
    });
    render(<EditorPane />);
    const options = mocks.useCodeMirror.mock.calls.at(
      -1,
    )![0] as UseCodeMirrorOptions;
    act(() => {
      options.onContextMenu!(new MouseEvent("contextmenu"), view);
    });
    fireEvent.click(screen.getByRole("button", { name: "上传到图床" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(mocks.uploadImageToHosting).toHaveBeenCalledOnce();
    view.dispatch({
      selection: { anchor: doc.indexOf("继续"), head: doc.length },
    });
    await act(async () => {
      finish({ url: "https://example.com/hosted.png" });
      await Promise.resolve();
    });
    expect(view.state.doc.toString()).toContain(
      "https://example.com/hosted.png",
    );
    expect(
      view.state.sliceDoc(
        view.state.selection.main.from,
        view.state.selection.main.to,
      ),
    ).toBe("继续编辑正文");
  });
});
