// @vitest-environment happy-dom

import React from "react";
import { render, act, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppStore, defaultSettings } from "../store/appStore";
import { useAutoSave } from "./useAutoSave";
import { registerActiveEditorFlush } from "../utils/editorSelectionBridge";
import { closeDocumentSession } from "../services/documents/closeDocumentSession";

const { writeFile, readFile } = vi.hoisted(() => ({
  writeFile: vi.fn(async () => {}),
  readFile: vi.fn(async (): Promise<string> => {
    return "";
  }),
}));

vi.mock("../types/filesystem", () => ({
  isTauriEnvironment: () => false,
  getFileSystem: vi.fn(async () => ({ writeFile, readFile })),
}));

const NOTE_ID = "/vault/note.md";

async function flushMicrotasks(times = 6): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve();
  }
}

function setupStore(autoSaveInterval: number) {
  useAppStore.setState({
    files: [],
    openTabs: [NOTE_ID],
    activeTabId: NOTE_ID,
    currentFilePath: NOTE_ID,
    fileContents: { [NOTE_ID]: "original" },
    lastSavedContent: { [NOTE_ID]: "original" },
    settings: {
      ...defaultSettings,
      autoSaveInterval,
      fillMissingFrontmatterOnSave: false,
    },
  });
}

function Harness({ debounceMs }: { debounceMs?: number }) {
  useAutoSave({ debounceMs, enabled: true });
  return null;
}

function setupDocumentWithUpdateTime() {
  const doc = [
    "---",
    "date modified: 2020-01-01 00:00:00",
    "---",
    "",
    "Body",
  ].join("\n");

  useAppStore.setState({
    files: [],
    openTabs: [NOTE_ID],
    activeTabId: NOTE_ID,
    currentFilePath: NOTE_ID,
    fileContents: { [NOTE_ID]: doc },
    lastSavedContent: { [NOTE_ID]: doc },
    isSaving: false,
    settings: {
      ...defaultSettings,
      autoSaveInterval: 60_000,
      fillMissingFrontmatterOnSave: false,
    },
  });

  return doc;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  writeFile.mockClear();
  writeFile.mockImplementation(async () => {});
  readFile.mockClear();
  readFile.mockImplementation(async (): Promise<string> => {
    return (
      useAppStore.getState().lastSavedContent[
        useAppStore.getState().activeTabId!
      ] ?? ""
    );
  });
});

afterEach(() => {
  cleanup();
  registerActiveEditorFlush(null);
  vi.clearAllTimers();
  vi.useRealTimers();
  useAppStore.setState({
    files: [],
    currentFilePath: null,
    openTabs: [],
    activeTabId: null,
    fileContents: {},
    lastSavedContent: {},
    isSaving: false,
    settings: defaultSettings,
  });
});

describe("useAutoSave", () => {
  it("恢复后继续编辑会更新副本，写盘成功后再清除", async () => {
    setupStore(5000);
    const key = "draft_" + NOTE_ID;
    localStorage.setItem(key, "已恢复");
    useAppStore.getState().updateSettings({ localHistoryEnabled: true });
    render(<Harness />);
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "已恢复"));
    expect(localStorage.getItem(key)).toBe("已恢复");
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "继续编辑"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(localStorage.getItem(key)).toBe("继续编辑");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(writeFile).toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("开启本地保护后持续输入也有恢复点，撤销至原文后清除", async () => {
    setupStore(60000);
    const key = "draft_" + NOTE_ID;
    localStorage.removeItem(key);
    useAppStore.getState().updateSettings({ localHistoryEnabled: true });
    render(<Harness />);
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "第一段"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "新的内容"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(localStorage.getItem(key)).toBe("新的内容");
    expect(writeFile).not.toHaveBeenCalled();
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "original"));
    expect(localStorage.getItem(key)).toBeNull();
  });

  it("默认不暂存正在输入的明文，已有备份不被另一窗口覆盖", async () => {
    setupStore(60000);
    const key = "draft_" + NOTE_ID;
    localStorage.removeItem(key);
    render(<Harness />);
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "编辑"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(localStorage.getItem(key)).toBeNull();
    localStorage.setItem(key, "其他窗口");
    act(() =>
      useAppStore.getState().updateSettings({ localHistoryEnabled: true }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(localStorage.getItem(key)).toBe("其他窗口");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    expect(writeFile).toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe("其他窗口");
    localStorage.removeItem(key);
  });

  it("auto-saves using the configured autoSaveInterval when no debounce override is provided", async () => {
    setupStore(5000);

    render(<Harness />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited");
    });

    // A short delay (the previously hardcoded 500ms) must NOT trigger a save
    // when the user has configured a longer interval.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(writeFile).not.toHaveBeenCalled();

    // Once the configured interval elapses, the save runs.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(writeFile).toHaveBeenCalledWith(NOTE_ID, "edited");
  });

  it("honors an explicit debounceMs override", async () => {
    setupStore(60000);

    render(<Harness debounceMs={300} />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(writeFile).toHaveBeenCalledWith(NOTE_ID, "edited");
  });

  it("manual save with update-time refresh does not loop or stay in saving state", async () => {
    vi.setSystemTime(new Date("2026-05-11T12:34:56.000Z"));

    setupDocumentWithUpdateTime();
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    writeFile.mockClear();

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "manual" });
    });

    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().isSaving).toBe(false);

    const savedContent = (
      writeFile.mock.calls[0] as unknown as [string, string]
    )[1];
    expect(savedContent).toMatch(
      /date modified: "\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}"/,
    );
    expect(useAppStore.getState().fileContents[NOTE_ID]).toBe(savedContent);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().isSaving).toBe(false);
  });

  it("skips frontmatter update-time refresh when refreshFrontmatterOnSave is off", async () => {
    vi.setSystemTime(new Date("2026-05-11T12:34:56.000Z"));

    const doc = setupDocumentWithUpdateTime();
    const edited = `${doc}\n\nEdited`;
    useAppStore.setState((state) => ({
      fileContents: { ...state.fileContents, [NOTE_ID]: edited },
      settings: { ...state.settings, refreshFrontmatterOnSave: false },
    }));

    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    writeFile.mockClear();

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "manual" });
    });

    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile).toHaveBeenCalledWith(NOTE_ID, edited);
    expect(edited).toContain("date modified: 2020-01-01 00:00:00");
    expect(useAppStore.getState().fileContents[NOTE_ID]).toBe(edited);
    expect(useAppStore.getState().isSaving).toBe(false);
  });

  it("fills missing frontmatter fields from the metadata template on manual save", async () => {
    const doc = ["---", "status: published", "---", "", "Body"].join("\n");
    const base = useAppStore.getState();
    useAppStore.setState({
      files: [],
      openTabs: [NOTE_ID],
      activeTabId: NOTE_ID,
      currentFilePath: NOTE_ID,
      fileContents: { [NOTE_ID]: doc },
      lastSavedContent: { [NOTE_ID]: doc },
      isSaving: false,
      settings: {
        ...base.settings,
        autoSaveInterval: 60_000,
        fillMissingFrontmatterOnSave: true,
        refreshFrontmatterOnSave: false,
        metadataFields: [
          { key: "status", defaultValue: "draft", description: "" },
          { key: "slug", defaultValue: "from-template", description: "" },
        ],
      },
    });

    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);
    writeFile.mockClear();

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "manual" });
    });

    const savedContent = (
      writeFile.mock.calls[0] as unknown as [string, string]
    )[1];
    expect(savedContent).toContain("status: published");
    expect(savedContent).toContain("slug: from-template");
    expect(useAppStore.getState().fileContents[NOTE_ID]).toBe(savedContent);
  });

  it("skips filling missing frontmatter fields when fillMissingFrontmatterOnSave is off", async () => {
    const doc = ["---", "status: published", "---", "", "Body"].join("\n");
    const base = useAppStore.getState();
    useAppStore.setState({
      files: [],
      openTabs: [NOTE_ID],
      activeTabId: NOTE_ID,
      currentFilePath: NOTE_ID,
      fileContents: { [NOTE_ID]: `${doc}\n\nEdited` },
      lastSavedContent: { [NOTE_ID]: doc },
      isSaving: false,
      settings: {
        ...base.settings,
        autoSaveInterval: 60_000,
        fillMissingFrontmatterOnSave: false,
        refreshFrontmatterOnSave: false,
        metadataFields: [
          { key: "slug", defaultValue: "from-template", description: "" },
        ],
      },
    });

    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);
    writeFile.mockClear();

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "manual" });
    });

    expect(writeFile).toHaveBeenCalledWith(NOTE_ID, `${doc}\n\nEdited`);
    const savedWithoutSlug = (
      writeFile.mock.calls[0] as unknown as [string, string]
    )[1];
    expect(savedWithoutSlug).not.toContain("slug:");
  });

  it("does not fill missing frontmatter fields during auto-save", async () => {
    const doc = ["---", "status: published", "---", "", "Body"].join("\n");
    const base = useAppStore.getState();
    useAppStore.setState({
      files: [],
      openTabs: [NOTE_ID],
      activeTabId: NOTE_ID,
      currentFilePath: NOTE_ID,
      fileContents: { [NOTE_ID]: doc },
      lastSavedContent: { [NOTE_ID]: doc },
      isSaving: false,
      settings: {
        ...base.settings,
        autoSaveInterval: 300,
        fillMissingFrontmatterOnSave: true,
        refreshFrontmatterOnSave: true,
        metadataFields: [
          { key: "slug", defaultValue: "from-template", description: "" },
        ],
      },
    });

    render(<Harness debounceMs={300} />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, `${doc}\n\nEdited`);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(writeFile).toHaveBeenCalledWith(NOTE_ID, `${doc}\n\nEdited`);
    const savedWithoutSlug = (
      writeFile.mock.calls[0] as unknown as [string, string]
    )[1];
    expect(savedWithoutSlug).not.toContain("slug:");
  });

  it("queues a single auto follow-up save when the user edits during manual save", async () => {
    setupStore(60_000);
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "pending save");
    });

    let resolveWrite: (() => void) | undefined;
    writeFile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveWrite = resolve;
        }),
    );

    await act(async () => {
      const pending = saveHook!.forceSave(undefined, { trigger: "manual" });
      await flushMicrotasks();
      act(() => {
        useAppStore.getState().updateTabContent(NOTE_ID, "edited during save");
      });
      resolveWrite?.();
      await pending;
    });

    expect(writeFile).toHaveBeenCalledTimes(2);
    expect(writeFile).toHaveBeenNthCalledWith(1, NOTE_ID, "pending save");
    expect(writeFile).toHaveBeenNthCalledWith(2, NOTE_ID, "edited during save");
    expect(useAppStore.getState().isSaving).toBe(false);
  });

  it("replaces the open document buffer when opening another file", async () => {
    const NOTE_B = "/vault/other.md";
    const base = useAppStore.getState();

    useAppStore.setState({
      files: [
        {
          id: NOTE_ID,
          name: "note.md",
          path: NOTE_ID,
          type: "file",
        },
        {
          id: NOTE_B,
          name: "other.md",
          path: NOTE_B,
          type: "file",
        },
      ],
      openTabs: [NOTE_ID],
      activeTabId: NOTE_ID,
      currentFilePath: NOTE_ID,
      fileContents: {
        [NOTE_ID]: "edited locally",
      },
      lastSavedContent: {
        [NOTE_ID]: "original",
      },
      settings: { ...base.settings, autoSaveInterval: 60_000 },
    });

    render(<Harness debounceMs={60_000} />);

    await act(async () => {
      expect(useAppStore.getState().hasUnsavedChanges(NOTE_ID)).toBe(true);
      // Open paths flush before replace; addTab itself keeps only the new buffer.
      useAppStore.getState().addTab(NOTE_B, "other");
      useAppStore.getState().markAsSaved(NOTE_B, "other");
      await Promise.resolve();
    });

    expect(useAppStore.getState().activeTabId).toBe(NOTE_B);
    expect(useAppStore.getState().openTabs).toEqual([NOTE_B]);
    expect(useAppStore.getState().fileContents[NOTE_ID]).toBeUndefined();
  });

  it("ignores content updates for a document that is not open", async () => {
    const NOTE_B = "/vault/other.md";
    const base = useAppStore.getState();

    useAppStore.setState({
      files: [
        {
          id: NOTE_ID,
          name: "note.md",
          path: NOTE_ID,
          type: "file",
        },
        {
          id: NOTE_B,
          name: "other.md",
          path: NOTE_B,
          type: "file",
        },
      ],
      openTabs: [NOTE_B],
      activeTabId: NOTE_B,
      currentFilePath: NOTE_B,
      fileContents: {
        [NOTE_B]: "other",
      },
      lastSavedContent: {
        [NOTE_B]: "other",
      },
      settings: { ...base.settings, autoSaveInterval: 1000 },
    });

    render(<Harness debounceMs={1000} />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited while closed");
    });

    writeFile.mockClear();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(writeFile).not.toHaveBeenCalled();
    expect(useAppStore.getState().fileContents[NOTE_ID]).toBeUndefined();
  });

  it("keeps the open document stable when an in-flight save completes after replace", async () => {
    const NOTE_B = "/vault/other.md";
    const base = useAppStore.getState();

    useAppStore.setState({
      files: [
        {
          id: NOTE_ID,
          name: "note.md",
          path: NOTE_ID,
          type: "file",
        },
        {
          id: NOTE_B,
          name: "other.md",
          path: NOTE_B,
          type: "file",
        },
      ],
      openTabs: [NOTE_ID],
      activeTabId: NOTE_ID,
      currentFilePath: NOTE_ID,
      fileContents: {
        [NOTE_ID]: "tab-a",
      },
      lastSavedContent: {
        [NOTE_ID]: "tab-a",
      },
      settings: { ...base.settings, autoSaveInterval: 60_000 },
    });

    let saveHook: ReturnType<typeof useAutoSave>;
    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    let resolveWrite: (() => void) | undefined;
    writeFile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveWrite = resolve;
        }),
    );

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "tab-a-edited");
    });

    const pendingSave = act(async () => {
      const promise = saveHook!.forceSave(undefined, { trigger: "manual" });
      await flushMicrotasks();
      act(() => {
        useAppStore.getState().addTab(NOTE_B, "tab-b");
        useAppStore.getState().markAsSaved(NOTE_B, "tab-b");
        useAppStore.getState().setCurrentFilePath(NOTE_B);
      });
      resolveWrite?.();
      await promise;
    });

    await pendingSave;

    expect(useAppStore.getState().activeTabId).toBe(NOTE_B);
    expect(useAppStore.getState().fileContents[NOTE_B]).toBe("tab-b");
    expect(useAppStore.getState().lastSavedContent[NOTE_B]).toBe("tab-b");
    // Previous buffer is replaced; in-flight save should not resurrect it.
    expect(useAppStore.getState().fileContents[NOTE_ID]).toBeUndefined();
  });

  it("drains a queued manual save after an in-flight save completes", async () => {
    setupStore(60_000);
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "first");
    });

    let resolveFirst: (() => void) | undefined;
    writeFile.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const firstSave = saveHook!.forceSave(undefined, { trigger: "manual" });
    await act(async () => {
      await flushMicrotasks();
    });

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "second");
    });

    const secondSave = saveHook!.forceSave(undefined, { trigger: "manual" });

    await act(async () => {
      resolveFirst?.();
      await firstSave;
      await secondSave;
    });

    expect(writeFile).toHaveBeenCalledTimes(2);
    expect(writeFile).toHaveBeenNthCalledWith(1, NOTE_ID, "first");
    expect(writeFile).toHaveBeenNthCalledWith(2, NOTE_ID, "second");
  });

  it("skips auto-save while tab content is still loading", async () => {
    const base = useAppStore.getState();
    useAppStore.setState({
      files: [],
      openTabs: [NOTE_ID],
      activeTabId: NOTE_ID,
      currentFilePath: NOTE_ID,
      fileContents: {},
      lastSavedContent: {},
      settings: { ...base.settings, autoSaveInterval: 300 },
    });

    render(<Harness debounceMs={300} />);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(writeFile).not.toHaveBeenCalled();
  });

  it("does not treat CRLF disk content as an external change during auto-save", async () => {
    setupStore(60_000);
    readFile.mockResolvedValue("original\r\n");
    useAppStore.setState({
      fileContents: { [NOTE_ID]: "original\n" },
      lastSavedContent: { [NOTE_ID]: "original\n" },
    });
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited\n");
    });

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "auto" });
    });

    expect(writeFile).toHaveBeenCalledWith(NOTE_ID, "edited\n");
  });

  it("blocks a system/close save on real disk changes", async () => {
    setupStore(60_000);
    readFile.mockResolvedValue("changed-on-disk");
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited");
    });

    await act(async () => {
      const saved = await saveHook!.forceSave(undefined, { trigger: "system" });
      expect(saved).toBe(false);
    });

    expect(writeFile).not.toHaveBeenCalled();
    expect(useAppStore.getState().hasUnsavedChanges(NOTE_ID)).toBe(true);
  });

  it("treats a non-savable active path as a successful no-op save", async () => {
    const pdfPath = "/vault/doc.pdf";
    const base = useAppStore.getState();
    useAppStore.setState({
      files: [],
      openTabs: [pdfPath],
      activeTabId: pdfPath,
      currentFilePath: pdfPath,
      fileContents: { [pdfPath]: "" },
      lastSavedContent: { [pdfPath]: "stale" },
      settings: { ...base.settings, autoSaveInterval: 60_000 },
    });
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    await act(async () => {
      const saved = await saveHook!.forceSave(undefined, { trigger: "system" });
      expect(saved).toBe(true);
    });

    expect(writeFile).not.toHaveBeenCalled();
  });

  it("does not overwrite disk changes during auto-save and writes a draft", async () => {
    setupStore(60_000);
    readFile.mockResolvedValue("changed-on-disk");
    const showNotification = vi.fn();
    useAppStore.setState({ showNotification });
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({ debounceMs: 60_000, enabled: true });
      return null;
    }

    render(<SaveHarness />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited");
    });

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "auto" });
    });

    expect(writeFile).not.toHaveBeenCalled();
    expect(showNotification).toHaveBeenCalled();
    expect(window.localStorage.getItem(`draft_${NOTE_ID}`)).toBe("edited");
  });

  it("does not retry or back up drafts for ENCODING_UNSUPPORTED", async () => {
    setupStore(60_000);
    const encodingError = Object.assign(
      new Error("ENCODING_UNSUPPORTED: 该文件不是 UTF-8 编码"),
      { code: "ENCODING_UNSUPPORTED" },
    );
    writeFile.mockRejectedValue(encodingError);
    const showNotification = vi.fn();
    useAppStore.setState({ showNotification });
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({
        debounceMs: 60_000,
        enabled: true,
        maxRetries: 3,
        retryDelayMs: 10,
      });
      return null;
    }

    render(<SaveHarness />);
    window.localStorage.removeItem(`draft_${NOTE_ID}`);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited");
    });

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "auto" });
    });

    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(`draft_${NOTE_ID}`)).toBeNull();
    expect(showNotification).toHaveBeenCalledTimes(1);

    await act(async () => {
      await saveHook!.forceSave(undefined, { trigger: "auto" });
    });

    expect(writeFile).toHaveBeenCalledTimes(2);
    expect(showNotification).toHaveBeenCalledTimes(1);
  });

  it("requires confirmation before manual overwrite", async () => {
    const confirm = vi
      .fn()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);

    setupStore(60_000);
    readFile.mockResolvedValue("changed-on-disk");
    let saveHook: ReturnType<typeof useAutoSave>;

    function SaveHarness() {
      saveHook = useAutoSave({
        compare: confirm,
        debounceMs: 60_000,
        enabled: true,
      });
      return null;
    }

    render(<SaveHarness />);

    act(() => {
      useAppStore.getState().updateTabContent(NOTE_ID, "edited");
    });

    await act(async () => {
      expect(await saveHook!.forceSave(undefined, { trigger: "manual" })).toBe(
        false,
      );
      expect(writeFile).not.toHaveBeenCalled();
      expect(confirm).toHaveBeenCalledOnce();
      await saveHook!.forceSave(undefined, { trigger: "manual" });
    });

    expect(writeFile).toHaveBeenCalled();
    expect((writeFile.mock.calls[0] as unknown as [string, string])[0]).toBe(
      NOTE_ID,
    );
  });
});

describe("forceSave 等待最新保存", () => {
  function deferredWrite() {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  }

  function setupSaveHook(path = NOTE_ID) {
    setupStore(60_000);
    useAppStore.setState({
      activeTabId: path,
      openTabs: [path],
      currentFilePath: path,
      fileContents: { [path]: "original" },
      lastSavedContent: { [path]: "original" },
    });
    let saveHook!: ReturnType<typeof useAutoSave>;
    function SaveHarness() {
      saveHook = useAutoSave({ enabled: false, maxRetries: 0 });
      return null;
    }
    render(<SaveHarness />);
    return () => saveHook;
  }

  it.each(["system", "manual"] as const)(
    "%s 保存直到继续输入的内容写盘后才成功",
    async (trigger) => {
      const getSave = setupSaveHook();
      const first = deferredWrite(),
        second = deferredWrite();
      writeFile
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise);
      act(() => useAppStore.getState().updateTabContent(NOTE_ID, "first edit"));
      let settled = false;
      const saving = getSave()
        .forceSave(undefined, { trigger })
        .then((saved) => {
          settled = true;
          return saved;
        });
      await act(async () => {
        await flushMicrotasks();
      });
      act(() =>
        useAppStore.getState().updateTabContent(NOTE_ID, "latest edit"),
      );
      await act(async () => {
        first.resolve();
        await flushMicrotasks();
      });
      expect(writeFile).toHaveBeenNthCalledWith(2, NOTE_ID, "latest edit");
      expect(settled).toBe(false);
      await act(async () => {
        second.resolve();
        expect(await saving).toBe(true);
      });
      expect(useAppStore.getState().lastSavedContent[NOTE_ID]).toBe(
        "latest edit",
      );
    },
  );

  it("后续保存失败时返回失败并阻止关闭文档", async () => {
    const getSave = setupSaveHook();
    const first = deferredWrite(),
      second = deferredWrite();
    writeFile
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async () => {
        await second.promise;
        throw new Error("disk full");
      });
    vi.spyOn(console, "error").mockImplementation(() => {});
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "first edit"));
    const onBlocked = vi.fn();
    const closing = closeDocumentSession({
      tabId: NOTE_ID,
      forceSave: getSave().forceSave,
      closeTab: useAppStore.getState().closeTab,
      hasUnsavedChanges: useAppStore.getState().hasUnsavedChanges,
      isTabOpen: (id) => useAppStore.getState().openTabs.includes(id),
      onBlocked,
    });
    await act(async () => {
      await flushMicrotasks();
    });
    act(() => useAppStore.getState().updateTabContent(NOTE_ID, "latest edit"));
    await act(async () => {
      first.resolve();
      await flushMicrotasks();
    });
    expect(useAppStore.getState().openTabs).toEqual([NOTE_ID]);
    await act(async () => {
      second.resolve();
      expect(await closing).toBe(false);
    });
    expect(onBlocked).toHaveBeenCalledOnce();
    expect(useAppStore.getState().fileContents[NOTE_ID]).toBe("latest edit");
    expect(useAppStore.getState().hasUnsavedChanges(NOTE_ID)).toBe(true);
  });

  it("等待画板 flush bridge 提交的后续保存，期间不关闭缓冲", async () => {
    const path = "/vault/drawing.excalidraw";
    const getSave = setupSaveHook(path);
    const first = deferredWrite(),
      second = deferredWrite();
    writeFile
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    act(() => useAppStore.getState().updateTabContent(path, "first drawing"));
    let pendingDrawing: string | null = null;
    registerActiveEditorFlush(() => {
      if (pendingDrawing === null) return;
      useAppStore.getState().updateTabContent(path, pendingDrawing);
      pendingDrawing = null;
    });
    let settled = false;
    const closing = closeDocumentSession({
      tabId: path,
      forceSave: getSave().forceSave,
      closeTab: useAppStore.getState().closeTab,
      hasUnsavedChanges: useAppStore.getState().hasUnsavedChanges,
      isTabOpen: (id) => useAppStore.getState().openTabs.includes(id),
      onBlocked: vi.fn(),
    }).then((saved) => {
      settled = true;
      return saved;
    });
    await act(async () => {
      await flushMicrotasks();
    });
    pendingDrawing = "latest drawing";
    await act(async () => {
      first.resolve();
      await flushMicrotasks();
    });
    expect(writeFile).toHaveBeenNthCalledWith(2, path, "latest drawing");
    expect(settled).toBe(false);
    expect(useAppStore.getState().openTabs).toEqual([path]);
    await act(async () => {
      second.resolve();
      expect(await closing).toBe(true);
    });
    expect(useAppStore.getState().openTabs).toEqual([]);
  });
});
