/**
 * Live Preview Mermaid widgets for ```mermaid fenced blocks.
 */

import { RangeSetBuilder, type EditorState } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { AppLanguage } from "../../../types";
import { t } from "../../../utils/i18n";
import {
  renderMermaidDiagrams,
  resetMermaidPlaceholders,
} from "../../../utils/markdown-extensions";
import { livePreviewContextFacet } from "./context";
import { preserveLivePreviewCaretOnLayoutChange } from "./caretAnchor";
import {
  defineLivePreviewBlockDecorationField,
  selectionTouchesRange,
  scheduleLivePreviewMeasure,
  cancelPendingLivePreviewReveals,
  isEditorPointerSelecting,
  type BlockDecorationBuild,
  type CoverageRange,
} from "./shared";
import { livePreviewBlockReason, SoftOffPlaceholderWidget } from "./softOff";

const mermaidStatusKeys = {
  loading: "editor_mermaidRendering",
  "pending-width": "editor_mermaidWaitingForLayout",
  error: "editor_mermaidRenderFailed",
} as const;

class MermaidWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly themeMode: "light" | "dark",
    readonly language: AppLanguage,
    readonly from: number,
  ) {
    super();
  }

  eq(other: MermaidWidget) {
    return (
      this.source === other.source &&
      this.themeMode === other.themeMode &&
      this.language === other.language &&
      this.from === other.from
    );
  }

  get estimatedHeight() {
    return 160;
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-live-preview-mermaid is-loading";
    wrap.setAttribute("contenteditable", "false");
    wrap.setAttribute("data-mermaid-status", "loading");

    const status = document.createElement("div");
    status.className = "cm-live-preview-mermaid-status";
    status.textContent = t(this.language, mermaidStatusKeys.loading);
    wrap.appendChild(status);

    const diagram = document.createElement("div");
    diagram.className = "mermaid";
    diagram.textContent = this.source;
    wrap.appendChild(diagram);

    const themeMode = this.themeMode;
    let cancelled = false;
    let rendering = false;
    let resizeObserver: ResizeObserver | null = null;
    let intersectionObserver: IntersectionObserver | null = null;
    let lastMeasuredHeight = -1;

    const remasure = () => {
      if (cancelled || !view.dom.isConnected) return;
      const height = wrap.getBoundingClientRect().height;
      if (Math.abs(height - lastMeasuredHeight) < 0.5) {
        // Still schedule once after first layout so CM picks up initial size.
        if (lastMeasuredHeight < 0) {
          lastMeasuredHeight = height;
          scheduleLivePreviewMeasure(view);
        }
        return;
      }
      lastMeasuredHeight = height;
      if (!isEditorPointerSelecting() && view.contentDOM.contains(wrap)) {
        preserveLivePreviewCaretOnLayoutChange(view);
      }
      scheduleLivePreviewMeasure(view);
    };

    const setStatus = (next: keyof typeof mermaidStatusKeys | "ready") => {
      wrap.classList.remove("is-loading", "is-error", "is-pending-width");
      wrap.setAttribute("data-mermaid-status", next);
      if (next === "loading") wrap.classList.add("is-loading");
      if (next === "error") wrap.classList.add("is-error");
      if (next === "pending-width") wrap.classList.add("is-pending-width");
      status.textContent =
        next === "ready" ? "" : t(this.language, mermaidStatusKeys[next]);
      status.hidden = next === "ready";
      remasure();
    };

    const tryRender = () => {
      if (cancelled || rendering || !wrap.isConnected) return;
      const current = wrap.getAttribute("data-mermaid-status");
      // Already rendered — skip layout reads / status churn when scrolling
      // brings the widget back through IntersectionObserver.
      if (
        current === "ready" &&
        diagram.querySelector("svg") &&
        diagram.dataset.mermaidPendingWidth !== "true"
      ) {
        return;
      }
      const rect = diagram.getBoundingClientRect();
      if (rect.width < 4) {
        setStatus("pending-width");
        return;
      }
      rendering = true;
      setStatus("loading");
      void renderMermaidDiagrams(wrap, { themeMode, language: this.language })
        .then(() => {
          if (cancelled) return;
          const hasSvg = Boolean(diagram.querySelector("svg"));
          const pending =
            diagram.dataset.mermaidPendingWidth === "true" ||
            diagram.getBoundingClientRect().width < 4;
          if (hasSvg && !pending) {
            setStatus("ready");
          } else if (pending) {
            setStatus("pending-width");
          } else if (!hasSvg) {
            setStatus("error");
          }
        })
        .catch(() => {
          if (cancelled) return;
          setStatus("error");
        })
        .finally(() => {
          rendering = false;
          remasure();
        });
    };

    const retry = () => {
      if (cancelled) return;
      resetMermaidPlaceholders(wrap);
      tryRender();
    };

    wrap.addEventListener("click", (event) => {
      if (wrap.getAttribute("data-mermaid-status") !== "error") return;
      event.preventDefault();
      event.stopPropagation();
      retry();
    });

    // Passive block caret — but skip while in error/retry so mousedown does
    // not select `from` (which would reveal source and destroy this widget
    // before the click retry handler runs).
    wrap.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "a, button, input, textarea, select, [contenteditable='true']",
        )
      ) {
        return;
      }
      cancelPendingLivePreviewReveals();
      event.preventDefault();
      event.stopPropagation();
      if (wrap.getAttribute("data-mermaid-status") === "error") return;
      let pos: number;
      try {
        pos = view.posAtDOM(wrap);
      } catch {
        return;
      }
      pos = Math.max(0, Math.min(pos, view.state.doc.length));
      view.focus();
      view.dispatch({
        selection: { anchor: pos },
        scrollIntoView: false,
      });
    });

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        const current = wrap.getAttribute("data-mermaid-status");
        if (current === "ready" || current === "error") {
          remasure();
          return;
        }
        tryRender();
      });
      resizeObserver.observe(wrap);
    }
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) tryRender();
        },
        { root: null, threshold: 0.01 },
      );
      intersectionObserver.observe(wrap);
    }

    queueMicrotask(tryRender);

    // CM may detach the node; disconnect observers when removed.
    const detachObserver = new MutationObserver(() => {
      if (wrap.isConnected) return;
      cancelled = true;
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      detachObserver.disconnect();
    });
    queueMicrotask(() => {
      if (wrap.parentElement) {
        detachObserver.observe(wrap.parentElement, { childList: true });
      }
    });

    return wrap;
  }

  ignoreEvent() {
    // Passive block: caret/retry are handled on the widget DOM. Letting CM
    // handle click re-runs posAtCoords and can yank the caret on tall
    // diagrams after async SVG layout.
    return true;
  }
}

function extractFencedInfo(
  state: { doc: { sliceString: (a: number, b: number) => string } },
  from: number,
  to: number,
) {
  const text = state.doc.sliceString(from, to);
  const open = text.match(/^```([^\n]*)\n/);
  const lang = (open?.[1] ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  const close = text.lastIndexOf("\n```");
  const body =
    open && close > open[0].length ? text.slice(open[0].length, close) : "";
  return { lang, body };
}

export function buildMermaidDecorations(
  state: EditorState,
  scanRanges?: readonly CoverageRange[],
): BlockDecorationBuild {
  const coverage: CoverageRange[] = [];

  const builder = new RangeSetBuilder<Decoration>();
  const ctx = state.facet(livePreviewContextFacet);
  const themeMode = ctx.themeMode ?? "light";
  const scans =
    scanRanges && scanRanges.length > 0
      ? scanRanges
      : [{ from: 0, to: state.doc.length }];
  const parseTo = Math.max(
    ...scans.map((s) => Math.min(state.doc.length, s.to + 200)),
    0,
  );
  const tree = ensureSyntaxTree(state, parseTo, 0) ?? syntaxTree(state);

  for (const scan of scans) {
    tree.iterate({
      from: Math.max(0, scan.from),
      to: Math.min(state.doc.length, scan.to),
      enter: (node) => {
        if (node.name !== "FencedCode") return;
        const { from, to } = node;
        const { lang, body } = extractFencedInfo(state, from, to);
        if (lang !== "mermaid" && lang !== "mmd") return;
        if (!body.trim()) return;

        coverage.push({ from, to });
        if (selectionTouchesRange(state, from, to)) return;

        const reason = livePreviewBlockReason("mermaid", body.length);
        if (reason) {
          builder.add(
            from,
            to,
            Decoration.replace({
              widget: new SoftOffPlaceholderWidget(
                "mermaid",
                reason,
                body.trim().slice(0, 48),
                from,
              ),
              block: true,
            }),
          );
          return;
        }

        builder.add(
          from,
          to,
          Decoration.replace({
            widget: new MermaidWidget(
              body,
              themeMode,
              ctx.language ?? "en",
              from,
            ),
            block: true,
          }),
        );
      },
    });
  }

  return { decorations: builder.finish(), coverage };
}

/** @deprecated Prefer buildMermaidDecorations(state). */
export function buildLivePreviewMermaidDecorations(
  view: EditorView,
): DecorationSet {
  return buildMermaidDecorations(view.state).decorations;
}

export const livePreviewMermaid = defineLivePreviewBlockDecorationField({
  create: buildMermaidDecorations,
  createInRanges: (state, ranges) => buildMermaidDecorations(state, ranges),
  rebuildOnContextChange: (prev, next) =>
    prev.themeMode !== next.themeMode || prev.language !== next.language,
});
