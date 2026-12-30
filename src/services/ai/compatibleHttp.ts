import { invoke } from "@tauri-apps/api/core";
import { isTauriEnvironment } from "../../types/filesystem";
import { AiServiceError } from "./errors";
import { fetchWithTimeout, FetchTimeoutError } from "./http";
import {
  OPENAI_BASE_URL,
  type CompatibleProvider,
} from "./compatibleProviders";

export async function requestCompatibleApi(
  provider: CompatibleProvider | "openai",
  baseUrl: string,
  apiKey: string,
  operation: "chatCompletions" | "models" | "responses",
  body?: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; payload: unknown }> {
  const officialOpenAI = provider === "openai" && baseUrl === OPENAI_BASE_URL;
  if (isTauriEnvironment() && !officialOpenAI) {
    try {
      const response = await invoke<{ status: number; payload: unknown }>(
        "ai_provider_request",
        { baseUrl, apiKey, operation, body: body ?? null },
      );
      return {
        ...response,
        ok: response.status >= 200 && response.status < 300,
      };
    } catch (error) {
      if (String(error).includes("AI_REQUEST_TIMEOUT"))
        throw new FetchTimeoutError();
      if (error === "AI_CONNECT_FAILED")
        throw new AiServiceError("CONNECT_FAILED", { provider });
      if (error === "AI_INVALID_URL")
        throw new AiServiceError("INVALID_BASE_URL", { provider });
      throw new AiServiceError("NETWORK_FAILED", { provider });
    }
  }
  const response = await fetchWithTimeout(
    `${baseUrl}/${operation === "chatCompletions" ? "chat/completions" : operation}`,
    {
      method: operation === "models" ? "GET" : "POST",
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        Authorization: `Bearer ${apiKey}`,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
    operation === "chatCompletions" ? 180000 : 60000,
  ).catch((error) => {
    if (error instanceof FetchTimeoutError) throw error;
    throw new AiServiceError("NETWORK_FAILED", { provider });
  });
  return {
    ok: response.ok,
    status: response.status,
    payload: await response.json().catch(() => null),
  };
}
