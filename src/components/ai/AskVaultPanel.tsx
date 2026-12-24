import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  History,
  Lightbulb,
  Plus,
  X,
} from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { useI18n } from "../../hooks/useI18n";
import {
  loadAskVaultHistory,
  type AskVaultHistoryItem,
} from "../../services/vault/askVaultService";
import { isFollowUpQuestion } from "../../services/vault/retrieveService";
import { hydrateSensitiveSettingsIntoStore } from "../../services/secureSettingsService";
import { isImeComposingEvent } from "../../utils/imeKeyboard";
import { AppSelect } from "../ui/AppSelect";
import { LAYOUT, clamp, getStoredPanelWidth } from "../../config/layout";
import {
  emptyTask,
  useSourceOpener,
  useVaultWorkspace,
  type VaultTask,
} from "./VaultWorkspace";
import { captureOrigin, type VaultFiles } from "./vaultNavigation";
import { Evidence, VaultAnswer, VaultStatus } from "./VaultResults";
import { hostName, useVaultQuery } from "./useVaultQuery";

import { WritingPanel, type WritingIntent } from "./WritingPanel";
import type { Analyze } from "./writing";
interface AskVaultPanelProps extends VaultFiles {
  analyze?: Analyze;
  requestFull?: boolean;
  consumeFull?: () => void;
  open: boolean;
  onClose: () => void;
}
function formatHistoryTime(at: number, language: string): string {
  try {
    return new Date(at).toLocaleString(language === "en" ? "en-US" : "zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export const AskVaultPanel: React.FC<AskVaultPanelProps> = ({
  open,
  onClose,
  analyze,
  requestFull,
  consumeFull,
  onOpenFile,
  readFile,
}) => {
  const { t, language } = useI18n();
  const settings = useAppStore((s) => s.settings);
  const rootFolderPath = useAppStore((s) => s.rootFolderPath);

  const path = useAppStore((s) => s.currentFilePath);
  const [writing, setWriting] = useState(!!analyze && !rootFolderPath);
  const [intent, setIntent] = useState<WritingIntent>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const showAsk = !writing;
  useLayoutEffect(() => {
    if (!analyze || !open || !requestFull) return;
    setWriting(true);
    setHistoryOpen(false);
    setIntent({ mode: "full" });
    consumeFull?.();
  }, [analyze, open, requestFull, consumeFull]);
  const workspace = useVaultWorkspace();
  const files = { onOpenFile, readFile };
  const openSource = useSourceOpener(files);
  const [history, setHistory] = useState<AskVaultHistoryItem[]>([]);
  const [menu, setMenu] = useState(false);
  const [task, setTask] = useState<VaultTask>(emptyTask);
  const [saved, setSaved] = useState<VaultTask>();
  const [pending, setPending] = useState<VaultTask>();
  const [independent, setIndependent] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const launch = useRef<HTMLElement | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number>();
  const { draft, turns, scope, origin } = task;
  const last = turns.at(-1);
  const setActiveTurn = workspace?.setActiveTurn;
  useLayoutEffect(() => setActiveTurn?.(turns[0]?.id), [setActiveTurn, turns]);
  const previous =
    !independent && draft.trim() && isFollowUpQuestion(draft.trim())
      ? last?.question
      : undefined;
  const start = useRef(task.origin);
  const [nextDraft, setNextDraft] = useState("");
  const nextDraftRef = useRef("");
  const clearNext = () => {
    nextDraftRef.current = "";
    setNextDraft("");
  };
  const addHistory = useCallback((item: AskVaultHistoryItem) => {
    setHistory((list) =>
      [item, ...list.filter((i) => i.id !== item.id)].slice(0, 50),
    );
  }, []);
  const q = useVaultQuery({
    files,
    question: draft,
    scope,
    previous,
    mode: task.mode,
    exclude: origin?.path,
    seed: task.selection,
    onAnswer: (item) => {
      const next = nextDraftRef.current;
      clearNext();
      setTask((current) => ({
        ...current,
        origin: current.origin ?? start.current,
        turns: [...current.turns, item],
        draft: next,
        selection: undefined,
      }));
      setIndependent(false);
      addHistory(item);
    },
  });
  const update = (patch: Partial<VaultTask>) =>
    setTask((old) => ({ ...old, selection: undefined, ...patch }));
  const generating = q.phase === "generate";
  const displayedDraft = generating ? nextDraft : draft;
  useLayoutEffect(() => {
    if (!generating && nextDraftRef.current) {
      const text = nextDraftRef.current;
      clearNext();
      setTask((old) => ({ ...old, draft: text, selection: undefined }));
    }
  }, [generating]);
  const run = (action: "lookup" | "ask") => {
    setMenu(false);
    if (q.phase || q.confirm) return;
    if (!q.hits) start.current = origin ?? workspace?.back ?? captureOrigin();
    void q.submit(action);
  };
  const install = (next: VaultTask) => {
    clearNext();
    q.reset();
    setTask(next);
    setHistoryOpen(false);
    setPending(undefined);
    setIndependent(false);
    setMenu(false);
    input.current?.focus();
  };
  const switchTask = (next: VaultTask) => {
    if (
      next.turns.length &&
      turns.some((turn) => turn.id === next.turns[0].id)
    ) {
      setHistoryOpen(false);
      input.current?.focus();
      return;
    }
    if (draft.trim() || q.phase) {
      setPending(next);
      return;
    }
    install(next);
  };
  const incoming = workspace?.incoming;
  useLayoutEffect(() => {
    if (!incoming || !open) return;
    setWriting(false);
  }, [open, incoming]);
  useLayoutEffect(() => {
    if (!incoming || !open) return;
    switchTask(incoming);
    workspace?.received();
  });

  useLayoutEffect(() => {
    setTask(emptyTask());
    setHistory([]);
    setSaved(undefined);
    setPending(undefined);
    setHistoryOpen(false);
    setIndependent(false);
    setMenu(false);
  }, [rootFolderPath]);
  const latest = workspace?.latest;
  useEffect(() => {
    if (latest) addHistory(latest);
  }, [latest, addHistory]);
  useEffect(() => {
    if (!open) return;
    void hydrateSensitiveSettingsIntoStore().catch(() => {});
    if (!rootFolderPath) return;
    let stale = false;
    void loadAskVaultHistory(rootFolderPath)
      .then((items) => {
        if (!stale)
          setHistory((current) =>
            [
              ...current,
              ...items.filter((item) => !current.some((i) => i.id === item.id)),
            ].slice(0, 50),
          );
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [open, rootFolderPath]);

  const panelRef = useRef<HTMLElement | null>(null);
  const submitRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !submitRef.current?.contains(event.target)
      )
        setMenu(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [menu]);
  const [width, setWidth] = useState(() =>
    getStoredPanelWidth(
      LAYOUT.STORAGE_KEYS.ASK_VAULT_WIDTH,
      LAYOUT.ASK_VAULT.DEFAULT_WIDTH,
      LAYOUT.ASK_VAULT.MIN_WIDTH,
      LAYOUT.ASK_VAULT.MAX_WIDTH,
    ),
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(
      LAYOUT.STORAGE_KEYS.ASK_VAULT_WIDTH,
      String(width),
    );
  }, [width]);

  const handleResizeStart = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (window.innerWidth < 768) return;
      event.preventDefault();

      const handlePointerMove = (moveEvent: MouseEvent) => {
        const panelRect = panelRef.current?.getBoundingClientRect();
        const nextWidth =
          (panelRect?.right ?? window.innerWidth) - moveEvent.clientX;
        setWidth(
          clamp(
            nextWidth,
            LAYOUT.ASK_VAULT.MIN_WIDTH,
            LAYOUT.ASK_VAULT.MAX_WIDTH,
          ),
        );
      };

      const handlePointerUp = () => {
        document.removeEventListener("mousemove", handlePointerMove);
        document.removeEventListener("mouseup", handlePointerUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", handlePointerMove);
      document.addEventListener("mouseup", handlePointerUp);
    },
    [],
  );

  useLayoutEffect(() => {
    if (!open) {
      setMenu(false);
      setHistoryOpen(false);
      return;
    }
    launch.current = document.activeElement as HTMLElement;
  }, [open]);
  useLayoutEffect(() => {
    if (open && showAsk && !historyOpen)
      input.current?.focus({ preventScroll: true });
  }, [open, showAsk, historyOpen]);
  useLayoutEffect(() => {
    if (!open) return;
    const parent = panelRef.current?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return;
    const measure = () => setAvailableWidth(parent.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [open]);
  // 优先缩窄助手。只有两栏的最小宽度也放不下时才覆盖正文。
  const room = (availableWidth ?? Infinity) - LAYOUT.WORKSPACE.SINGLE_VIEW_MIN;
  const overlay = room < LAYOUT.ASK_VAULT.MIN_WIDTH;
  const displayWidth = overlay ? width : Math.min(width, room);
  useLayoutEffect(() => {
    if (!input.current || !open) return;
    input.current.style.height = "auto";
    input.current.style.height = input.current.scrollHeight + "px";
  }, [displayedDraft, open, historyOpen, showAsk]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const target =
      q.phase || q.error
        ? null
        : q.hits
          ? el.querySelector<HTMLElement>(".xz-evidence")
          : el.querySelector<HTMLElement>(".xz-answer:last-of-type");
    if (target) el.scrollTop = Math.max(0, target.offsetTop - 12);
    else if (q.phase || q.error) el.scrollTop = el.scrollHeight;
  }, [turns.length, q.hits, q.confirm, q.phase, q.error]);
  const close = () => {
    if (
      panelRef.current?.contains(document.activeElement) &&
      launch.current?.isConnected
    )
      launch.current.focus({ preventScroll: true });
    onClose();
  };
  const disabled = !!q.blocked || !draft.trim() || !!pending || !!q.confirm;
  return (
    <aside
      ref={panelRef}
      hidden={!open}
      className={
        "ask-vault-module xz ui-scaled" + (overlay ? " xz-overlay" : "")
      }
      style={{ width: displayWidth }}
      aria-label={t("askVault_title")}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || isImeComposingEvent(event)) return;
        event.preventDefault();
        event.stopPropagation();
        if (writing) close();
        else if (menu) setMenu(false);
        else if (pending) setPending(undefined);
        else if (historyOpen) setHistoryOpen(false);
        else if (q.confirm) q.cancel();
        else if (q.hits) q.dismiss();
        else close();
      }}
    >
      <div
        className="ask-vault-resize-handle"
        role="separator"
        aria-label={t("askVault_resize")}
        aria-orientation="vertical"
        onMouseDown={handleResizeStart}
      />
      <header className="xw-header">
        {historyOpen ? (
          <>
            <button
              title={t("xz_back")}
              aria-label={t("xz_back")}
              onClick={() => {
                setHistoryOpen(false);
              }}
            >
              <ArrowLeft size={16} />
            </button>
            <strong>{t("askVault_history")}</strong>
          </>
        ) : (
          <>
            <div className="xw-tabs">
              <button
                className="xw-tab"
                aria-pressed={!writing}
                onClick={() => setWriting(false)}
              >
                {t("writing_ask")}
              </button>
              {analyze && (
                <button
                  className="xw-tab"
                  aria-pressed={writing}
                  onClick={() => setWriting(true)}
                >
                  {t("writing_tab")}
                </button>
              )}
            </div>
            {!writing && (
              <div className="xw-tools">
                <button
                  aria-label={t("xz_new")}
                  title={t("xz_new")}
                  onClick={() => switchTask(emptyTask())}
                >
                  <Plus size={17} />
                </button>
                <button
                  title={t("askVault_history")}
                  aria-label={t("askVault_history")}
                  onClick={() => setHistoryOpen(true)}
                >
                  <History size={16} />
                </button>
              </div>
            )}
          </>
        )}
        <button
          aria-label={t("common_close")}
          title={t("common_close")}
          onClick={close}
        >
          <X size={17} />
        </button>
      </header>

      {analyze && (
        <WritingPanel
          analyze={analyze}
          visible={open && writing}
          files={files}
          recipient={q.recipient}
          ready={q.aiReady}
          intent={intent}
          received={() => setIntent(undefined)}
          ask={() => {
            setWriting(false);
            setHistoryOpen(false);
          }}
        />
      )}
      <div className="xw-ask" hidden={!showAsk}>
        {pending ? (
          <div className="xz-prompt">
            {t(q.phase ? "xz_busy" : "xz_unsent")}
            <div className="xz-row">
              <button onClick={() => setPending(undefined)}>
                {t("xz_keep")}
              </button>
              <button
                onClick={() => {
                  setSaved(
                    nextDraft
                      ? { ...task, draft: nextDraft, selection: undefined }
                      : task,
                  );
                  install(pending);
                }}
              >
                {t(q.phase ? "xz_stopSwitch" : "xz_switch")}
              </button>
            </div>
          </div>
        ) : saved ? (
          <button
            className="xz-back"
            onClick={() => {
              const next = saved;
              if (!draft.trim() && !q.phase) setSaved(undefined);
              switchTask(next);
            }}
          >
            {t("xz_resume")}
          </button>
        ) : null}
        {historyOpen && (
          <div className="xz-scroll">
            {!history.length && t("askVault_historyEmpty")}
            {history.map((item) => (
              <button
                key={item.id}
                className="xz-history"
                onClick={() =>
                  switchTask({
                    ...emptyTask(),
                    origin: workspace?.back ?? captureOrigin(),
                    turns: [item],
                  })
                }
              >
                <strong>{item.question}</strong>
                <span>
                  {formatHistoryTime(item.at, language)} ·{" "}
                  {t("askVault_historyCitations", {
                    count: item.answer.citations.length,
                  })}
                </span>
              </button>
            ))}
          </div>
        )}
        <div ref={scroll} hidden={historyOpen} className="xz-scroll">
          {!turns.length &&
            !draft.trim() &&
            !q.hits &&
            !q.phase &&
            !q.error &&
            !q.blocked && (
              <div className="xz-empty">
                <Lightbulb size={26} strokeWidth={1.5} />
                <p className="xw-hint">
                  {t(q.aiReady ? "writing_helpAsk" : "writing_helpLookup")}
                </p>

                <button
                  onClick={() => {
                    update({ draft: t("xz_example") });
                    input.current?.focus();
                  }}
                >
                  {t("xz_example")}
                </button>
              </div>
            )}
          {turns.map((item) => (
            <VaultAnswer
              key={item.id}
              item={item}
              origin={origin}
              open={(c) => void openSource(c, origin)}
            />
          ))}
          {generating && <p className="xz-question">{draft}</p>}
          {!generating && task.selection && (
            <p className="xz-question">{task.selection.query}</p>
          )}
          <VaultStatus query={q} keyword={() => update({ mode: "keyword" })} />
          <Evidence
            query={q}
            cite={
              analyze
                ? (reference) => {
                    setIntent({ mode: "write", reference });
                    setWriting(true);
                  }
                : undefined
            }
            open={(c) => void openSource(c, origin ?? start.current)}
            question={draft}
            previous={previous}
          />
        </div>
        <footer hidden={historyOpen}>
          {previous && !generating && (
            <button
              className="xz-follow"
              title={t("askVault_followUpHint")}
              onClick={() => setIndependent(true)}
            >
              {t("xz_previous", { question: previous })}
              <X size={13} />
            </button>
          )}
          <div className="xz-composer">
            <textarea
              ref={input}
              rows={2}
              value={displayedDraft}
              placeholder={t(
                last || generating ? "xz_follow" : "xz_placeholder",
              )}
              aria-label={t("xz_placeholder")}
              onChange={(event) => {
                if (generating) {
                  nextDraftRef.current = event.target.value;
                  setNextDraft(event.target.value);
                } else update({ draft: event.target.value });
              }}
              onKeyDown={(event) => {
                if (isImeComposingEvent(event)) return;
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  if (!disabled && !event.repeat)
                    run(q.aiReady ? "ask" : "lookup");
                }
              }}
            />
            <div className="xz-row">
              <AppSelect
                className="xz-scope"
                value={scope}
                aria-label={t("askVault_scope")}
                options={[
                  { value: "vault", label: t("askVault_scopeVault") },
                  ...(scope === "others"
                    ? [{ value: "others", label: t("xz_others") }]
                    : []),
                  {
                    value: "folder",
                    label: t("askVault_scopeFolder"),
                    disabled: !path,
                  },
                  {
                    value: "files",
                    label: t("askVault_scopeCurrent"),
                    disabled: !path,
                  },
                ]}
                onChange={(value) =>
                  update({ scope: value as VaultTask["scope"] })
                }
              />
              <div ref={submitRef} className="xz-submit">
                <button
                  className="xz-primary"
                  disabled={disabled || !!q.phase}
                  aria-label={t(
                    q.phase === "retrieve"
                      ? "askVault_retrieving"
                      : q.phase
                        ? "askVault_asking"
                        : q.aiReady
                          ? "askVault_ask"
                          : "askVault_retrieve",
                  )}
                  onClick={() => run(q.aiReady ? "ask" : "lookup")}
                >
                  {q.phase ? (
                    t(
                      q.phase === "retrieve"
                        ? "askVault_retrieving"
                        : "askVault_asking",
                    )
                  ) : !q.aiReady ? (
                    t("xz_lookup")
                  ) : q.hits ? (
                    t("xz_use", { count: q.hits.length })
                  ) : (
                    <>
                      <ArrowUp size={15} />
                      {t("xz_send")}
                    </>
                  )}
                </button>
                {q.aiReady && (
                  <button
                    className="xz-primary"
                    aria-expanded={menu}
                    aria-label={t("xz_options")}
                    disabled={!!q.phase || q.confirm}
                    title={t("xz_sourcesOnly")}
                    onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      setMenu(!menu);
                    }}
                  >
                    <ChevronDown size={14} />
                  </button>
                )}
                {menu && (
                  <div className="xz-menu">
                    <button
                      disabled={disabled}
                      aria-label={t("askVault_retrieve")}
                      onClick={() => run("lookup")}
                    >
                      {t("xz_sourcesOnly")}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
          <div className="xz-notice">
            {q.remote && (
              <div title={t("askVault_embeddingNotice")}>
                {t("xz_remoteHint", {
                  host: hostName(settings.embeddingApiBaseUrl),
                })}
              </div>
            )}
            {q.aiReady ? (
              <span
                title={t("askVault_generationNotice", {
                  provider: q.recipient,
                })}
              >
                {t("xz_to", { provider: q.recipient })}
              </span>
            ) : (
              <button
                onClick={() =>
                  useAppStore.getState().setSettingsOpen(true, "ai")
                }
              >
                {t("askVault_openAiSettings")}
              </button>
            )}
          </div>
        </footer>
      </div>
    </aside>
  );
};
