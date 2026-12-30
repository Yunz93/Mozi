import type {
  AIAnalysisResult,
  AIWikiGenerationResult,
  AppSettings,
} from "../types";
import { parseProviderJson } from "./ai/http";
import { requestCompatibleApi } from "./ai/compatibleHttp";
import {
  OPENAI_BASE_URL,
  resolveOpenAIBaseUrl,
} from "./ai/compatibleProviders";
import {
  buildAnalyzeMarkdownPrompt,
  resolveProviderSystemPrompt,
} from "./ai/prompts";
import { AiServiceError } from "./ai/errors";

interface CodexResponseContent {
  type?: string;
  text?: string;
}

interface CodexResponseMessage {
  type?: string;
  content?: CodexResponseContent[];
}

interface CodexResponsePayload {
  error?: {
    message?: string;
    type?: string;
    code?: string;
  } | null;
  output?: CodexResponseMessage[];
}

function extractOutputText(payload: CodexResponsePayload): string {
  const text = payload.output
    ?.flatMap((message) => message.content ?? [])
    .filter(
      (item) => item.type === "output_text" && typeof item.text === "string",
    )
    .map((item) => item.text?.trim() || "")
    .filter(Boolean)
    .join("\n")
    .trim();

  if (text) {
    return text;
  }

  if (payload.error?.message) {
    throw new Error(payload.error.message);
  }

  throw new Error("Codex returned an empty response.");
}

export async function generateCodexJson<T>(
  prompt: string,
  settings: AppSettings,
  systemPrompt?: string,
): Promise<T> {
  const apiKey = settings.codexApiKey?.trim();
  if (!apiKey) {
    throw new AiServiceError("MISSING_API_KEY", { provider: "openai" });
  }

  const baseUrl = resolveOpenAIBaseUrl(settings);
  const model = settings.codexModel?.trim() || "gpt-5.2-codex";
  const response = await requestCompatibleApi(
    "openai",
    baseUrl,
    apiKey,
    "responses",
    {
      model,
      instructions: systemPrompt ?? resolveProviderSystemPrompt(settings),
      input: `${prompt}\n\nReturn JSON only.`,
      // 默认 Codex 保留原有推理力度，其余模型由服务端采用兼容的默认参数。
      ...(model === "gpt-5.2-codex" ? { reasoning: { effort: "medium" } } : {}),
      text: {
        format: {
          type: "json_object",
        },
      },
      store: false,
    },
  );

  const payload = response.payload as CodexResponsePayload | null;
  if (!response.ok) {
    if (baseUrl === OPENAI_BASE_URL && payload?.error?.message)
      throw new Error(payload.error.message);
    throw new AiServiceError("HTTP_FAILED", {
      provider: "openai",
      status: response.status,
    });
  }
  if (!payload)
    throw new AiServiceError("INVALID_JSON", { provider: "openai" });

  return parseProviderJson<T>(extractOutputText(payload), "Codex");
}

export async function analyzeContentWithCodex(
  content: string,
  settings: AppSettings,
): Promise<AIAnalysisResult> {
  return generateCodexJson<AIAnalysisResult>(
    buildAnalyzeMarkdownPrompt(content),
    settings,
  );
}

export async function generateCodexWikiArticle(
  prompt: string,
  settings: AppSettings,
): Promise<AIWikiGenerationResult> {
  return generateCodexJson<AIWikiGenerationResult>(prompt, settings);
}
