// @vitest-environment happy-dom
import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, it, expect, vi } from "vitest";
import { useAppStore, defaultSettings } from "../../store/appStore";
import { createEmptyChunkIndex } from "../../services/vault/chunkIndexService";
import { chunkMarkdownFile } from "../../services/vault/chunkService";
import { retrieve } from "../../services/vault/retrieveService";
import { RelatedNotesPanel } from "./RelatedNotesPanel";

vi.mock("../../services/vault/retrieveService", () => ({ retrieve: vi.fn() }));
vi.mock("../../hooks/useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
afterEach(cleanup);

it("长标题可查看完整标题和相对路径，索引被移除时退出加载态", async () => {
  const name = "城南渡口" + "x".repeat(110);
  const path = "/test/资料/" + name + ".md";
  const chunk = chunkMarkdownFile({
    vaultRoot: "/test",
    path,
    content: "# 渡口\n\n清晨的渡轮",
  })[0]!;
  chunk.titlePath = [name, name];
  vi.mocked(retrieve)
    .mockResolvedValueOnce([{ chunk, score: 1, source: "keyword" }])
    .mockImplementationOnce(() => new Promise(() => {}));
  const state = {
    settings: { ...defaultSettings, embeddingProvider: "none" as const },
    chunkIndex: createEmptyChunkIndex("/test"),
    currentFilePath: "/test/a.md",
  };
  useAppStore.setState(state);
  const onOpenPath = vi.fn();
  render(<RelatedNotesPanel onOpenPath={onOpenPath} />);
  const button = await screen.findByRole("button");
  expect(button.title).toContain(name + "\n资料/" + name + ".md");
  expect(screen.getByText("资料/" + name + ".md")).toBeTruthy();
  fireEvent.click(button);
  expect(onOpenPath).toHaveBeenCalledWith(path);
  act(() => useAppStore.setState({ currentFilePath: "/test/b.md" }));
  expect(screen.getByText("related_loading")).toBeTruthy();
  act(() => useAppStore.setState({ chunkIndex: null }));
  expect(screen.getByText("related_empty")).toBeTruthy();
});
