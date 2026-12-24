import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import type {
  AskVaultCitation,
  RetrieveHit,
  SearchMode,
} from "../../types/vaultIndex";
import type { AskVaultHistoryItem } from "../../services/vault/askVaultService";
import { useI18n } from "../../hooks/useI18n";
import {
  getActiveEditorView,
  requestEditorRangeFocus,
} from "../../utils/editorSelectionBridge";
import {
  captureOrigin,
  activeNote,
  jumpToSource,
  noteFile,
  type VaultFiles,
  type VaultOrigin,
} from "./vaultNavigation";

export type VaultTask = {
  draft: string;
  turns: AskVaultHistoryItem[];
  origin?: VaultOrigin;
  mode?: SearchMode;
  scope: "vault" | "files" | "folder" | "others";
  selection?: { query: string; hits: RetrieveHit[]; key: string };
};
export const emptyTask = (): VaultTask => ({
  draft: "",
  turns: [],
  scope: "vault",
});

function useSourceNavigation(files: VaultFiles) {
  const root = useAppStore((s) => s.rootFolderPath);
  const { t } = useI18n();
  const sequence = useRef(0);
  const [back, setBack] = useState<VaultOrigin>();
  const cancelJump = useCallback(() => {
    sequence.current++;
  }, []);
  useLayoutEffect(() => {
    setBack(undefined);
    return cancelJump;
  }, [root, cancelJump]);
  const stale = () =>
    useAppStore.getState().showNotification(t("askVault_sourcesStale"), "info");
  const openSource = async (
    citation: AskVaultCitation,
    origin?: VaultOrigin,
  ) => {
    const start = origin ?? back ?? captureOrigin();
    const id = ++sequence.current;
    const valid = () =>
      id === sequence.current && useAppStore.getState().rootFolderPath === root;
    try {
      const ok = await jumpToSource(citation, files, valid);
      if (!valid()) return;
      if (start && activeNote(citation.path, root)) setBack(start);
      if (!ok) stale();
    } catch {
      if (valid()) stale();
    }
  };
  const goBack = async () => {
    if (!back || back.root !== root) return;
    const id = ++sequence.current;
    try {
      if (!activeNote(back.path, root))
        await files.onOpenFile(noteFile(back.path));
      if (id !== sequence.current || !activeNote(back.path, root)) return;
      setBack(undefined);
      if (
        back.range &&
        back.content === useAppStore.getState().fileContents[back.path]
      ) {
        const { anchor, head, scrollTop } = back.range;
        requestEditorRangeFocus(back.path, anchor, head);
        const view = getActiveEditorView();
        if (view && activeNote(back.path, root))
          view.scrollDOM.scrollTop = scrollTop;
      }
    } catch {
      stale();
    }
  };
  return { openSource, back, goBack, clearBack: () => setBack(undefined) };
}

type Workspace = ReturnType<typeof useSourceNavigation> & {
  transfer: (task: VaultTask) => void;
  incoming?: VaultTask;
  received: () => void;
  confirmed: Set<string>;
  files: VaultFiles;
  panelOpen: boolean;
  activeTurn?: string;
  setActiveTurn: (id?: string) => void;
  saved: (item: AskVaultHistoryItem) => void;
  latest?: AskVaultHistoryItem;
};
export const VaultContext = createContext<Workspace | null>(null);
export const useVaultWorkspace = () => useContext(VaultContext);

export function VaultWorkspace({
  children,
  reveal,
  panelOpen,
  ...files
}: VaultFiles & {
  children: ReactNode;
  reveal: () => void;
  panelOpen: boolean;
}) {
  const nav = useSourceNavigation(files);
  const [activeTurn, setActiveTurn] = useState<string>();
  const [incoming, setIncoming] = useState<VaultTask>();
  const [recent, setRecent] = useState<{
    root: string | null;
    item: AskVaultHistoryItem;
  }>();
  const confirmed = useRef(new Set<string>()).current;
  const root = useAppStore((s) => s.rootFolderPath);
  const { t } = useI18n();
  const received = useCallback(() => setIncoming(undefined), []);
  useLayoutEffect(() => {
    received();
    setActiveTurn(undefined);
    setRecent(undefined);
  }, [root, received]);
  const latest = recent?.root === root ? recent.item : undefined;
  const saved = (item: AskVaultHistoryItem) => setRecent({ root, item });
  return (
    <VaultContext.Provider
      value={{
        ...nav,
        files,
        confirmed,
        incoming,
        received,
        panelOpen,
        latest,
        saved,
        activeTurn,
        setActiveTurn,
        transfer: (task) => {
          setIncoming(task);
          reveal();
        },
      }}
    >
      {children}
      {nav.back && (
        <div className="xz-return">
          <button type="button" onClick={nav.goBack}>
            {t("xz_return")} · {noteFile(nav.back.path).name}
          </button>
          <button
            type="button"
            aria-label={t("common_close")}
            onClick={nav.clearBack}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </VaultContext.Provider>
  );
}

export function useSourceOpener(files: VaultFiles) {
  const workspace = useVaultWorkspace();
  const fallback = useSourceNavigation(files);
  return workspace?.openSource ?? fallback.openSource;
}
