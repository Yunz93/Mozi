/**
 * Live Preview image widgets for `![alt](url)` markdown images.
 */

import { RangeSetBuilder, StateEffect } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import {
  createAttachmentResolverContext,
  resolveAttachmentTarget,
} from "../../../utils/attachmentResolver";
import {
  hasUriScheme,
  normalizeHttpUrlForHtmlAttribute,
} from "../preview/previewMedia";
import {
  isUsablePreviewDisplaySrc,
  rememberCachedPreviewImageSrc,
  resolvePreviewSource,
} from "../../../utils/previewImageCache";
import { isLargeInlineImage } from "../../../utils/base64Images";
import { livePreviewImageQueue } from "./asyncQueue";
import { livePreviewContextFacet } from "./context";
import { collectMarkdownImageRanges } from "../../../utils/markdownInlineRanges";
import { splitObsidianImageAlt } from "../../../utils/wikiLinks";
import {
  collectVisibleWikiRanges,
  getLivePreviewDecorationRange,
  hasSkipAncestor,
  livePreviewContextChanged,
  rangesOverlap,
  selectionTouchesRange,
  shouldRebuildLivePreviewDecorations,
  ViewportDecorationWindow,
  bindLivePreviewImageMeasure,
  bindLivePreviewImageErrorRetry,
  scheduleLivePreviewMeasure,
  bindLivePreviewClickToRevealRange,
  resolveLivePreviewCachedImageSrc,
} from "./shared";

const imageResolvedEffect = StateEffect.define<{
  cacheKey: string;
  src: string;
  failed?: boolean;
}>();

/** Persist natural size across widget remounts to limit scroll/layout thrash. */
const imageNaturalSizeCache = new Map<string, number>();

function isDirectDisplaySrc(url: string): boolean {
  return (
    hasUriScheme(url) || url.startsWith("data:") || url.startsWith("blob:")
  );
}

function cacheKeyFor(sourceFilePath: string | null, rawSrc: string): string {
  return `${sourceFilePath ?? ""}::${rawSrc}`;
}

function displaySrcFor(url: string): string {
  return normalizeHttpUrlForHtmlAttribute(url);
}

class MarkdownImageWidget extends WidgetType {
  constructor(
    readonly alt: string,
    readonly rawSrc: string,
    readonly resolvedSrc: string | null,
    readonly from: number,
    readonly to: number,
    readonly urlFrom: number,
    readonly urlTo: number,
    readonly width?: number,
    readonly height?: number,
    readonly failed = false,
  ) {
    super();
  }

  eq(other: MarkdownImageWidget) {
    return (
      this.alt === other.alt &&
      this.rawSrc === other.rawSrc &&
      this.resolvedSrc === other.resolvedSrc &&
      // 点击时按 DOM 定位，前文输入不必重新挂载、解码相同图片。
      this.to - this.from === other.to - other.from &&
      this.width === other.width &&
      this.height === other.height &&
      this.failed === other.failed
    );
  }

  get estimatedHeight() {
    return isLargeInlineImage(this.rawSrc)
      ? 48
      : (imageNaturalSizeCache.get(this.rawSrc) ?? 48);
  }

  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = "cm-live-preview-image-wrap";
    wrap.setAttribute("contenteditable", "false");
    const embedded = isLargeInlineImage(this.rawSrc);
    const label = this.alt || (embedded ? "" : this.rawSrc);
    wrap.title = embedded ? label : this.rawSrc;
    wrap.dataset.attachmentTarget = this.rawSrc;
    wrap.dataset.mpImageLength = String(this.to - this.from);

    const img = document.createElement("img");
    img.className = "cm-live-preview-image";
    img.alt = "";
    img.draggable = false;
    img.loading = "eager";
    img.decoding = "async";
    const cachedH = embedded
      ? undefined
      : imageNaturalSizeCache.get(this.rawSrc);
    if (!this.width && !this.height && cachedH && cachedH > 0) {
      img.style.maxHeight = "none";
      // Hint layout before decode so remounts don't collapse then expand.
      img.height = Math.min(cachedH, 2400);
    }
    if (this.width) img.style.width = `${this.width}px`;
    if (this.height) img.style.height = `${this.height}px`;
    if (this.resolvedSrc) {
      img.src = this.resolvedSrc;
      bindLivePreviewImageMeasure(view, img, () => {
        if (img.naturalHeight <= 0) return;
        wrap.classList.remove("is-loading");
        img.alt = label;
        if (!embedded && !this.width && !this.height) {
          imageNaturalSizeCache.set(this.rawSrc, img.naturalHeight);
        }
      });
      if (embedded) {
        img.addEventListener("error", () => {
          wrap.classList.add("is-error");
          img.alt = label;
          scheduleLivePreviewMeasure(view);
        });
      } else {
        bindLivePreviewImageErrorRetry(view, wrap, img, this.rawSrc, label);
      }
    } else if (this.failed) {
      img.alt = label;
      wrap.classList.add("is-error");
      wrap.title = `Failed to resolve: ${this.rawSrc}`;
      queueMicrotask(() => scheduleLivePreviewMeasure(view));
    } else {
      wrap.classList.add("is-loading");
    }
    wrap.appendChild(img);

    bindLivePreviewClickToRevealRange(view, wrap, this.from, this.to);

    return wrap;
  }

  ignoreEvent() {
    // Always handle events on the widget DOM so CM does not turn mousedown
    // into an unexpected document-wide selection.
    return true;
  }
}

export function buildLivePreviewImageDecorations(
  view: EditorView,
  resolvedCache: Map<string, string>,
  scheduleResolve: (cacheKey: string, rawSrc: string) => void,
  failedCache: Set<string> = new Set(),
): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { state } = view;
  const ctx = state.facet(livePreviewContextFacet);
  const wikiRanges = collectVisibleWikiRanges(view, 2);
  const { from: viewportFrom, to: viewportTo } =
    getLivePreviewDecorationRange(view);
  const docText = state.doc.sliceString(viewportFrom, viewportTo);
  const images = collectMarkdownImageRanges(docText, 0, docText.length).map(
    (image) => ({
      ...image,
      from: image.from + viewportFrom,
      to: image.to + viewportFrom,
      urlFrom: image.urlFrom + viewportFrom,
      urlTo: image.urlTo + viewportFrom,
    }),
  );

  images.sort((a, b) => a.from - b.from || a.to - b.to);
  let lastTo = -1;

  for (const image of images) {
    const { from, to, alt: rawAlt, url, urlFrom, urlTo } = image;
    const { label: alt, width, height } = splitObsidianImageAlt(rawAlt);
    if (from < lastTo) continue;
    if (from >= to) continue;
    if (hasSkipAncestor(state, from)) continue;
    if (selectionTouchesRange(state, from, to)) continue;
    if (wikiRanges.some((w) => rangesOverlap(from, to, w.from, w.to))) {
      continue;
    }

    // 内嵌图片本身就能直接显示，不把整段编码作为路径和缓存键。
    const embedded = isLargeInlineImage(url);
    const key = embedded ? "" : cacheKeyFor(ctx.sourceFilePath, url);
    let resolvedSrc = embedded
      ? url
      : resolveLivePreviewCachedImageSrc(
          resolvedCache,
          key,
          url,
          ctx.sourceFilePath,
        );
    const failed = !resolvedSrc && failedCache.has(key);

    if (!resolvedSrc && isDirectDisplaySrc(url)) {
      resolvedSrc = displaySrcFor(url);
      resolvedCache.set(key, resolvedSrc);
    } else if (!resolvedSrc && !failed) {
      scheduleResolve(key, url);
    } else if (resolvedSrc && isDirectDisplaySrc(url)) {
      resolvedSrc = displaySrcFor(resolvedSrc);
    }

    builder.add(
      from,
      to,
      Decoration.replace({
        widget: new MarkdownImageWidget(
          alt,
          url,
          resolvedSrc,
          from,
          to,
          urlFrom,
          urlTo,
          width,
          height,
          failed,
        ),
      }),
    );
    lastTo = to;
  }

  return builder.finish();
}

export const livePreviewImages = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private resolvedCache = new Map<string, string>();
    private failedCache = new Set<string>();
    private readonly viewportWindow = new ViewportDecorationWindow();

    constructor(view: EditorView) {
      this.decorations = this.rebuild(view);
      this.viewportWindow.mark(view);
    }

    private scheduleResolve(
      view: EditorView,
      cacheKey: string,
      rawSrc: string,
    ) {
      if (this.resolvedCache.has(cacheKey) || this.failedCache.has(cacheKey)) {
        return;
      }
      const ctx = view.state.facet(livePreviewContextFacet);
      livePreviewImageQueue.enqueue(cacheKey, async () => {
        try {
          let pathOrSrc = rawSrc;
          if (!hasUriScheme(rawSrc)) {
            const resolverCtx = createAttachmentResolverContext(
              ctx.files,
              ctx.rootFolderPath,
              ctx.sourceFilePath,
            );
            const resolved = await resolveAttachmentTarget(resolverCtx, rawSrc);
            if (resolved?.path) {
              pathOrSrc = resolved.path;
            }
          }
          const displaySrc = await resolvePreviewSource(
            pathOrSrc,
            ctx.sourceFilePath ?? undefined,
          );
          if (!isUsablePreviewDisplaySrc(displaySrc)) {
            throw new Error(`Unusable preview source: ${displaySrc}`);
          }
          const finalSrc = isDirectDisplaySrc(displaySrc)
            ? displaySrcFor(displaySrc)
            : displaySrc;
          this.resolvedCache.set(cacheKey, finalSrc);
          this.failedCache.delete(cacheKey);
          rememberCachedPreviewImageSrc(
            rawSrc,
            ctx.sourceFilePath ?? undefined,
            finalSrc,
          );
          if (view.dom.isConnected) {
            view.dispatch({
              effects: imageResolvedEffect.of({
                cacheKey,
                src: finalSrc,
              }),
            });
          }
        } catch {
          this.failedCache.add(cacheKey);
          if (view.dom.isConnected) {
            view.dispatch({
              effects: imageResolvedEffect.of({
                cacheKey,
                src: "",
                failed: true,
              }),
            });
          }
        }
      });
    }

    private rebuild(view: EditorView) {
      return buildLivePreviewImageDecorations(
        view,
        this.resolvedCache,
        (cacheKey, rawSrc) => this.scheduleResolve(view, cacheKey, rawSrc),
        this.failedCache,
      );
    }

    update(update: ViewUpdate) {
      let resolved = false;
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(imageResolvedEffect)) {
            if (effect.value.failed) {
              this.failedCache.add(effect.value.cacheKey);
            } else if (effect.value.src) {
              this.resolvedCache.set(effect.value.cacheKey, effect.value.src);
              this.failedCache.delete(effect.value.cacheKey);
            }
            resolved = true;
          }
        }
      }

      if (livePreviewContextChanged(update)) {
        this.failedCache.clear();
      }

      if (
        resolved ||
        livePreviewContextChanged(update) ||
        // Selection must rebuild immediately so click-to-reveal source works
        // on the same line as the image widget.
        shouldRebuildLivePreviewDecorations(
          update,
          "marks",
          this.viewportWindow,
        )
      ) {
        this.decorations = this.rebuild(update.view);
        this.viewportWindow.mark(update.view);
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
  },
);
