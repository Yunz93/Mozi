/** @vitest-environment happy-dom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "../store/appStore";
import { useFileSystem } from "./useFileSystem";

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  createFile: vi.fn(),
  registerAllowedPath: vi.fn(),
  fileExists: vi.fn(),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: mocks.save }));
vi.mock("../types/filesystem", () => ({
  isTauriEnvironment: () => true,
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
  afterEach(cleanup);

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
