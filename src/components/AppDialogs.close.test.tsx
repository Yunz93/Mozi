/** @vitest-environment happy-dom */
import React from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultSettings, useAppStore } from "../store/appStore";
const mocks = vi.hoisted(() => ({ close: vi.fn(), unsafeClose: vi.fn() }));
vi.mock("../app/useCloseGuard", () => ({
  completeAppCloseAfterDiscard: mocks.close,
  completeAppClose: mocks.unsafeClose,
}));
vi.mock("./settings/SettingsModal", () => ({ SettingsModal: () => null }));
vi.mock("./ai/AiResultReviewDialog", () => ({
  AiResultReviewDialog: () => null,
}));
vi.mock("./publish/PublishTargetDialog", () => ({
  PublishTargetDialog: () => null,
}));
vi.mock("./publish/SimpleBlogPublishDialog", () => ({
  SimpleBlogPublishDialog: () => null,
}));
vi.mock("./publish/WechatDraftDialog", () => ({
  WechatDraftDialog: () => null,
}));
vi.mock("./import/WeReadImportDialog", () => ({
  WeReadImportDialog: () => null,
}));
vi.mock("./share/ShareLongImageDialog", () => ({
  ShareLongImageDialog: () => null,
}));
vi.mock("../services/vault/builtinEmbeddingConsent", () => ({
  registerBuiltinEmbeddingConsentPrompt: vi.fn(),
}));
vi.mock("../hooks/useI18n", () => ({
  useI18n: () => ({
    t: (key: string) =>
      ({
        tab_closeSaveFailedTitle: "保存失败",
        tab_closeSaveFailedMessage: "备份草稿后关闭",
        tab_closeSaveFailedConfirm: "放弃并关闭",
        common_cancel: "取消",
      })[key] ?? key,
  }),
}));
import { AppDialogs } from "./AppDialogs";
function mount(
  notification: React.ComponentProps<typeof AppDialogs>["notification"] = null,
) {
  const props = {
    settings: defaultSettings,
    t: (key: string) => key,
    uiScaleStyle: {},
    notification,
  } as React.ComponentProps<typeof AppDialogs>;
  return render(<AppDialogs {...props} />);
}
beforeEach(() => {
  mocks.close.mockReset().mockResolvedValue(undefined);
  mocks.unsafeClose.mockReset().mockResolvedValue(undefined);
  useAppStore.setState({
    settings: defaultSettings,
    pendingCloseDespiteSaveFailure: "exit",
    pendingDraftRestore: null,
  });
});
afterEach(() => {
  cleanup();
  useAppStore.setState({ pendingCloseDespiteSaveFailure: null });
});
describe("application discard confirmation", () => {
  it.each([false, true])(
    "只有明确放弃才清除恢复副本，主动放弃 %s",
    (discard) => {
      const fileId = "/vault/draft.md";
      const key = "draft_" + fileId;
      localStorage.setItem(key, "临时草稿");
      useAppStore.setState({
        pendingCloseDespiteSaveFailure: null,
        pendingDraftRestore: {
          fileId,
          fileName: "draft.md",
          draftContent: "临时草稿",
        },
      });
      mount();
      if (discard)
        fireEvent.click(
          screen.getByRole("button", { name: "draft_restoreDiscard" }),
        );
      else fireEvent.keyDown(document, { key: "Escape" });
      expect(useAppStore.getState().pendingDraftRestore).toBeNull();
      expect(localStorage.getItem(key)).toBe(discard ? null : "临时草稿");
      localStorage.removeItem(key);
    },
  );

  it("allows notification text to be selected for copying an IP", () => {
    mount({ msg: "IP 203.0.113.8", type: "error" });
    expect(screen.getByRole("status").classList.contains("select-text")).toBe(
      true,
    );
    expect(screen.getByRole("status").textContent).toBe("IP 203.0.113.8");
  });
  it("uses the all-window backup close path after explicit confirmation", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "放弃并关闭" }));
    await waitFor(() => expect(mocks.close).toHaveBeenCalledWith("exit"));
    expect(mocks.unsafeClose).not.toHaveBeenCalled();
  });
  it("restores the cancellable prompt when another window cannot back up", async () => {
    mocks.close.mockRejectedValueOnce(new Error("backup failed"));
    mount();
    fireEvent.click(screen.getByRole("button", { name: "放弃并关闭" }));
    await waitFor(() =>
      expect(useAppStore.getState().pendingCloseDespiteSaveFailure).toBe(
        "exit",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(useAppStore.getState().pendingCloseDespiteSaveFailure).toBeNull();
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(mocks.unsafeClose).not.toHaveBeenCalled();
  });
  it("keeps the application open when the user cancels before confirming discard", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(useAppStore.getState().pendingCloseDespiteSaveFailure).toBeNull();
    expect(mocks.close).not.toHaveBeenCalled();
    expect(mocks.unsafeClose).not.toHaveBeenCalled();
  });
});
