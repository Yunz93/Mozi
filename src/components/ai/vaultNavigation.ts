import { useAppStore } from "../../store/appStore";
import { ViewMode, type FileNode } from "../../types";
import type { AskVaultCitation } from "../../types/vaultIndex";
import { citationEditorRange } from "../../services/vault/askVaultService";
import { captureDocumentSession } from "../../services/documents/sessionSnapshot";
import {
  flushActiveEditorPendingChanges,
  getActiveEditorSelection,
  getActiveEditorView,
  requestEditorRangeFocus,
} from "../../utils/editorSelectionBridge";
import { requestPreviewHeadingScroll } from "../../utils/previewNavigationBridge";
import { toForwardSlashes } from "../../utils/pathHelpers";
import { pathMatchesAnyGlob } from "../../utils/pathGlob";

export interface VaultFiles {
  onOpenFile: (file: FileNode) => Promise<void> | void;
  readFile: (file: FileNode) => Promise<string>;
}

export function noteFile(path: string): FileNode {
  return {
    id: path,
    path,
    name: path.split(/[/\\]/).pop() || path,
    type: "file",
  };
}

export function captureOrigin(reading = false) {
  flushActiveEditorPendingChanges();
  const state = useAppStore.getState();
  const path = state.currentFilePath;
  if (!path || state.activeTabId !== path || !/\.(md|markdown)$/i.test(path))
    return;
  const view = getActiveEditorView();
  const selection = getActiveEditorSelection();
  const range =
    !reading &&
    state.viewMode !== ViewMode.PREVIEW &&
    selection?.tabId === path &&
    view
      ? {
          anchor: view.state.selection.main.anchor,
          head: view.state.selection.main.head,
          scrollTop: view.scrollDOM.scrollTop,
        }
      : undefined;
  return {
    path,
    root: state.rootFolderPath,
    content: state.fileContents[path],
    range,
  };
}
export type VaultOrigin = ReturnType<typeof captureOrigin>;

export function activeNote(path: string, root: string | null) {
  const state = useAppStore.getState();
  return state.activeTabId === path && state.rootFolderPath === root;
}

export async function jumpToSource(
  citation: AskVaultCitation,
  files: VaultFiles,
  current: () => boolean,
) {
  const { rootFolderPath: root, settings } = useAppStore.getState();
  const file = noteFile(citation.path);
  if (
    !root ||
    !toForwardSlashes(file.path).startsWith(
      toForwardSlashes(root).replace(/\/+$/, "") + "/",
    ) ||
    toForwardSlashes(file.path).split("/").includes("..") ||
    pathMatchesAnyGlob(file.path, settings.indexExcludeGlobs, root)
  )
    return false;
  await files.onOpenFile(file);
  if (!current() || !activeNote(file.path, root)) return true;
  const buffered =
    useAppStore.getState().fileContents[file.path] ??
    (await files.readFile(file));
  if (!current() || !activeNote(file.path, root)) return true;
  const state = useAppStore.getState();
  const content = state.fileContents[file.path] ?? buffered;
  const range = citationEditorRange(
    content,
    citation.startLine,
    citation.endLine,
  );
  const excerpt = citation.snippet.trim().replace(/\r\n/g, "\n");
  if (
    excerpt &&
    !content
      .slice(range.start, range.end)
      .replace(/\r\n/g, "\n")
      .includes(excerpt)
  ) {
    const pos = content.indexOf(excerpt);
    if (pos < 0 || pos !== content.lastIndexOf(excerpt)) return false;
    range.start = pos;
    range.end = pos + excerpt.length;
  }
  if (state.viewMode === ViewMode.PREVIEW) {
    if (citation.headingAnchor)
      requestPreviewHeadingScroll(file.path, citation.headingAnchor);
  } else
    requestEditorRangeFocus(file.path, range.start, range.end, {
      alignTopRatio: 0.25,
    });
  return true;
}

// 始终使用提问时的目标。引用跳转产生的选区不能成为替换范围。
export function previewInsertion(
  origin: NonNullable<VaultOrigin>,
  markdown: string,
  replace: boolean,
) {
  flushActiveEditorPendingChanges();
  const state = useAppStore.getState();
  const source = captureDocumentSession(state);
  const previous = state.fileContents[origin.path];
  if (
    !source ||
    source.documentId !== origin.path ||
    source.vaultRoot !== origin.root ||
    previous === undefined ||
    previous !== origin.content ||
    state.viewMode === ViewMode.PREVIEW
  )
    return false;
  const { range } = origin;
  const end = range
    ? Math.max(range.anchor, range.head)
    : previous.trimEnd().length;
  const from = replace && range ? Math.min(range.anchor, range.head) : end;
  const to = range ? end : previous.length;
  const insert = replace ? markdown.trim() : "\n\n" + markdown.trim() + "\n";
  state.setPendingAiResult({
    fileId: origin.path,
    source,
    previousContent: previous,
    newContent: previous.slice(0, from) + insert + previous.slice(to),
    insertion: { from, to, insert },
  });
  return true;
}
