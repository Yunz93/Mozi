import { invoke } from "@tauri-apps/api/core";
import { isTauriEnvironment } from "../../../types/filesystem";
import {
  createAttachmentResolverContext,
  resolveAttachmentTarget,
} from "../../../utils/attachmentResolver";
import { getFileIconKind } from "../../../utils/fileIconKind";
import { resolvePreviewSource } from "../../../utils/previewImageCache";
import type { LivePreviewContext } from "./context";

export function isLocalAttachment(target: string): boolean {
  if (/^(?:[a-z][\w+.-]*:\/\/|data:|blob:|\/\/)/i.test(target)) return false;
  const kind = getFileIconKind(target);
  return (
    !["file", "code", "markdown", "excalidraw"].includes(kind) ||
    /\.(docx?|odt|odp|pages|epub|html?)$/i.test(target)
  );
}

export async function openLocalAttachment(
  context: LivePreviewContext,
  target: string,
) {
  const { files, rootFolderPath, sourceFilePath } = context;
  const resolved = await resolveAttachmentTarget(
    createAttachmentResolverContext(files, rootFolderPath, sourceFilePath),
    target,
  );
  if (!resolved || !isLocalAttachment(resolved.name)) throw new Error(target);
  if (isTauriEnvironment()) {
    await invoke("open_local_attachment", { path: resolved.path });
    return;
  }
  const url = await resolvePreviewSource(
    resolved.path,
    sourceFilePath ?? undefined,
  );
  if (!url.startsWith("blob:")) throw new Error(target);
  window.open(url, "_blank", "noopener,noreferrer");
}
