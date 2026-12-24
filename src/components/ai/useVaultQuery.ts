import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../hooks/useI18n";
import { useAppStore } from "../../store/appStore";
import type { AppSettings } from "../../types";
import type { RetrieveHit, SearchMode } from "../../types/vaultIndex";
import { ensureAIConfiguration } from "../../services/aiService";
import {
  formatAiServiceError,
  isAiServiceError,
} from "../../services/ai/errors";
import { hydrateSensitiveSettingsIntoStore } from "../../services/secureSettingsService";
import {
  answerAskVaultFromHits,
  appendAskVaultHistory,
  retrieveAskVaultHits,
  type AskVaultHistoryItem,
} from "../../services/vault/askVaultService";
import { normalizeAskVaultCitationMarkers } from "../../utils/askVaultAnswerCitations";
import { toForwardSlashes } from "../../utils/pathHelpers";
import { pathMatchesAnyGlob } from "../../utils/pathGlob";
import { flushActiveEditorPendingChanges } from "../../utils/editorSelectionBridge";
import { noteFile, type VaultFiles } from "./vaultNavigation";
import { useVaultWorkspace, type VaultTask } from "./VaultWorkspace";

export function destination(settings: AppSettings) {
  const provider = settings.aiProvider;
  const address =
    provider === "gemini" ? "" : settings[`${provider}ApiBaseUrl`]?.trim();
  return { provider, address };
}

export function hostName(url?: string) {
  try {
    return new URL(url || "http://127.0.0.1:11434").host;
  } catch {
    return "—";
  }
}

export function retrievalKey(settings: AppSettings) {
  return JSON.stringify([
    settings.embeddingProvider,
    settings.embeddingApiBaseUrl,
    settings.embeddingModel,
    settings.privacyMode,
    settings.indexExcludeGlobs,
    settings.searchModeDefault,
  ]);
}

// 检索和发送之间可能发生切库、重建索引或用户编辑。发送前核对实际文本，不能只比较提问内容。
export async function verifyHits(
  hits: RetrieveHit[],
  files: VaultFiles,
  root: string,
) {
  flushActiveEditorPendingChanges();
  const paths = [...new Set(hits.map((h) => h.chunk.path))];
  const content = new Map<string, string>();
  await Promise.all(
    paths.map(async (path) => {
      const state = useAppStore.getState();
      if (
        state.rootFolderPath !== root ||
        !toForwardSlashes(path).startsWith(
          toForwardSlashes(root).replace(/\/+$/, "") + "/",
        ) ||
        toForwardSlashes(path).split("/").includes("..") ||
        pathMatchesAnyGlob(path, state.settings.indexExcludeGlobs, root)
      )
        return;
      const text =
        state.fileContents[path] ?? (await files.readFile(noteFile(path)));
      content.set(path, text);
    }),
  );
  flushActiveEditorPendingChanges();
  const state = useAppStore.getState();
  return (
    state.rootFolderPath === root &&
    state.chunkIndex?.vaultRoot === toForwardSlashes(root) &&
    hits.every(({ chunk }) => {
      if (!content.has(chunk.path)) return false;
      const text = state.fileContents[chunk.path] ?? content.get(chunk.path);
      return (
        text
          ?.replace(/\r\n/g, "\n")
          .includes(chunk.text.replace(/\r\n/g, "\n")) &&
        !pathMatchesAnyGlob(
          chunk.path,
          state.settings.indexExcludeGlobs,
          root,
        ) &&
        state.chunkIndex?.byPath[chunk.path]?.some(
          (c) =>
            c.id === chunk.id &&
            c.contentHash === chunk.contentHash &&
            c.startLine === chunk.startLine &&
            c.text === chunk.text,
        )
      );
    })
  );
}

type Preview = { key: string; hits: RetrieveHit[]; confirm: boolean };
type QueryOptions = {
  question: string;
  scope: VaultTask["scope"];
  mode?: SearchMode;
  previous?: string;
  exclude?: string;
  seed?: VaultTask["selection"];
  files: VaultFiles;
  onAnswer: (item: AskVaultHistoryItem) => void;
};

export function useVaultQuery({
  question,
  scope,
  mode,
  previous,
  exclude,
  seed,
  files,
  onAnswer,
}: QueryOptions) {
  const { t, language } = useI18n();
  const workspace = useVaultWorkspace();
  const localConsent = useRef(new Set<string>());
  const consent = workspace?.confirmed ?? localConsent.current;
  const root = useAppStore((s) => s.rootFolderPath);
  const path = useAppStore((s) => s.currentFilePath);
  const settings = useAppStore((s) => s.settings);
  const progress = useAppStore((s) => s.linkIndexProgress);
  const semantic = useAppStore((s) => s.semanticReady);
  const index = useAppStore((s) => s.chunkIndex);
  const hasChunks = useMemo(
    () => index && Object.values(index.byPath).some((list) => list.length),
    [index],
  );
  const aiReady = useMemo(() => {
    try {
      ensureAIConfiguration(settings);
      return true;
    } catch {
      return false;
    }
  }, [settings]);
  const { provider, address } = destination(settings);
  const recipient = address ? provider + " · " + hostName(address) : provider;
  const consentKey = JSON.stringify([root, provider, address]);
  const selectedMode = mode ?? settings.searchModeDefault ?? "hybrid";
  const actualMode =
    settings.embeddingProvider === "none" ? "keyword" : selectedMode;
  const remote =
    actualMode !== "keyword" &&
    settings.embeddingProvider === "openai-compatible";
  const target = scope === "files" || scope === "folder" ? path : null;
  const query = question.trim();
  const key = JSON.stringify([
    consentKey,
    retrievalKey(settings),
    query,
    scope,
    target,
    actualMode,
    previous,
    exclude,
  ]);
  const [preview, setPreview] = useState<Preview>();
  const [phase, setPhase] = useState<"retrieve" | "generate">();
  const [error, setError] = useState("");
  const [fallback, setFallback] = useState(false);
  const sequence = useRef(0);
  const pending = useRef(false);
  const [dismissSeed, setDismissSeed] = useState(false);
  const seeded =
    seed && seed.key === retrievalKey(settings) && !dismissSeed
      ? seed.hits
      : undefined;
  const hits = preview?.key === key ? preview.hits : seeded;
  const confirm = preview?.key === key && preview.confirm;
  const building = ["building", "updating"].includes(progress.phase);
  const blocked = !root
    ? t("askVault_needVault")
    : building
      ? t("askVault_indexBuilding", {
          done: progress.done,
          total: progress.total,
        })
      : !hasChunks || index?.vaultRoot !== toForwardSlashes(root)
        ? t("askVault_indexEmpty")
        : (scope === "folder" || scope === "files") && !target
          ? t("askVault_scopeNeedsNote")
          : actualMode === "semantic" && !semantic
            ? t("askVault_needSemantic")
            : "";

  const stop = useCallback(() => {
    sequence.current++;
    pending.current = false;
    setPhase(undefined);
  }, []);
  const reset = useCallback(() => {
    stop();
    setError("");
    setPreview(undefined);
    setFallback(false);
  }, [stop]);
  useLayoutEffect(() => {
    reset();
    setDismissSeed(false);
    return stop;
  }, [key, seed, reset, stop]);

  async function submit(action: "lookup" | "ask" | "confirm") {
    const generate = action !== "lookup";
    if (!root || blocked || !query || pending.current || (generate && !aiReady))
      return;
    if (action === "confirm" && !confirm) return;
    if (
      scope === "others" &&
      (!exclude ||
        pathMatchesAnyGlob(exclude, settings.indexExcludeGlobs, root))
    ) {
      setError(t("xz_excluded"));
      return;
    }
    pending.current = true;
    const id = ++sequence.current;
    const current = () =>
      sequence.current === id && useAppStore.getState().rootFolderPath === root;
    setPhase("retrieve");
    setError("");
    try {
      const hydrated = await hydrateSensitiveSettingsIntoStore();
      if (!current()) return;
      if (
        JSON.stringify(destination(hydrated)) !==
          JSON.stringify(destination(settings)) ||
        retrievalKey(hydrated) !== retrievalKey(settings)
      ) {
        setError(t("askVault_sourcesStale"));
        return;
      }
      const active = { ...hydrated, searchModeDefault: actualMode };
      const found =
        hits ??
        (await retrieveAskVaultHits({
          question: query,
          settings: active,
          scope: scope === "others" ? "vault" : scope,
          folderPath:
            scope === "folder"
              ? target?.replace(/[/\\][^/\\]+$/, "")
              : undefined,
          filePaths: scope === "files" && target ? [target] : undefined,
          excludePaths: scope === "others" && exclude ? [exclude] : undefined,
          previousQuestion: previous,
        }));
      if (!current()) return;
      if (!found.length) {
        setError(t("xz_noHits"));
        return;
      }
      setFallback(
        actualMode === "hybrid" && found.every((h) => h.source === "keyword"),
      );
      const needConsent =
        generate && action !== "confirm" && !consent.has(consentKey);
      setPreview({ key, hits: found, confirm: needConsent });
      if (!generate || needConsent) return;
      const verified = await verifyHits(found, files, root).catch(() => false);
      if (!current()) return;
      const live = useAppStore.getState();
      if (
        !verified ||
        retrievalKey(live.settings) !== retrievalKey(hydrated) ||
        JSON.stringify(destination(live.settings)) !==
          JSON.stringify(destination(hydrated)) ||
        (target && live.currentFilePath !== target)
      ) {
        setPreview(undefined);
        setDismissSeed(true);
        setError(t("askVault_sourcesStale"));
        return;
      }
      ensureAIConfiguration(active);
      if (action === "confirm") consent.add(consentKey);
      setPhase("generate");
      const answer = await answerAskVaultFromHits(
        query,
        found,
        active,
        previous,
      );
      if (!current()) return;
      if (!answer.citations.length || !answer.answerMarkdown.trim()) {
        setError(t("xz_noSupport"));
        return;
      }
      const item: AskVaultHistoryItem = {
        id: Array.from(crypto.getRandomValues(new Uint32Array(4)), (v) =>
          v.toString(16).padStart(8, "0"),
        ).join(""),
        at: Date.now(),
        question: query,
        answer: {
          ...answer,
          answerMarkdown: normalizeAskVaultCitationMarkers(
            answer.answerMarkdown,
          ),
        },
      };
      setPreview(undefined);
      onAnswer(item);
      workspace?.saved(item);
      void appendAskVaultHistory(root, item).catch(() => {
        if (useAppStore.getState().rootFolderPath === root)
          useAppStore
            .getState()
            .showNotification(t("xz_historyError"), "error");
      });
    } catch (e) {
      if (current())
        setError(
          isAiServiceError(e)
            ? formatAiServiceError(language, e)
            : t(generate ? "askVault_failed" : "askVault_retrieveFailed"),
        );
    } finally {
      if (current()) {
        pending.current = false;
        setPhase(undefined);
      }
    }
  }

  return {
    aiReady,
    recipient,
    remote,
    actualMode,
    hits,
    phase,
    error,
    fallback,
    confirm,
    blocked,
    submit,
    reset,
    stop,
    emptyIndex: root && !building && !hasChunks,
    semanticBlocked: actualMode === "semantic" && !semantic,
    dismiss: () => {
      setPreview(undefined);
      setDismissSeed(true);
      setError("");
    },
    cancel: () => setPreview((p) => (p ? { ...p, confirm: false } : p)),
  };
}
export type VaultQuery = ReturnType<typeof useVaultQuery>;
