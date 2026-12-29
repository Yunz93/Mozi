// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultSettings, useAppStore } from "../../store/appStore";
import { deliveryDraft, saveDelivery } from "../../services/delivery";
import * as exportCore from "../../utils/export/core";
import { PublishTargetDialog } from "./PublishTargetDialog";

const path = "/notes/post.md";
beforeEach(() => {
  useAppStore.setState({
    settings: { ...defaultSettings, language: "zh-CN" },
    currentFilePath: path,
    activeTabId: path,
    fileContents: { [path]: "# 原始标题" },
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

function openDialog() {
  return render(
    <PublishTargetDialog
      isOpen
      onClose={vi.fn()}
      onSelectSimpleBlog={vi.fn()}
      onSelectWechatDraft={vi.fn()}
    />,
  );
}

it("排版与发布保留排版稿操作和发布渠道，不提供原笔记导出或手动保存", () => {
  openDialog();
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.queryByText("导出原笔记")).toBeNull();
  expect(
    dialog.queryByRole("button", { name: /PDF|长图|保存交付稿/ }),
  ).toBeNull();
  for (const name of [
    "复制公众号排版",
    "导出 HTML",
    "微信公众号草稿",
    "Simple Blog",
  ]) {
    expect(dialog.getByRole("button", { name })).toBeTruthy();
  }
});

it("未绑定账号也能自动保存，立即关闭重开后恢复标题和主题，原文不变", () => {
  const view = openDialog();
  expect(deliveryDraft(path, "")).toBeUndefined();
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "新标题" },
  });
  fireEvent.click(screen.getByRole("button", { name: "青竹" }));
  view.unmount();
  openDialog();
  expect(screen.getByRole("textbox")).toHaveProperty("value", "新标题");
  expect(
    screen.getByRole("button", { name: "青竹" }).getAttribute("aria-pressed"),
  ).toBe("true");
  expect(useAppStore.getState().fileContents[path]).toBe("# 原始标题");
});

it("只使用设置中的公众号，改换 AppID 不会混用或覆盖旧稿", () => {
  const settings = {
    ...useAppStore.getState().settings,
    wechatAppId: "primary",
  };
  useAppStore.setState({ settings });
  saveDelivery(path, {
    title: "原稿",
    account: "primary",
    existingDraftMediaId: "media",
    author: "作者",
    digest: "摘要",
    contentSourceUrl: "",
    showCoverPic: true,
    coverImagePath: "cover.jpg",
  });
  openDialog();
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.getByRole("textbox")).toHaveProperty("value", "原稿");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "新稿" } });
  act(() => {
    useAppStore.setState({ settings: { ...settings, wechatAppId: "changed" } });
  });
  expect(screen.getByRole("textbox")).toHaveProperty("value", "原始标题");
  expect(deliveryDraft(path, "changed")).toBeUndefined();
  expect(deliveryDraft(path, "primary")).toMatchObject({
    title: "新稿",
    existingDraftMediaId: "media",
    coverImagePath: "cover.jpg",
    digest: "摘要",
  });
  expect(deliveryDraft(path, "")).toBeUndefined();
});

it("本机存储失败时显示提示，下一次编辑保存成功后清除", () => {
  openDialog();
  vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
    throw new Error("存储空间不足");
  });
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "第一稿" },
  });
  expect(screen.getByRole("alert").textContent).toContain("保存失败");
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "第二稿" },
  });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(deliveryDraft(path, "")?.title).toBe("第二稿");
});

it("快速切换发布模板后保留最后的排版，重开时恢复且不改写笔记", async () => {
  const content = "# 原始标题\n\n## 正文\n\n> 引文";
  useAppStore.setState({ fileContents: { [path]: content } });
  const view = openDialog();
  const group = within(screen.getByRole("group", { name: "发布模板" }));
  expect(group.getAllByRole("button")).toHaveLength(6);
  for (const name of ["晴空", "简报", "书简"]) {
    fireEvent.click(group.getByRole("button", { name }));
  }
  expect(deliveryDraft(path, "")?.palette).toBe("letter");
  const checkPreview = async () =>
    waitFor(() => {
      const preview = screen.getByRole("article");
      expect(preview.getAttribute("aria-busy")).toBe("false");
      expect(preview.querySelector("h1")?.style.textAlign).toBe("center");
      expect(preview.querySelector("h2")?.style.textAlign).toBe("center");
    });
  await checkPreview();
  view.unmount();
  openDialog();
  expect(
    screen.getByRole("button", { name: "书简" }).getAttribute("aria-pressed"),
  ).toBe("true");
  await checkPreview();
  expect(useAppStore.getState().fileContents[path]).toBe(content);
});

it("导出 HTML 使用当前模板的标题和正文，保留与预览相同的内联样式", async () => {
  const save = vi
    .spyOn(exportCore, "saveExportFile")
    .mockResolvedValue("post.html");
  useAppStore.setState({
    fileContents: { [path]: "# 原始标题\n\n## 小节\n\n> 引用" },
  });
  openDialog();
  fireEvent.click(screen.getByRole("button", { name: "晴空" }));
  const article = screen.getByRole("article");
  await waitFor(() => expect(article.getAttribute("aria-busy")).toBe("false"));
  expect(article.querySelector("h2")?.style.borderRadius).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "导出 HTML" }));
  await waitFor(() => expect(save).toHaveBeenCalledOnce());
  const exported = save.mock.calls[0][0].content;
  expect(exported).toContain(`<article>${article.innerHTML}</article>`);
});
