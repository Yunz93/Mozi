import { afterEach, describe, expect, it, vi } from "vitest";

const { isTauri, save, writeTextFile, invoke } = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  save: vi.fn(async () => "/tmp/export.html"),
  writeTextFile: vi.fn(async () => {}),
  invoke: vi.fn(async () => {}),
}));

vi.mock("../../types/filesystem", () => ({
  isTauriEnvironment: isTauri,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save,
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  writeFile: vi.fn(),
  writeTextFile,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke,
}));

import { saveExportFile } from "./core";

describe("saveExportFile", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    save.mockClear();
    writeTextFile.mockClear();
    invoke.mockClear();
  });

  it("浏览器选择器只接收 MIME 类型并保留文件名中间的 .md", async () => {
    isTauri.mockReturnValueOnce(false);
    const write = vi.fn();
    const close = vi.fn();
    const picker = vi.fn(async () => ({
      createWritable: async () => ({ write, close }),
    }));
    vi.stubGlobal("window", { showSaveFilePicker: picker });
    expect(
      await saveExportFile({
        content: "正文",
        filename: "正文.md.修订.MARKDOWN",
        defaultExtension: "html",
        mimeType: "text/html;charset=utf-8",
        description: "HTML",
      }),
    ).toBe("");
    expect(picker).toHaveBeenCalledWith({
      suggestedName: "正文.md.修订.html",
      types: [{ description: "HTML", accept: { "text/html": [".html"] } }],
    });
    expect(write).toHaveBeenCalledWith("正文");
    expect(close).toHaveBeenCalledOnce();
  });

  it("registers the saved path so Finder reveal is allowed", async () => {
    const path = await saveExportFile({
      content: "<html></html>",
      filename: "note",
      defaultExtension: ".html",
      mimeType: "text/html",
      description: "HTML",
    });

    expect(path).toBe("/tmp/export.html");
    expect(writeTextFile).toHaveBeenCalledWith(
      "/tmp/export.html",
      "<html></html>",
    );
    expect(invoke).toHaveBeenCalledWith("register_allowed_path", {
      path: "/tmp/export.html",
      recursive: false,
    });
  });
});
