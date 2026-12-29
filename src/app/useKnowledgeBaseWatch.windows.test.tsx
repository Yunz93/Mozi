// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useAppStore } from "../store/appStore";
import { useKnowledgeBaseWatch } from "./useKnowledgeBaseWatch";
import { findFileInTree } from "../utils/fileTree";

const { listen } = vi.hoisted(() => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: "main" }),
}));
vi.mock("../types/filesystem", () => ({ isTauriEnvironment: () => true }));

const root = "/vault";
const from = "/vault/原稿.md";
const to = "/vault/修改.md";
const target = "/vault/笔记";
const sender = "file-2";
let receive: (event: {
  payload: { sender: string; from: string; to: string; root: string };
}) => void;

beforeEach(() => {
  listen.mockImplementation(async (_event, handler) => {
    receive = handler;
    return vi.fn();
  });
  useAppStore.setState({
    rootFolderPath: root,
    files: [
      { path: from, id: from, name: "原稿.md", type: "file" },
      { path: target, id: target, name: "笔记", type: "folder", children: [] },
    ],
    openTabs: [from],
    activeTabId: from,
    currentFilePath: from,
    fileContents: { [from]: "编辑中" },
    lastSavedContent: { [from]: "已保存" },
  });
  renderHook(() =>
    useKnowledgeBaseWatch({
      rootFolderPath: root,
      watchDirectory: async () => null,
      showNotification: vi.fn(),
      t: (key) => key,
    }),
  );
});
afterEach(cleanup);

it("跟随另一窗口的重命名和跨目录移动，保留未保存的编辑", () => {
  act(() => receive({ payload: { sender, root, from, to } }));
  expect(useAppStore.getState().activeTabId).toBe(to);
  const moved = target + "/修改.md";
  act(() => receive({ payload: { sender, root, from: to, to: moved } }));
  const state = useAppStore.getState();
  expect(state.files).toHaveLength(1);
  expect(state.files[0].children).toMatchObject([
    { id: moved, path: moved, name: "修改.md" },
  ]);
  expect(state.openTabs).toEqual([moved]);
  expect(state.currentFilePath).toBe(moved);
  expect(state.fileContents).toEqual({ [moved]: "编辑中" });
  expect(state.lastSavedContent).toEqual({ [moved]: "已保存" });
  expect(state.hasUnsavedChanges(moved)).toBe(true);
  act(() =>
    receive({ payload: { sender, root, from: target, to: "/vault/新目录" } }),
  );
  const renamed = "/vault/新目录/修改.md";
  expect(useAppStore.getState().activeTabId).toBe(renamed);
  expect(findFileInTree(useAppStore.getState().files, renamed)?.path).toBe(
    renamed,
  );
});

it("忽略本窗口、其他知识库和越界路径的通知", () => {
  const before = useAppStore.getState();
  for (const override of [
    { sender: "main" },
    { root: "/vault2" },
    { to: "/vault2/其他.md" },
    { to: "/vault/../其他.md" },
  ]) {
    act(() => receive({ payload: { sender, root, from, to, ...override } }));
  }
  expect(useAppStore.getState()).toBe(before);
});
