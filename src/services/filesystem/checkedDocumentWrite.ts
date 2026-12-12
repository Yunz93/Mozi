import type { IFileSystem } from "../../types/filesystem";
import { sameDocumentText } from "../../utils/documentText";
import { writeDraftBackup } from "../../utils/draftBackup";
import { useAppStore } from "../../store/appStore";
import { t } from "../../utils/i18n";

export type CompareDocument = (
  path: string,
  disk: string,
  local: string,
) => Promise<boolean>;

// 调用方持有文档写锁。桌面端在原子写入前再次检查，避免读盘后被其他窗口改写。
export async function checkedDocumentWrite(
  fs: Pick<IFileSystem, "readFile" | "writeFile" | "writeFileIfUnchanged">,
  tabId: string,
  path: string,
  content: string,
  options: {
    compare?: CompareDocument;
    stale?: () => boolean;
    baseline?: string;
  } = {},
): Promise<boolean> {
  const state = useAppStore.getState();
  const baseline = state.lastSavedContent[tabId] ?? options.baseline;
  const language = state.settings.language;
  const conflict = () => {
    const latest = useAppStore.getState();
    writeDraftBackup(tabId, latest.fileContents[tabId] ?? content);
    latest.showNotification(
      t(language, "notifications_saveConflict", { path }),
      "error",
    );
    return false;
  };
  let disk: string;
  try {
    disk = await fs.readFile(path);
  } catch (error) {
    writeDraftBackup(
      tabId,
      useAppStore.getState().fileContents[tabId] ?? content,
    );
    throw error;
  }
  if (options.stale?.()) return false;
  if (sameDocumentText(disk, content)) return true;
  if (!sameDocumentText(disk, baseline)) {
    if (!options.compare) return conflict();
    writeDraftBackup(tabId, state.fileContents[tabId] ?? content);
    if (!(await options.compare(path, disk, content))) return false;
    // 确认期间外部文件可能再次变化。
    if (
      !fs.writeFileIfUnchanged &&
      !sameDocumentText(await fs.readFile(path), disk)
    )
      return conflict();
  }
  if (options.stale?.()) return false;
  if (fs.writeFileIfUnchanged) {
    return (await fs.writeFileIfUnchanged(path, content, disk)) || conflict();
  }
  await fs.writeFile(path, content);
  return true;
}
