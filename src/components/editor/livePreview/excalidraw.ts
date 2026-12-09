import { WidgetType, type EditorView } from "@codemirror/view";
import {
  createAttachmentResolverContext,
  resolveAttachmentTarget,
  type AttachmentResolverContext,
} from "../../../utils/attachmentResolver";
import {
  createExcalidrawEmbedContainer,
  renderExcalidrawEmbedSvg,
} from "../../../utils/excalidrawEmbed";
import { t } from "../../../utils/i18n";
import { decodeUserFacingPath } from "../../../utils/pathHelpers";
import type { ParsedWikiLinkReference } from "../../../utils/wikiLinks";
import { isModMouseEvent } from "./clickableLinks";
import { livePreviewContextFacet, type LivePreviewContext } from "./context";
import {
  bindLivePreviewWidgetResizeMeasure,
  resolveWidgetDocRange,
  scheduleLivePreviewMeasure,
} from "./shared";

// 光标进出引用时复用已渲染的画板，画板缓存随文档和文件内容上下文切换。
const drawingPreviews = new WeakMap<
  LivePreviewContext,
  {
    resolver: AttachmentResolverContext;
    results: Map<string, Promise<HTMLDivElement>>;
  }
>();
const resizeCleanup = new WeakMap<HTMLElement, () => void>();

async function loadDrawingPreview(
  context: LivePreviewContext,
  resolver: AttachmentResolverContext,
  host: HTMLDivElement,
  path: string,
): Promise<HTMLDivElement> {
  const language = context.language ?? "en";
  const title = host.dataset.attachmentName ?? path;
  try {
    const attachment = await resolveAttachmentTarget(resolver, path);
    if (!attachment) {
      host.dataset.excalidrawState = "error";
      host.textContent = t(language, "preview_missingAttachment", {
        name: title,
      });
      return host;
    }
    host.dataset.attachmentPath = attachment.path;
    const content = await context.getFileContent?.(attachment.path);
    if (content == null) {
      host.dataset.excalidrawState = "error";
      host.textContent = t(language, "preview_attachmentReadFailed", {
        name: title,
      });
      return host;
    }
    await renderExcalidrawEmbedSvg(host, content, { title, language });
  } catch {
    host.dataset.excalidrawState = "error";
    host.textContent = t(language, "preview_attachmentFailed", { name: title });
  }
  return host;
}

export class WikiDrawingEmbedWidget extends WidgetType {
  constructor(
    readonly reference: ParsedWikiLinkReference,
    readonly context: LivePreviewContext,
    readonly from: number,
  ) {
    super();
  }

  eq(other: WikiDrawingEmbedWidget) {
    return (
      this.reference.raw === other.reference.raw &&
      this.context === other.context &&
      this.from === other.from
    );
  }

  get estimatedHeight() {
    return this.reference.embedSize?.height ?? 160;
  }

  toDOM(view: EditorView) {
    const document = view.dom.ownerDocument;
    const wrap = document.createElement("div");
    wrap.className = "cm-live-preview-drawing-embed";
    wrap.setAttribute("contenteditable", "false");

    const { path, displayText, embedSize, raw } = this.reference;
    const host = createExcalidrawEmbedContainer(document, {
      path,
      title: decodeUserFacingPath(displayText),
      width: embedSize?.width,
      height: embedSize?.height,
      language: this.context.language,
    });
    wrap.appendChild(host);
    // 等到点击完成才展开原文，避免高画板收起时把光标拖到后面的段落。
    wrap.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
    });
    wrap.addEventListener("click", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      if (isModMouseEvent(event)) {
        void view.state.facet(livePreviewContextFacet).onOpenWiki?.(path);
        return;
      }
      const { from } = resolveWidgetDocRange(view, wrap, this.from, this.from);
      view.focus();
      view.dispatch({ selection: { anchor: from }, scrollIntoView: false });
    });
    resizeCleanup.set(wrap, bindLivePreviewWidgetResizeMeasure(view, wrap));

    let previews = drawingPreviews.get(this.context);
    if (!previews) {
      previews = {
        resolver: createAttachmentResolverContext(
          this.context.files,
          this.context.rootFolderPath,
          this.context.sourceFilePath,
        ),
        results: new Map(),
      };
      drawingPreviews.set(this.context, previews);
    }
    let pending = previews.results.get(raw);
    if (!pending) {
      pending = loadDrawingPreview(
        this.context,
        previews.resolver,
        host.cloneNode(true) as HTMLDivElement,
        path,
      );
      previews.results.set(raw, pending);
    }
    void pending.then((preview) => {
      wrap.replaceChildren(preview.cloneNode(true));
      if (wrap.isConnected) scheduleLivePreviewMeasure(view);
    });
    return wrap;
  }

  destroy(dom: HTMLElement) {
    resizeCleanup.get(dom)?.();
    resizeCleanup.delete(dom);
  }

  ignoreEvent() {
    return true;
  }
}
