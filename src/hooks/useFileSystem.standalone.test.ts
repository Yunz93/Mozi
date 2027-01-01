/** @vitest-environment happy-dom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/appStore";
import { useFileSystem } from "./useFileSystem";

const mocks = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  saveFile: vi.fn(),
  save: vi.fn(),
  openFile: vi.fn(),
  readFile: vi.fn(),
  createFile: vi.fn(),
  registerAllowedPath: vi.fn(),
  fileExists: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("../types/filesystem", () => ({
  isTauriEnvironment: mocks.isTauri,
  getFileSystem: async () => mocks,
}));

describe("无知识库新建笔记", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useAppStore.setState({
      rootFolderPath: null,
      files: [],
      showNotification: vi.fn(),
    });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("浏览器直接写作用选择的名称建标签页，只写入一次", async () => {
    mocks.isTauri.mockReturnValue(false);
    vi.stubGlobal("showSaveFilePicker", vi.fn());
    mocks.saveFile.mockResolvedValue("browser-123/最终名.markdown");
    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      expect(await result.current.createFile("原名.md", "你好")).toMatchObject({
        name: "最终名.markdown",
        id: "browser-123/最终名.markdown",
      });
    });
    expect(mocks.saveFile).toHaveBeenCalledWith(null, "你好", "原名.md");
    expect(mocks.createFile).not.toHaveBeenCalled();
  });

  it("以用户最终选择的路径创建单文件，保留原名作为默认建议", async () => {
    mocks.save.mockResolvedValue("/notes/最终名.md");
    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      expect(await result.current.createFile("原名.md", "你好")).toMatchObject({
        id: "/notes/最终名.md",
        name: "最终名.md",
      });
    });
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: "原名.md" }),
    );
    expect(mocks.createFile).toHaveBeenCalledWith("/notes/最终名.md", "你好");
    expect(mocks.registerAllowedPath).toHaveBeenCalledWith(
      "/notes/最终名.md",
      false,
    );
    expect(useAppStore.getState().files).toHaveLength(1);
  });

  it.each([null, "/notes/照片.jpg"])(
    "取消或格式不符时不落盘 %s",
    async (chosen) => {
      mocks.save.mockResolvedValue(chosen);
      const { result } = renderHook(() => useFileSystem());
      expect(await result.current.createFile("新笔记.md")).toBeNull();
      expect(mocks.createFile).not.toHaveBeenCalled();
    },
  );

  it("不覆盖同名文件", async () => {
    mocks.save.mockResolvedValue("/notes/原稿.md");
    mocks.fileExists.mockResolvedValue(true);
    const { result } = renderHook(() => useFileSystem());
    await expect(result.current.createFile("原稿.md")).rejects.toMatchObject({
      code: "FILE_EXISTS",
    });
    expect(mocks.createFile).not.toHaveBeenCalled();
  });
});

describe("在知识库内打开文件", () => {
  const path = "/vault/笔记/新文件.md";
  const note = { id: path, name: "新文件.md", path, type: "file" as const };
  const folder = {
    id: "/vault/笔记",
    path: "/vault/笔记",
    name: "笔记",
    type: "folder" as const,
    children: [note],
  };
  const other = {
    id: "/vault/其他.md",
    path: "/vault/其他.md",
    name: "其他.md",
    type: "file" as const,
  };
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.openFile.mockResolvedValue(path);
    mocks.readFile.mockResolvedValue("# 内容");
    useAppStore.setState({
      rootFolderPath: "/vault",
      files: [other, folder],
      activeTabId: null,
      currentFilePath: null,
      openTabs: [],
      showNotification: vi.fn(),
    });
  });
  afterEach(cleanup);

  it("同名文件夹只提示冲突，不添加重复节点或抛出未处理的异常", async () => {
    mocks.fileExists.mockResolvedValue(true);
    const before = useAppStore.getState().files;
    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      expect(await result.current.createFolder("子目录", "/vault")).toBeNull();
    });
    expect(useAppStore.getState().files).toBe(before);
    expect(useAppStore.getState().showNotification).toHaveBeenCalledWith(
      expect.any(String),
      "error",
    );
  });

  it("从选择器打开嵌套文件时保留整棵树和已有节点", async () => {
    const before = useAppStore.getState().files;
    const { result } = renderHook(() => useFileSystem());
    await act(async () => result.current.openFile());
    const state = useAppStore.getState();
    expect(state.files).toBe(before);
    expect(state.currentFilePath).toBe(path);
    expect(state.activeTabId).toBe(path);
    expect(state.fileContents[path]).toBe("# 内容");
  });

  it.each(["选择器", "新窗口"])(
    "%s 打开监听器尚未收录的新文件时放到原目录",
    async (entry) => {
      useAppStore.setState({ files: [other, { ...folder, children: [] }] });
      const { result } = renderHook(() => useFileSystem());
      await act(async () => {
        if (entry === "选择器") await result.current.openFile();
        else await result.current.openFilePath(path);
      });
      expect(useAppStore.getState().files).toMatchObject([other, folder]);
    },
  );

  it("读取完成前切换了知识库时不插入旧库文件", async () => {
    mocks.readFile.mockImplementationOnce(async () => {
      useAppStore.setState({ rootFolderPath: "/next", files: [] });
      return "# 旧库";
    });
    const { result } = renderHook(() => useFileSystem());
    await act(async () => result.current.openFile());
    expect(useAppStore.getState()).toMatchObject({
      rootFolderPath: "/next",
      files: [],
      activeTabId: null,
    });
  });

  it("新窗口用 Windows 扩展路径打开时复用目录树里的路径", async () => {
    const treePath = "C:\\vault\\新文件.md";
    const files = [{ ...note, path: treePath, id: treePath }];
    useAppStore.setState({ rootFolderPath: "C:\\vault", files });
    const { result } = renderHook(() => useFileSystem());
    await act(async () => {
      await result.current.openFilePath("\\\\?\\" + treePath);
    });
    expect(useAppStore.getState().files).toBe(files);
    expect(useAppStore.getState().currentFilePath).toBe(treePath);
  });
});
