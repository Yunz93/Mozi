import { remapHistory } from "../services/documents/localHistory";
import { useEffect } from "react";
import { useAppStore } from "../store/appStore";
import {
  collectRemovedOpenTabIds,
  detectOpenTabPathRemaps,
  findFileInTree,
  preserveOpenTabNodes,
} from "../utils/fileTree";
import {
  getPathBasename,
  getPathDirname,
  normalizeSlashes,
} from "../utils/pathHelpers";
import {
  buildTabPathRemapState,
  migrateDraftBackupKeys,
  remapPathBoundarySafe,
} from "../utils/pathRemap";
import type { DirectoryWatchEvent } from "../types/filesystem";
import type { TranslationKey } from "../utils/i18n";
import {
  flushActiveEditorPendingChanges,
  remapEditorDocumentPaths,
} from "../utils/editorSelectionBridge";
import { invalidateFileMetadata } from "../services/filesystem/fileMetadataEvents";
import { listenForVaultPathMoves } from "../services/filesystem/vaultPathEvents";

function applyOpenPathChanges(pathRemaps: Record<string, string>) {
  flushActiveEditorPendingChanges();
  remapEditorDocumentPaths(pathRemaps);
  useAppStore.setState((current) =>
    buildTabPathRemapState(current, pathRemaps),
  );
  migrateDraftBackupKeys(pathRemaps);
}

interface UseKnowledgeBaseWatchOptions {
  rootFolderPath: string | null;
  onRescan?: () => void;
  onFileModified?: (path: string) => void;
  watchDirectory: (
    dirPath: string,
    callback: (event: DirectoryWatchEvent) => void,
  ) => Promise<(() => void) | null>;
  showNotification: (message: string, type: "success" | "error") => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

export function useKnowledgeBaseWatch(
  options: UseKnowledgeBaseWatchOptions,
): void {
  const {
    rootFolderPath,
    watchDirectory,
    showNotification,
    t,
    onFileModified,
    onRescan,
  } = options;

  useEffect(() => {
    if (!rootFolderPath) return;
    return listenForVaultPathMoves(rootFolderPath, (from, to) => {
      const state = useAppStore.getState();
      if (state.rootFolderPath !== rootFolderPath) return;
      const source = findFileInTree(state.files, from);
      if (!source) return;

      // 用操作窗口确认的路径迁移缓冲，目录监听只负责后续核对磁盘。
      const pathRemaps: Record<string, string> = {};
      for (const id of state.openTabs) {
        const next = remapPathBoundarySafe(id, from, to);
        if (next !== id) pathRemaps[id] = next;
      }
      if (Object.keys(pathRemaps).length) applyOpenPathChanges(pathRemaps);
      state.updateFileName(source.id, getPathBasename(to), to);
      if (getPathDirname(from) !== getPathDirname(to)) {
        const moved = findFileInTree(useAppStore.getState().files, to);
        if (moved) {
          state.removeFile(moved.id);
          state.addFile(moved);
        }
      }
    });
  }, [rootFolderPath]);

  useEffect(() => {
    if (!rootFolderPath) return;

    let disposed = false;
    let unwatch: (() => void) | null = null;
    const modifiedPaths = new Set<string>();
    let modifiedTimer: ReturnType<typeof setTimeout> | null = null;

    const setupWatcher = async () => {
      const watcher = await watchDirectory(rootFolderPath, (event) => {
        if (disposed) return;

        if (event.type === "error") {
          showNotification(t("notifications_watchDirectoryFailed"), "error");
          return;
        }

        if (event.type === "modified") {
          invalidateFileMetadata(event.paths);
          if (!onFileModified) return;
          event.paths.forEach((path) => modifiedPaths.add(path));
          // Let the document watcher apply the disk edit before rebuilding
          // backlinks/chunks. Coalesce bursts without postponing indefinitely.
          if (modifiedTimer === null) {
            modifiedTimer = setTimeout(() => {
              modifiedTimer = null;
              const paths = [...modifiedPaths];
              modifiedPaths.clear();
              if (!disposed) paths.forEach((path) => onFileModified(path));
            }, 80);
          }
          return;
        }
        const state = useAppStore.getState();
        const pathRemaps = detectOpenTabPathRemaps(
          state.files,
          event.tree,
          state.openTabs,
        );
        if (Object.keys(pathRemaps).length > 0) {
          remapHistory(pathRemaps, rootFolderPath);
          applyOpenPathChanges(pathRemaps);
        }

        const latestState = useAppStore.getState();
        const removedTabIds = collectRemovedOpenTabIds(
          latestState.files,
          event.tree,
          latestState.openTabs,
        ).filter((tabId) => {
          if (pathRemaps[tabId]) return false;
          if (!rootFolderPath) return true;
          const node = findFileInTree(latestState.files, tabId);
          const path = node?.path ?? tabId;
          const root = normalizeSlashes(rootFolderPath);
          const normalized = normalizeSlashes(path);
          return normalized === root || normalized.startsWith(`${root}/`);
        });

        const previousFiles = latestState.files;
        latestState.setFiles(event.tree);

        if (removedTabIds.length > 0) {
          const tabsWithUnsavedChanges: string[] = [];
          removedTabIds.forEach((tabId) => {
            const current = useAppStore.getState();
            if (current.hasUnsavedChanges(tabId)) {
              tabsWithUnsavedChanges.push(tabId);
              return;
            }
            current.closeTab(tabId);
          });

          if (tabsWithUnsavedChanges.length > 0) {
            showNotification(
              t("notifications_fileDeletedOnDiskUnsaved"),
              "error",
            );
          } else {
            showNotification(t("notifications_fileDeletedOnDisk"), "error");
          }
        }

        const afterClose = useAppStore.getState();
        afterClose.setFiles(
          preserveOpenTabNodes(
            afterClose.files,
            afterClose.openTabs,
            previousFiles,
          ),
        );
        if (event.rescan) onRescan?.();
      });

      if (disposed) {
        watcher?.();
        return;
      }

      unwatch = watcher;
    };

    void setupWatcher();

    return () => {
      disposed = true;
      if (modifiedTimer !== null) clearTimeout(modifiedTimer);
      modifiedPaths.clear();
      if (unwatch) {
        unwatch();
        unwatch = null;
      }
    };
  }, [
    rootFolderPath,
    showNotification,
    t,
    watchDirectory,
    onFileModified,
    onRescan,
  ]);
}
