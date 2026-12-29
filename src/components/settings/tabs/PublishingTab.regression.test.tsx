// @vitest-environment happy-dom
import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PublishingTab } from "./PublishingTab";
import { defaultSettings, useAppStore } from "../../../store/appStore";
import { loadSecureSettings } from "../../../services/secureSettingsService";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));
vi.mock("../../../types/filesystem", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../types/filesystem")>()),
  isTauriEnvironment: () => true,
}));

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

it("发布页的两个检查按钮在默认状态下都有主题边框", () => {
  const settings = { ...defaultSettings, language: "zh-CN" as const };
  useAppStore.setState({ settings });
  render(<PublishingTab settings={settings} onUpdateSettings={vi.fn()} />);

  for (const name of ["检查连接", "检查配置"]) {
    if (name === "检查配置")
      fireEvent.click(screen.getByRole("tab", { name: "微信公众号" }));
    const button = screen.getByRole("button", { name });
    expect(button.classList.contains("border")).toBe(true);
    expect(button.classList.contains("border-[var(--workspace-border)]")).toBe(
      true,
    );
  }
});

describe("公众号配置检查的安全存储一致性", () => {
  it("只提供一组公众号配置，不请求旧版附加账号", () => {
    const settings = { ...defaultSettings, language: "zh-CN" as const };
    useAppStore.setState({ settings });
    render(
      <PublishingTab
        initialTarget="wechat"
        settings={settings}
        onUpdateSettings={vi.fn()}
      />,
    );
    const panel = screen.getByRole("tabpanel");
    expect(panel.querySelectorAll('input[type="text"]')).toHaveLength(1);
    expect(panel.querySelectorAll('input[type="password"]')).toHaveLength(1);
    expect(screen.getByRole("button", { name: "检查配置" })).toBeTruthy();
    expect(screen.queryByText(/其他公众号|添加公众号/)).toBeNull();
    expect(
      invoke.mock.calls.some(([command]) => command === "list_wechat_accounts"),
    ).toBe(false);
  });

  it.each(["changed-in-another-window", null])(
    "其他窗口修改为 %s 后，不把旧缓存视为已安全保存",
    async (storedSecret) => {
      const settings = {
        ...defaultSettings,
        language: "zh-CN" as const,
        wechatAppId: "wx-test-account",
        wechatAppSecret: "original-secret",
      };
      useAppStore.setState({ settings });
      invoke.mockResolvedValue({ wechatAppSecret: "original-secret" });
      await loadSecureSettings();
      // 模拟另一个窗口写入共享后端，当前窗口的界面及加载缓存仍是旧值。
      invoke.mockResolvedValue({ wechatAppSecret: storedSecret });
      render(<PublishingTab settings={settings} onUpdateSettings={vi.fn()} />);
      fireEvent.click(screen.getByRole("tab", { name: "微信公众号" }));
      fireEvent.click(screen.getByRole("button", { name: "检查配置" }));
      await waitFor(() => {
        expect(screen.getByText(/AppSecret 尚未安全保存/)).toBeTruthy();
      });
      expect(invoke).not.toHaveBeenCalledWith(
        "set_secure_secret",
        expect.anything(),
      );
    },
  );
});
