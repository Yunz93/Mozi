import { invoke } from "@tauri-apps/api/core";
import { useAppStore } from "../../store/appStore";
import { getFileSystem, isTauriEnvironment } from "../../types/filesystem";
import {
  normalizeTextForCompare,
  sameDocumentText,
} from "../../utils/documentText";
import { flushActiveEditorPendingChanges } from "../../utils/editorSelectionBridge";
import {
  isMarkdownFile,
  isExcalidrawWorkspaceFile,
} from "../../utils/fileTypes";
import { t } from "../../utils/i18n";
import { acquireDocumentWrite } from "../filesystem/documentWriteQueue";
import { applyDocumentSessionEdit } from "./documentSession";
import {
  matchesDocumentSession,
  type DocumentSession,
  type DocumentSessionToken,
} from "./sessionSnapshot";

export interface Version {
  id: string;
  time: number;
  size: number;
  reason: "baseline" | "auto" | "manual" | "ai" | "format" | "restore";
}
type Origin = Pick<DocumentSession, "path" | "vaultRoot" | "savedContent">;
export type HistoryTarget = DocumentSessionToken & {
  path: string;
  content: string;
  savedContent: string;
};

// 同窗口的版本写入、路径迁移和读取按调用顺序串行，不能阻塞普通保存队列。
let pending: Promise<unknown> = Promise.resolve();
function request<T = void>(data: object, checkEncoding?: string) {
  const task = pending.then(async () => {
    if (checkEncoding) {
      const fs = await getFileSystem();
      if (
        (fs as { isNonUtf8Path?: (path: string) => boolean }).isNonUtf8Path?.(
          checkEncoding,
        )
      ) {
        throw new Error("Unsupported encoding");
      }
    }
    return invoke<T>("local_history", { request: data });
  });
  pending = task.catch(() => undefined);
  return task;
}

function documentKey(origin: Origin) {
  return { root: origin.vaultRoot, path: origin.path };
}

function enabled() {
  return (
    useAppStore.getState().settings.localHistoryEnabled && isTauriEnvironment()
  );
}

function eligible(path: string | null, content: string) {
  return (
    !!path && isMarkdownFile(path) && !isExcalidrawWorkspaceFile(path, content)
  );
}

let lastWarning = 0;
function warn(error: unknown) {
  if (Date.now() - lastWarning < 30000) return;
  lastWarning = Date.now();
  const state = useAppStore.getState();
  state.showNotification(
    t(
      state.settings.language,
      String(error) === "too_large" ? "history_tooLarge" : "history_failed",
    ),
    "error",
  );
}

function record(
  origin: Origin,
  content: string,
  reason: Version["reason"],
  formattedFrom?: string,
  protect?: string,
) {
  if (content.length > 5 * 1024 * 1024) return Promise.reject("too_large");
  return request(
    {
      action: "record",
      doc: documentKey(origin),
      reason,
      content: normalizeTextForCompare(content),
      baseline:
        origin.savedContent === undefined
          ? null
          : normalizeTextForCompare(origin.savedContent),
      formatted_from:
        formattedFrom === undefined
          ? null
          : normalizeTextForCompare(formattedFrom),
      protect,
    },
    reason === "ai" ? (origin.path ?? undefined) : undefined,
  );
}

export function recordSuccessfulSave(
  path: string,
  content: string,
  state: Pick<
    ReturnType<typeof useAppStore.getState>,
    "rootFolderPath" | "lastSavedContent"
  >,
  tabId: string,
  manual = false,
  formattedFrom?: string,
) {
  if (!enabled() || !eligible(path, content)) return;
  if (
    state.lastSavedContent[tabId] !== undefined &&
    isExcalidrawWorkspaceFile(path, state.lastSavedContent[tabId])
  )
    return;
  void record(
    {
      path,
      vaultRoot: state.rootFolderPath,
      savedContent: state.lastSavedContent[tabId],
    },
    content,
    manual ? "manual" : "auto",
    formattedFrom,
  ).catch(warn);
}

export function recordBeforeAI(session: DocumentSession) {
  if (
    !enabled() ||
    session.content === undefined ||
    session.savedContent === undefined ||
    !eligible(session.path, session.content)
  )
    return;
  void record(session, session.content, "ai").catch(warn);
}

export function remapHistory(
  paths: Record<string, string | null>,
  root = useAppStore.getState().rootFolderPath,
) {
  if (
    !Object.keys(paths).length ||
    typeof window === "undefined" ||
    !("__TAURI_INTERNALS__" in window)
  )
    return;
  void request({ action: "remap", root, paths }).catch(warn);
}

export function listHistory(origin: HistoryTarget, includePrevious = false) {
  return request<Version[]>({
    action: "list",
    doc: documentKey(origin),
    saved: includePrevious
      ? null
      : normalizeTextForCompare(origin.savedContent),
  });
}

export function readHistory(origin: HistoryTarget, id: string) {
  return request<string>({ action: "read", doc: documentKey(origin), id });
}

export function clearHistory() {
  return request({ action: "clear" });
}

export async function restoreHistory(
  origin: HistoryTarget,
  id: string,
  content: string,
) {
  const release = await acquireDocumentWrite(origin.path);
  try {
    const fs = await getFileSystem();
    let baseline = origin;
    const check = async () => {
      const disk = await fs.readFile(origin.path);
      flushActiveEditorPendingChanges();
      const state = useAppStore.getState();
      baseline = { ...origin, savedContent: disk };
      if (
        !matchesDocumentSession(state, origin, true) ||
        state.fileContents[origin.documentId] !== origin.content ||
        !sameDocumentText(state.lastSavedContent[origin.documentId], disk) ||
        (fs as { isNonUtf8Path?: (path: string) => boolean }).isNonUtf8Path?.(
          origin.path,
        )
      ) {
        throw new Error("conflict");
      }
    };
    await check();
    if (
      !eligible(origin.path, origin.content) ||
      !eligible(origin.path, content) ||
      (await readHistory(origin, id)) !== content
    )
      throw new Error("conflict");
    // 恢复前的保护版本不能降级为尽力保存。即使关闭自动留档也要先明确确认。
    await record(baseline, origin.content, "restore", undefined, id);
    await check();
    if (
      !applyDocumentSessionEdit({
        source: origin,
        fileId: origin.documentId,
        previousContent: origin.content,
        content,
        edits: [{ from: 0, to: origin.content.length, insert: content }],
      })
    )
      throw new Error("conflict");
  } finally {
    release();
  }
}
