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
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(target) && !/^[a-z]:[\\/]/i.test(target))
    return false;
  const kind = getFileIconKind(target);
  return (
    !["file", "code", "markdown", "excalidraw"].includes(kind) ||
    /\.(docx?|odt|odp|pages|epub|html?)$/i.test(target)
  );
}

/** 只移除链接参数和锚点，保留编码到解析阶段，避免截断文件名中的井号。 */
export function localAttachmentLinkPath(target: string): string | null {
  const path = target.split(/[?#]/, 1)[0].trim();
  return isLocalAttachment(path) ? path : null;
}

export async function openLocalAttachment(
  context: LivePreviewContext,
  target: string | { path: string },
) {
  const { files, rootFolderPath, sourceFilePath } = context;
  // 阅读预览的附件卡片已有实际路径，不再把真实文件名当作链接解析。
  const resolved =
    typeof target === "string"
      ? await resolveAttachmentTarget(
          createAttachmentResolverContext(
            files,
            rootFolderPath,
            sourceFilePath,
          ),
          target,
        )
      : target;
  if (!resolved || !isLocalAttachment(resolved.path))
    throw new Error("Unsupported or missing attachment");
  if (isTauriEnvironment()) {
    await invoke("open_local_attachment", { path: resolved.path });
    return;
  }
  const url = await resolvePreviewSource(
    resolved.path,
    sourceFilePath ?? undefined,
  );
  if (!url.startsWith("blob:"))
    throw new Error("Attachment preview unavailable");
  window.open(url, "_blank", "noopener,noreferrer");
}
