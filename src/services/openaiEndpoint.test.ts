import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppSettings } from "../types";
import { completeJsonWithProvider, ensureAIConfiguration } from "./aiService";
import { fetchAvailableModels } from "./modelCatalogService";
import { formatAiServiceError } from "./ai/errors";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), desktop: true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../types/filesystem", () => ({
  isTauriEnvironment: () => mocks.desktop,
}));

const settings = {
  aiProvider: "codex",
  codexApiKey: " fixture-key ",
  codexApiBaseUrl: " https://gateway.example/api/v1/// ",
  codexModel: "internal-model",
} as AppSettings;
const data = [
  { id: " internal-model " },
  { id: "gpt-test" },
  { id: "internal-model" },
  { id: "" },
];
const fetchMock = vi.fn();

beforeEach(() => {
  mocks.invoke.mockReset();
  mocks.desktop = true;
  vi.stubGlobal("fetch", fetchMock.mockReset());
});
afterEach(() => vi.unstubAllGlobals());

it("桌面自定义接口通过原生请求获取模型并用同一模型生成内容", async () => {
  mocks.invoke.mockResolvedValueOnce({ status: 200, payload: { data } });
  expect(await fetchAvailableModels("codex", settings)).toEqual([
    { id: "gpt-test", label: "gpt-test" },
    { id: "internal-model", label: "internal-model" },
  ]);
  const args = {
    baseUrl: "https://gateway.example/api/v1",
    apiKey: "fixture-key",
  };
  expect(mocks.invoke).toHaveBeenCalledWith("ai_provider_request", {
    ...args,
    operation: "models",
    body: null,
  });
  mocks.invoke.mockResolvedValueOnce({
    status: 200,
    payload: {
      output: [{ content: [{ type: "output_text", text: '{"ok":true}' }] }],
    },
  });
  await expect(
    completeJsonWithProvider("test", settings, { systemPrompt: "test" }),
  ).resolves.toEqual({ ok: true });
  expect(mocks.invoke).toHaveBeenLastCalledWith("ai_provider_request", {
    ...args,
    operation: "responses",
    body: expect.objectContaining({ model: "internal-model", store: false }),
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([undefined, " https://api.openai.com/v1/ "])(
  "官方地址 %s 保持模型筛选和配置校验",
  async (codexApiBaseUrl) => {
    const official = { ...settings, codexApiBaseUrl };
    fetchMock.mockResolvedValue(Response.json({ data }));
    expect(await fetchAvailableModels("codex", official)).toEqual([
      { id: "gpt-test", label: "gpt-test" },
    ]);
    expect(() => ensureAIConfiguration(official)).toThrow("INVALID_MODEL");
    expect(mocks.invoke).not.toHaveBeenCalled();
  },
);

it("浏览器继续通过 fetch 请求自定义地址", async () => {
  mocks.desktop = false;
  fetchMock.mockResolvedValue(Response.json({ data }));
  expect(await fetchAvailableModels("codex", settings)).toHaveLength(2);
  expect(fetchMock).toHaveBeenCalledWith(
    "https://gateway.example/api/v1/models",
    expect.objectContaining({ method: "GET" }),
  );
  expect(mocks.invoke).not.toHaveBeenCalled();
});

it.each([
  [{ status: 401, payload: null }, "401"],
  [{ status: 200, payload: null }, "JSON"],
  [{ status: 200, payload: { models: [] } }, "data"],
  ["AI_CONNECT_FAILED", "证书"],
  ["AI_INVALID_URL", "HTTPS"],
  ["AI_REQUEST_TIMEOUT", "超时"],
  ["AI_NETWORK_FAILED fixture-key gateway.example", "网络"],
])("模型加载失败时提供脱敏诊断 %s", async (result, hint) => {
  if (typeof result === "string") mocks.invoke.mockRejectedValue(result);
  else mocks.invoke.mockResolvedValue(result);
  const message = await fetchAvailableModels("codex", settings).then(
    () => "",
    (err) => formatAiServiceError("zh-CN", err),
  );
  expect(message).toContain(hint);
  expect(message).not.toMatch(/fixture-key|gateway\.example/);
  expect(fetchMock).not.toHaveBeenCalled();
});
