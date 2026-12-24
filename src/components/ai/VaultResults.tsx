import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Copy, FileText, Plus } from "lucide-react";
import { useI18n } from "../../hooks/useI18n";
import { useAppStore } from "../../store/appStore";
import { ViewMode } from "../../types";
import type { AskVaultCitation, RetrieveHit } from "../../types/vaultIndex";
import {
  hitsToPreviewItems,
  safeSourceName,
  type AskVaultHistoryItem,
} from "../../services/vault/askVaultService";
import { requestVaultLinkIndexRebuild } from "../../services/vault/linkIndexEvents";
import { renderMarkdown } from "../../utils/markdown";
import { renderAskVaultAnswerHtml } from "../../utils/askVaultAnswerCitations";
import {
  noteFile,
  previewInsertion,
  type VaultOrigin,
} from "./vaultNavigation";
import type { VaultQuery } from "./useVaultQuery";

type OpenSource = (citation: AskVaultCitation) => void;
export function VaultStatus({
  query: q,
  keyword,
}: {
  query: VaultQuery;
  keyword: () => void;
}) {
  const { t } = useI18n();
  const settings = useAppStore((s) => s.setSettingsOpen);
  return (
    <div role="status" className="xz-status">
      {q.phase ? (
        <>
          {t(
            q.phase === "retrieve" ? "askVault_retrieving" : "askVault_asking",
          )}{" "}
          <button onClick={q.stop}>{t("xz_stop")}</button>
        </>
      ) : (
        q.blocked || q.error || (q.fallback ? t("xz_fallback") : "")
      )}
      {q.emptyIndex && (
        <button
          onClick={() =>
            void requestVaultLinkIndexRebuild().catch(() =>
              settings(true, "index"),
            )
          }
        >
          {t("askVault_rebuildIndex")}
        </button>
      )}
      {q.semanticBlocked && (
        <button onClick={keyword}>{t("xz_keyword")}</button>
      )}
    </div>
  );
}

export function Evidence({
  query: q,
  open,
  cite,
  question,
  previous,
}: {
  query: VaultQuery;
  open: OpenSource;
  cite?: (hit: RetrieveHit) => void;
  question: string;
  previous?: string;
}) {
  const { t } = useI18n();
  const settings = useAppStore((s) => s.setSettingsOpen);
  if (!q.hits?.length || q.phase) return null;
  const items = hitsToPreviewItems(q.hits);
  return (
    <section className="xz-evidence">
      <div className="xz-row">
        <span>{t("askVault_sourceCount", { count: items.length })}</span>
        <button onClick={q.dismiss} aria-label={t("common_close")}>
          ×
        </button>
      </div>
      {q.confirm && (
        <p>
          {t("askVault_generationNotice", { provider: q.recipient })}{" "}
          {previous && t("xz_previous", { question: previous })}{" "}
          <strong>{question}</strong>
        </p>
      )}
      {items.map((item, i) => (
        <div key={item.index} className="xz-source">
          <button className="ask-vault-source-item" onClick={() => open(item)}>
            <strong>
              [{item.index}] {safeSourceName(item.relPath, item.path)}
            </strong>
            <span>
              {item.titlePath.join(" › ")} · L{item.startLine}–{item.endLine}
            </span>
            <span className="xz-clamp">{item.snippet}</span>
          </button>
          {cite && (
            <button onClick={() => cite(q.hits![i])}>{t("writing_use")}</button>
          )}
          <details>
            <summary>{t("xz_excerpt")}</summary>
            {q.hits![i].chunk.text}
          </details>
        </div>
      ))}
      {q.confirm ? (
        <div className="xz-row">
          <button
            className="xz-primary"
            disabled={!!q.blocked}
            onClick={() => void q.submit("confirm")}
          >
            {t("xz_confirm")}
          </button>
          <button onClick={q.cancel}>{t("common_cancel")}</button>
        </div>
      ) : !q.aiReady ? (
        <button onClick={() => settings(true, "ai")}>
          {t("askVault_openAiSettings")}
        </button>
      ) : null}
    </section>
  );
}

export function VaultAnswer({
  item,
  open,
  origin,
  compact = false,
}: {
  item: AskVaultHistoryItem;
  open: OpenSource;
  origin?: VaultOrigin;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const { answerMarkdown, citations } = item.answer;
  const [expanded, setExpanded] = useState(false);
  const [insert, setInsert] = useState(false);
  const [stale, setStale] = useState(false);
  const path = useAppStore((s) => s.currentFilePath);
  const view = useAppStore((s) => s.viewMode);
  const notify = useAppStore((s) => s.showNotification);
  const settings = useAppStore((s) => s.settings);
  const html = useMemo(
    () =>
      renderAskVaultAnswerHtml(answerMarkdown, (md) =>
        renderMarkdown(md, {
          themeMode: settings.themeMode,
          markdownStylePreset: settings.markdownStylePreset,
        }),
      ),
    [answerMarkdown, settings.themeMode, settings.markdownStylePreset],
  );
  const body = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const el = body.current;
    if (!compact || !el || expanded) return;
    const measure = () => setOverflow(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [compact, html, expanded]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answerMarkdown);
      notify(t("editor_copiedCode"), "success");
    } catch {
      notify(t("editor_copyFailed"), "error");
    }
  };
  const apply = (replace: boolean) => {
    if (!origin || !previewInsertion(origin, answerMarkdown, replace)) {
      setStale(true);
      return;
    }
    setInsert(false);
  };
  const range = origin?.range;
  const selected = range && range.anchor !== range.head;
  return (
    <article className="xz-answer">
      {!compact && <div className="xz-question">{item.question}</div>}
      {citations.length ? (
        <div
          ref={body}
          className={
            "markdown-body xz-markdown" +
            (compact && !expanded ? " xz-clamp" : "")
          }
          dangerouslySetInnerHTML={{ __html: html }}
          onClick={(e) => {
            const anchor = (e.target as HTMLElement).closest<HTMLElement>(
              "[data-ask-cite]",
            );
            if (!anchor) return;
            e.preventDefault();
            const citation = citations.find(
              (c) => c.index === Number(anchor.dataset.askCite),
            );
            if (citation) open(citation);
          }}
        />
      ) : (
        <p>{t("xz_noSupport")}</p>
      )}
      {compact && (overflow || expanded) && (
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {t(expanded ? "xz_less" : "xz_full")}
        </button>
      )}
      {!!citations.length && (
        <details className="xz-citations">
          <summary>
            <ChevronDown size={14} />
            {t("askVault_historyCitations", { count: citations.length })}
          </summary>
          {citations.map((c) => (
            <button
              key={c.index}
              className="ask-vault-source-item"
              onClick={() => open(c)}
            >
              <strong>
                <FileText size={14} /> [{c.index}]{" "}
                {safeSourceName(c.relPath, c.path)}
              </strong>
              <span>{c.snippet}</span>
            </button>
          ))}
        </details>
      )}
      {!compact && !!citations.length && (
        <div className="xz-row xz-actions">
          <button onClick={copy}>
            <Copy size={14} />
            {t("editor_copy")}
          </button>
          {origin && view !== ViewMode.PREVIEW && (
            <button
              aria-expanded={insert}
              onClick={() => {
                setStale(false);
                setInsert(!insert);
              }}
            >
              <Plus size={15} />
              {t("xz_insert")}
            </button>
          )}
        </div>
      )}
      {insert && origin && view !== ViewMode.PREVIEW && (
        <div className="xz-source">
          {noteFile(origin.path).name}
          {path !== origin.path ? (
            <p>{t("xz_returnFirst")}</p>
          ) : stale ? (
            <p>{t("xz_changed")}</p>
          ) : (
            <div className="xz-row">
              <button onClick={() => apply(false)}>
                {t(selected ? "xz_after" : range ? "xz_atCursor" : "xz_append")}
              </button>
              {selected && (
                <button onClick={() => apply(true)}>{t("xz_replace")}</button>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
