import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Lightbulb, X } from "lucide-react";
import type { EditorView } from "@codemirror/view";
import { useI18n } from "../../hooks/useI18n";
import { useAppStore } from "../../store/appStore";
import { ViewMode } from "../../types";
import { toForwardSlashes } from "../../utils/pathHelpers";
import { pathMatchesAnyGlob } from "../../utils/pathGlob";
import { isImeComposingEvent } from "../../utils/imeKeyboard";
import { hitsToPreviewItems } from "../../services/vault/askVaultService";
import {
  listChunks,
  keywordSearchChunks,
} from "../../services/vault/retrieveService";
import { captureOrigin, noteFile } from "./vaultNavigation";
import { useVaultWorkspace } from "./VaultWorkspace";
import { retrievalKey } from "./useVaultQuery";
import { canLookup, selectionEvent } from "./selectionRequest";

type SelectionAnchor = {
  text: string;
  left: number;
  top: number;
  bottom: number;
  view?: EditorView;
  range?: Range;
  reverse?: boolean;
};
function previewAnchor(): SelectionAnchor | undefined {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
  const range = selection.getRangeAt(0).cloneRange();
  const node = range.commonAncestorContainer;
  if (
    !(node instanceof Element ? node : node.parentElement)?.closest(
      ".preview-pane-document",
    )
  )
    return;
  const text = selection.toString().trim();
  if (!canLookup(text)) return;
  const rects = range.getClientRects();
  const rect = rects[rects.length - 1] ?? range.getBoundingClientRect();
  return {
    text,
    range,
    reverse:
      selection.anchorNode === range.endContainer &&
      selection.anchorOffset === range.endOffset,
    left: rect.left,
    top: range.getBoundingClientRect().top,
    bottom: rect.bottom,
  };
}

export function VaultSelection() {
  const path = useAppStore((s) => s.currentFilePath);
  const root = useAppStore((s) => s.rootFolderPath);
  const mode = useAppStore((s) => s.viewMode);
  const { t } = useI18n();
  const [anchor, setAnchor] = useState<SelectionAnchor>();
  const [quick, setQuick] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const savedRange = useRef<SelectionAnchor | undefined>(undefined);
  useLayoutEffect(() => {
    setAnchor(undefined);
    savedRange.current = undefined;
    const onSelection = (event: Event) => {
      const view = (event as CustomEvent<EditorView | null>).detail;
      const reading = previewAnchor() ?? savedRange.current;
      setQuick(false);
      if (
        reading?.range?.startContainer.isConnected &&
        mode !== ViewMode.EDITOR &&
        mode !== ViewMode.LIVE
      ) {
        setAnchor(reading);
        return;
      }
      if (!view || view.composing || mode === ViewMode.PREVIEW) return;
      const { main, ranges } = view.state.selection;
      if (ranges.length > 1) {
        useAppStore.getState().showNotification(t("xz_multi"), "info");
        return;
      }
      const text = view.state.sliceDoc(main.from, main.to).trim();
      if (main.empty || !canLookup(text)) return;
      const rect = view.coordsAtPos(main.to);
      if (rect)
        setAnchor({
          text,
          view,
          left: rect.left,
          top: view.coordsAtPos(main.from)?.top ?? rect.top,
          bottom: rect.bottom,
        });
    };
    const onMouseUp = (event: MouseEvent) => {
      if (
        !(
          event.target instanceof Element &&
          event.target.closest('[role="dialog"]')
        )
      )
        savedRange.current = undefined;
      if (
        event.button !== 0 ||
        !(event.target instanceof Element) ||
        !event.target.closest(".preview-pane-document") ||
        event.target.closest("a,button,img")
      )
        return;
      const pos = previewAnchor();
      if (pos) {
        savedRange.current = pos;
        setAnchor(pos);
        setQuick(true);
      }
    };
    // 命令面板拿走焦点前再保存阅读选区，不在每次拖动时同步测量排版。
    const remember = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) return;
      if (mode !== ViewMode.PREVIEW && mode !== ViewMode.SPLIT) return;
      const pos = previewAnchor();
      if (pos) savedRange.current = pos;
      else if (!document.querySelector('[role="dialog"]'))
        savedRange.current = undefined;
    };
    document.addEventListener(selectionEvent, onSelection);
    document.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", remember, true);
    return () => {
      document.removeEventListener(selectionEvent, onSelection);
      document.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("keydown", remember, true);
    };
  }, [path, mode, root, t]);

  const dismiss = useCallback(
    (restore = false) => {
      setAnchor(undefined);
      if (!restore || !anchor) return;
      if (anchor.view?.dom.isConnected) anchor.view.focus();
      if (anchor.range?.startContainer.isConnected) {
        const selection = window.getSelection();
        const r = anchor.range;
        if (anchor.reverse)
          selection?.setBaseAndExtent(
            r.endContainer,
            r.endOffset,
            r.startContainer,
            r.startOffset,
          );
        else {
          selection?.removeAllRanges();
          selection?.addRange(r);
        }
      }
    },
    [anchor],
  );
  useLayoutEffect(() => {
    const el = popup.current;
    if (!anchor || !el) return;
    const place = () => {
      const { offsetWidth: w, offsetHeight: h } = el;
      const y = anchor.bottom + 8;
      el.style.left =
        Math.max(12, Math.min(anchor.left, window.innerWidth - w - 12)) + "px";
      el.style.top =
        Math.max(
          12,
          Math.min(
            y + h + 12 <= window.innerHeight ? y : anchor.top - 8 - h,
            window.innerHeight - h - 12,
          ),
        ) + "px";
    };
    place();
    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    observer?.observe(el);
    const outside = (e: Event) => {
      if (!(e.target instanceof Node && el.contains(e.target))) dismiss();
    };
    const changed = () => {
      if (
        anchor.view &&
        initialSelection &&
        !anchor.view.state.selection.eq(initialSelection)
      )
        dismiss();
    };
    const initialSelection = anchor.view?.state.selection;
    const key = (e: KeyboardEvent) => {
      if (isImeComposingEvent(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismiss(true);
        return;
      }
      if (e.target instanceof HTMLInputElement && el.contains(e.target)) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const rows = Array.from(
          el.querySelectorAll<HTMLButtonElement>(".xz-result"),
        );
        if (!rows.length) return;
        e.preventDefault();
        e.stopPropagation();
        const i = rows.indexOf(document.activeElement as HTMLButtonElement);
        rows[
          (i + (e.key === "ArrowDown" ? 1 : i < 0 ? 0 : -1) + rows.length) %
            rows.length
        ].focus({ preventScroll: true });
      } else if (e.key === "Tab" && !el.contains(e.target as Node)) {
        e.preventDefault();
        el.querySelector("button")?.focus();
      } else if (!el.contains(e.target as Node)) dismiss();
    };
    document.addEventListener("selectionchange", changed);
    document.addEventListener("mousedown", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", place);
    window.addEventListener("blur", outside);
    return () => {
      observer?.disconnect();
      document.removeEventListener("selectionchange", changed);
      document.removeEventListener("mousedown", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", place);
      window.removeEventListener("blur", outside);
    };
  }, [anchor, quick, dismiss]);

  if (!anchor) return null;
  return createPortal(
    <div
      className={"xz xz-float ui-scaled" + (quick ? " xz-quick" : "")}
      ref={popup}
      role="dialog"
      aria-label={t("xz_lookup")}
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      {quick ? (
        <button onClick={() => setQuick(false)}>{t("xz_lookup")}</button>
      ) : (
        <SelectionResults key={anchor.text} anchor={anchor} close={dismiss} />
      )}
    </div>,
    document.body,
  );
}

function excerpt(text: string, query: string) {
  const plain = text
    .replace(/!\[.*?\]\(.*?\)/g, "")
    .replace(/[#>*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const pos = plain.toLowerCase().indexOf(query.toLowerCase());
  if (pos < 0) return plain.slice(0, 100);
  return (
    <>
      {pos > 12 ? "…" : ""}
      {plain.slice(Math.max(0, pos - 12), pos)}
      <mark>{plain.slice(pos, pos + query.length)}</mark>
      {plain.slice(pos + query.length, pos + query.length + 80)}
    </>
  );
}
function SelectionResults({
  anchor,
  close,
}: {
  anchor: SelectionAnchor;
  close: (restore?: boolean) => void;
}) {
  const { t } = useI18n();
  const workspace = useVaultWorkspace();
  const settings = useAppStore((s) => s.settings);
  const path = useAppStore((s) => s.currentFilePath);
  const root = useAppStore((s) => s.rootFolderPath);
  const index = useAppStore((s) => s.chunkIndex);
  const [editing, setEditing] = useState(
    () => Array.from(anchor.text).length > 120 || /\n\s*\n/.test(anchor.text),
  );
  const composing = useRef(false);
  const [query, setQuery] = useState(editing ? "" : anchor.text);
  const [all, setAll] = useState(false);
  const [include, setInclude] = useState(false);
  const excluded =
    !!path && pathMatchesAnyGlob(path, settings.indexExcludeGlobs, root);
  const mode = useAppStore((s) => s.viewMode);
  const focus = settings.focusMode && mode === ViewMode.LIVE;
  const hits = useMemo(() => {
    if (
      editing ||
      !root ||
      index?.vaultRoot !== toForwardSlashes(root) ||
      !query.trim()
    )
      return [];
    const chunks = listChunks(index, {
      excludeGlobs: settings.indexExcludeGlobs,
      excludePaths: !include && path ? [path] : [],
    });
    const seen = new Set<string>();
    return keywordSearchChunks(chunks, query, chunks.length).filter(
      ({ chunk }) => {
        if (seen.has(chunk.path)) return false;
        seen.add(chunk.path);
        return true;
      },
    );
  }, [query, index, root, path, editing, include, settings.indexExcludeGlobs]);
  const visible = all ? hits : hits.slice(0, 3);
  const items = hitsToPreviewItems(visible);
  const names = hits.map((hit) => noteFile(hit.chunk.path).name);
  const titles = new Set<string>();
  const duplicates = new Set<string>();
  for (const name of names) {
    if (titles.has(name)) duplicates.add(name);
    titles.add(name);
  }
  const ask = () => {
    if (!workspace || !path || excluded || focus) return;
    workspace.transfer({
      origin: captureOrigin(!!anchor.range),
      turns: [],
      draft: t("xz_draft", { query }),
      mode: "keyword",
      scope: include ? "vault" : "others",
      selection: {
        query,
        hits: visible.slice(0, 8),
        key: retrievalKey(settings),
      },
    });
    close();
  };
  return (
    <>
      <div className="xz-row">
        <Lightbulb size={15} />
        <strong>
          {t("askVault_short")} ·{" "}
          {hits.length ? t("xz_found", { count: hits.length }) : t("xz_local")}
        </strong>
        <button aria-label={t("common_close")} onClick={() => close(true)}>
          <X size={15} />
        </button>
      </div>
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!composing.current && query.trim()) setEditing(false);
          }}
        >
          <label>
            {t("xz_shorten")}
            <input
              autoFocus
              maxLength={120}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposingEvent(e) && e.key === "Enter")
                  e.stopPropagation();
              }}
            />
          </label>
          <button disabled={!query.trim()}>{t("xz_lookup")}</button>
        </form>
      ) : !root ? (
        <p>{t("askVault_needVault")}</p>
      ) : !index || !Object.keys(index.byPath).length ? (
        <p>{t("askVault_indexEmpty")}</p>
      ) : (
        <>
          {!hits.length && <p>{t(include ? "xz_noHits" : "xz_noOther")}</p>}
          {items.map((item, i) => (
            <button
              key={item.path}
              className="xz-result"
              onClick={() => {
                void workspace?.openSource(item, captureOrigin(!!anchor.range));
                close();
              }}
            >
              <FileText size={16} />
              <span>
                <strong title={item.relPath}>
                  {(duplicates.has(names[i]) ? item.relPath : names[i]).replace(
                    /\.(md|markdown)$/i,
                    "",
                  )}
                </strong>
                <span className="xz-clamp">
                  {excerpt(visible[i].chunk.text, query)}
                </span>
              </span>
            </button>
          ))}
          {excluded && <p>{t("xz_excluded")}</p>}
          <div className="xz-row">
            {hits.length > 3 && !all ? (
              <button onClick={() => setAll(true)}>{t("xz_all")}</button>
            ) : (
              <button onClick={() => setEditing(true)}>
                {t("xz_editQuery")}
              </button>
            )}
            {!hits.length && !include && (
              <button onClick={() => setInclude(true)}>
                {t("xz_include")}
              </button>
            )}
            {!!hits.length && !excluded && !focus && (
              <button className="xz-primary" onClick={ask}>
                {t("xz_askDraft")}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}
