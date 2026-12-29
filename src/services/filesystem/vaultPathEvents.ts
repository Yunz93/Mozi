import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriEnvironment } from "../../types/filesystem";
import { normalizeSlashes } from "../../utils/pathHelpers";

const eventName = "vault-path-moved";

interface VaultPathMove {
  sender: string;
  root: string;
  from: string;
  to: string;
}

function belongsToVault(root: string, path: string): boolean {
  const normalized = normalizeSlashes(path);
  return (
    normalized.startsWith(`${normalizeSlashes(root)}/`) &&
    !normalized.split("/").includes("..")
  );
}

/** 只在操作成功后通知同库窗口，避免把改名误判为删除。 */
export function notifyVaultPathMove(
  root: string | null,
  from: string,
  to: string,
) {
  if (!root || from === to || !isTauriEnvironment()) return;
  if (!belongsToVault(root, from) || !belongsToVault(root, to)) return;
  void emit<VaultPathMove>(eventName, {
    sender: getCurrentWindow().label,
    root,
    from,
    to,
  }).catch((error) => console.warn("同步知识库路径失败", error));
}

export function listenForVaultPathMoves(
  root: string,
  onMove: (from: string, to: string) => void,
): () => void {
  if (!isTauriEnvironment()) return () => {};
  const label = getCurrentWindow().label;
  let disposed = false;
  const unlisten = listen<VaultPathMove>(eventName, ({ payload }) => {
    if (disposed || payload.root !== root || payload.sender === label) return;
    const { from, to } = payload;
    if (belongsToVault(root, from) && belongsToVault(root, to))
      onMove(from, to);
  }).catch((error) => console.warn("监听知识库路径失败", error));
  return () => {
    disposed = true;
    void unlisten.then((stop) => stop?.());
  };
}
