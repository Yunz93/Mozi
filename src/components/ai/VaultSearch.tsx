import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Lightbulb, ArrowRight } from "lucide-react";
import { useAppStore } from "../../store/appStore";
import { useI18n } from "../../hooks/useI18n";
import type { SearchMode } from "../../types/vaultIndex";
import type { AskVaultHistoryItem } from "../../services/vault/askVaultService";
import { useVaultWorkspace } from "./VaultWorkspace";
import { captureOrigin, type VaultOrigin } from "./vaultNavigation";
import { useVaultQuery } from "./useVaultQuery";
import { VaultAnswer, VaultStatus, Evidence } from "./VaultResults";

export function VaultSearch({
  question,
  mode,
  onClose,
}: {
  question: string;
  mode: SearchMode;
  onClose: () => void;
}) {
  const workspace = useVaultWorkspace();
  const root = useAppStore((s) => s.rootFolderPath);
  if (!workspace || !root || !question.trim()) return null;
  return (
    <SearchAnswer
      key={JSON.stringify([root, question.trim(), mode])}
      question={question.trim()}
      mode={mode}
      workspace={workspace}
      onClose={onClose}
    />
  );
}

function SearchAnswer({
  question,
  mode,
  workspace,
  onClose,
}: {
  question: string;
  mode: SearchMode;
  workspace: NonNullable<ReturnType<typeof useVaultWorkspace>>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [answer, setAnswer] = useState<AskVaultHistoryItem>();
  const [collapsed, setCollapsed] = useState(false);

  const [keyword, setKeyword] = useState(false);
  const origin = useRef<VaultOrigin>(undefined);
  const q = useVaultQuery({
    files: workspace.files,
    question,
    scope: "vault",
    mode: keyword ? "keyword" : mode,
    onAnswer: (item) => {
      setAnswer(item);
      setCollapsed(false);
    },
  });
  const container = useRef<HTMLDivElement>(null);
  // 回答展开时保持已滚出助手区域的第一条可见结果位置。
  useLayoutEffect(() => {
    const box = container.current;
    const scroller = box?.parentElement;
    if (!scroller || !box || typeof ResizeObserver === "undefined") return;
    let height = box.offsetHeight;
    const observer = new ResizeObserver(() => {
      const next = box.offsetHeight;
      if (scroller.scrollTop > height) scroller.scrollTop += next - height;
      height = next;
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);
  const open = (citation: Parameters<typeof workspace.openSource>[0]) => {
    void workspace.openSource(citation, origin.current);
    if (window.innerWidth < 768) onClose();
  };
  const run = (action: "ask" | "lookup") => {
    if (!q.hits) origin.current = captureOrigin();
    void q.submit(action);
  };
  const transfer = () => {
    if (!answer) return;

    workspace.transfer({
      draft: "",
      mode: q.actualMode,
      scope: "vault",
      origin: origin.current,
      turns: [answer],
    });
  };
  const viewing =
    answer && workspace.activeTurn === answer.id && workspace.panelOpen;
  return (
    <div
      className="xz xz-search"
      ref={container}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        if (q.confirm) q.cancel();
        else if (q.hits) q.dismiss();
        else if (answer) setCollapsed(true);
        e.stopPropagation();
      }}
    >
      {answer ? (
        viewing ? (
          <button onClick={transfer}>
            <Lightbulb size={15} />
            {t("xz_view")}
          </button>
        ) : (
          <>
            <button
              className="xz-heading"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
            >
              <Lightbulb size={15} />
              {t(collapsed ? "xz_openAnswer" : "xz_short")}
              {collapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>
            {!collapsed && (
              <>
                <VaultAnswer item={answer} compact open={open} />
                <button onClick={transfer}>
                  {t("xz_continue")}
                  <ArrowRight size={14} />
                </button>
              </>
            )}
          </>
        )
      ) : (
        <>
          {!q.phase && !q.confirm && (
            <div className="xz-row">
              <button
                className="xz-heading"
                disabled={!!q.blocked}
                onClick={() => run(q.aiReady ? "ask" : "lookup")}
              >
                <Lightbulb size={15} />
                {t(
                  !q.aiReady ? "xz_sourcesOnly" : q.hits ? "xz_use" : "xz_ask",
                  { count: q.hits?.length ?? 0 },
                )}
              </button>
              {q.aiReady && (
                <button
                  aria-label={t("xz_evidence")}
                  title={t("xz_evidence")}
                  disabled={!!q.blocked}
                  aria-expanded={!!q.hits}
                  onClick={() => (q.hits ? q.dismiss() : run("lookup"))}
                >
                  {q.hits ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>
              )}
            </div>
          )}
          {q.aiReady && !q.phase && !q.confirm && (
            <div
              className="xz-notice"
              title={t("askVault_generationNotice", { provider: q.recipient })}
            >
              {t("xz_to", { provider: q.recipient })}
            </div>
          )}
          <VaultStatus query={q} keyword={() => setKeyword(true)} />
          <Evidence query={q} question={question} open={open} />
        </>
      )}
    </div>
  );
}
