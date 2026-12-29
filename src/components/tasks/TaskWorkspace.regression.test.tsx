// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import React, { useRef } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaskCalendarSnapshot } from "../../types/taskCalendar";
import { useTaskCalendarStore } from "../../store/taskCalendarStore";
import { TaskWorkspace } from "./TaskWorkspace";

const native = vi.hoisted(() => ({
  language: "zh-CN",
  writes: 0,
  getSnapshot: vi.fn(),
  savePreferences: vi.fn(),
  saveLanguage: vi.fn(),
}));
vi.mock("../../hooks/useI18n", () => ({
  useI18n: () => ({
    language: useRef(native.language).current,
    t: (key: string) => key,
  }),
}));
vi.mock("../../types/filesystem", async (original) => ({
  ...(await original<typeof import("../../types/filesystem")>()),
  isTauriEnvironment: () => true,
}));
vi.mock("../../services/taskCalendarService", () => ({
  getTaskCalendarSnapshot: native.getSnapshot,
  saveTaskCalendarPreferences: native.savePreferences,
  saveTaskCalendarLanguage: native.saveLanguage,
  registerTaskCalendarVault: vi.fn(),
  unregisterTaskCalendarVault: vi.fn(),
  refreshTaskCalendar: vi.fn(),
  sendTaskCalendarTestNotification: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  native.language = "zh-CN";
  native.writes = 0;
  useTaskCalendarStore.setState({
    loading: false,
    error: null,
    snapshot: {
      version: 1,
      tasks: [],
      vaults: [],
      excludedVaults: [],
      scanning: false,
      lastSyncedAt: null,
      error: null,
      calendarError: null,
      calendarSyncedAt: null,
      preferences: {
        language: "zh-CN",
        notifications: false,
        background: false,
        macCalendar: false,
        calendarId: "",
      },
    },
  });
  native.getSnapshot.mockImplementation(
    async () => useTaskCalendarStore.getState().snapshot,
  );
  const update = async (language: string) => {
    // 限制旧实现的往返次数，避免失败用例产生无限渲染。
    if (++native.writes > 8) throw new Error("language feedback loop");
    const snapshot = useTaskCalendarStore.getState().snapshot!;
    if (snapshot.preferences.language !== language) {
      useTaskCalendarStore.setState({
        snapshot: {
          ...snapshot,
          version: snapshot.version + 1,
          preferences: { ...snapshot.preferences, language },
        },
      });
    }
  };
  native.savePreferences.mockImplementation(async (preferences) =>
    update(preferences.language),
  );
  native.saveLanguage.mockImplementation(update);
});
afterEach(cleanup);

it("待办弹窗随短内容收起，长内容受窗口高度限制并可滚动", () => {
  const taskStyles = readFileSync("src/styles/tasks.css", "utf8");
  const popover = taskStyles.match(/\.task-popover\s*\{([^}]+)\}/)?.[1];
  expect(popover).not.toMatch(/\sheight\s*:/);
  expect(popover).toContain("max-height: min(720px, calc(100vh - 96px))");
  expect(taskStyles).toMatch(
    /\.task-popover \.task-workspace-content\s*\{[^}]*flex: 0 1 auto/,
  );
  expect(taskStyles).toMatch(
    /\.task-workspace-content\s*\{[^}]*overflow-y: auto/,
  );
});

it("日历的当日面板保留空状态，不再显示待办来源说明", async () => {
  const panel = render(
    <TaskWorkspace
      rootPath={null}
      trashFolder=".trash"
      hasUnsavedChanges={false}
      onOpenTask={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await panel.findByText("tasks_dayEmpty");
  expect(panel.queryByText("tasks_sourceHint")).toBeNull();
});

it("中文输入法的 229 Escape 只取消组词，不关闭浮层或抢回编辑焦点", async () => {
  const onClose = vi.fn();
  await act(async () => {
    render(
      <TaskWorkspace
        rootPath={null}
        trashFolder=".trash"
        hasUnsavedChanges={false}
        onOpenTask={vi.fn()}
        onClose={onClose}
      />,
    );
  });
  const composingEscape = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    isComposing: false,
  });
  Object.defineProperty(composingEscape, "keyCode", { value: 229 });
  act(() => {
    document.dispatchEvent(composingEscape);
  });
  expect(onClose).not.toHaveBeenCalled();
  act(() => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  expect(onClose).toHaveBeenCalledOnce();
});

it("不同语言窗口接收同一份日程快照时不会反复写回语言或覆盖提醒开关", async () => {
  const props = {
    rootPath: null,
    trashFolder: ".trash",
    hasUnsavedChanges: false,
    onOpenTask: vi.fn(),
    onClose: vi.fn(),
  };
  await act(async () => {
    render(<TaskWorkspace {...props} />);
  });
  await act(async () => {
    native.language = "en";
    render(<TaskWorkspace {...props} />);
  });
  for (let index = 0; index < 8; index++)
    await act(async () => {
      await Promise.resolve();
    });
  expect(native.writes).toBeLessThanOrEqual(2);
  expect(native.savePreferences).not.toHaveBeenCalled();
  const writes = native.writes;
  await act(async () => {
    const snapshot = useTaskCalendarStore.getState()
      .snapshot as TaskCalendarSnapshot;
    useTaskCalendarStore.setState({
      snapshot: {
        ...snapshot,
        version: snapshot.version + 1,
        preferences: { ...snapshot.preferences, notifications: true },
      },
    });
  });
  expect(native.writes).toBe(writes);
  expect(
    useTaskCalendarStore.getState().snapshot?.preferences.notifications,
  ).toBe(true);
});

it("同步结果与知识库、日历错误一致，重新同步后清除过期提示", async () => {
  const base = useTaskCalendarStore.getState().snapshot!;
  const vault = {
    path: "/test",
    name: "墨知示例",
    trashFolder: ".trash",
    unavailable: true,
  };
  const working = { ...vault, path: "/ok", name: "笔记", unavailable: false };
  const partial = {
    ...base,
    vaults: [vault, working],
    error: "墨知示例: Knowledge base is unavailable",
    preferences: { ...base.preferences, macCalendar: true },
    calendarError:
      "Calendar access is unavailable. Allow full access in System Settings > Privacy & Security > Calendars.",
  };
  useTaskCalendarStore.setState({ snapshot: partial });
  const panel = render(
    <TaskWorkspace
      rootPath={null}
      trashFolder=".trash"
      hasUnsavedChanges={false}
      onOpenTask={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  await panel.findByText("tasks_partialFailure");
  const status = () => panel.container.querySelector(".task-sync")!.textContent;
  expect(panel.container.textContent).toContain(
    "墨知示例: tasks_vaultUnavailable",
  );
  expect(panel.container.textContent).toContain("tasks_calendarPermissionHint");
  expect(panel.container.textContent).not.toContain("unavailable");
  expect(panel.queryByText("tasks_synced")).toBeNull();
  const update = (snapshot: TaskCalendarSnapshot) =>
    act(() => useTaskCalendarStore.setState({ snapshot }));
  update({ ...partial, vaults: [vault] });
  expect(status()).toBe("tasks_failed");
  update({ ...partial, vaults: [working], error: null });
  expect(status()).toBe("tasks_partialFailure");
  update({ ...partial, scanning: true });
  expect(status()).toBe("tasks_syncing");
  update({ ...base, vaults: [working], calendarError: partial.calendarError });
  expect(status()).toBe("tasks_synced");
  expect(panel.queryAllByRole("alert")).toHaveLength(0);
  act(() => useTaskCalendarStore.setState({ error: "offline" }));
  expect(status()).toBe("tasks_failed");
  expect(panel.container.textContent).toContain("offline");
});
