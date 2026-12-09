import {
  parseExcalidrawDocument,
  type ExcalidrawDocument,
} from "./excalidrawDocument";
import { ensureExcalidrawAssetPath } from "./excalidrawAssetPath";
import type { AppLanguage } from "../types";
import { t } from "./i18n";

export function createExcalidrawEmbedContainer(
  document: Document,
  options: {
    title: string;
    path: string;
    width?: number;
    height?: number;
    language?: AppLanguage;
  },
): HTMLDivElement {
  const container = document.createElement("div");
  container.className = "preview-attachment-excalidraw";
  container.dataset.attachmentPath = options.path;
  container.dataset.attachmentName = options.title;
  container.dataset.excalidrawState = "pending";
  container.title = options.title;
  if (options.width) {
    container.style.width = `${options.width}px`;
    container.dataset.wikiEmbedW = String(options.width);
  }
  if (options.height) {
    container.style.height = `${options.height}px`;
    container.dataset.wikiEmbedH = String(options.height);
  }

  const status = document.createElement("div");
  status.className = "preview-attachment-excalidraw-status";
  status.textContent = t(options.language ?? "en", "excalidraw_loading");
  container.appendChild(status);
  return container;
}

export async function renderExcalidrawEmbedSvg(
  container: HTMLElement,
  content: string,
  options?: { title?: string; language?: AppLanguage },
): Promise<void> {
  const language = options?.language ?? "en";
  const doc = parseExcalidrawDocument(content);
  if (!doc) {
    container.dataset.excalidrawState = "error";
    container.textContent = t(language, "excalidraw_invalidDocument");
    return;
  }

  try {
    const svg = await exportExcalidrawDocumentToSvg(doc);
    container.dataset.excalidrawState = "ready";
    container.replaceChildren();

    const figure = container.ownerDocument.createElement("figure");
    figure.className = "preview-attachment-excalidraw-figure";

    svg.classList.add("preview-attachment-excalidraw-svg");
    svg.setAttribute("role", "img");
    if (options?.title) {
      svg.setAttribute("aria-label", options.title);
    }
    figure.appendChild(svg);

    if (options?.title) {
      const caption = container.ownerDocument.createElement("figcaption");
      caption.className = "preview-attachment-excalidraw-caption";
      caption.textContent = options.title;
      figure.appendChild(caption);
    }

    container.appendChild(figure);
  } catch (error) {
    console.warn("Failed to render Excalidraw embed:", error);
    container.dataset.excalidrawState = "error";
    container.textContent = t(language, "preview_attachmentFailed", {
      name: options?.title ?? container.dataset.attachmentName ?? "",
    });
  }
}

async function exportExcalidrawDocumentToSvg(
  doc: ExcalidrawDocument,
): Promise<SVGSVGElement> {
  ensureExcalidrawAssetPath();
  const { exportToSvg, restore } = await import("@excalidraw/excalidraw");
  const restored = restore(
    {
      elements: doc.elements as never,
      appState: doc.appState as never,
      files: doc.files as never,
    },
    null,
    null,
  );
  // 画板附件应是内嵌图像，预览不会请求文件数据里的外部地址。
  const files = Object.fromEntries(
    Object.entries(restored.files ?? {}).filter(
      ([, file]) =>
        typeof file?.dataURL === "string" && /^data:image\//i.test(file.dataURL),
    ),
  );

  return exportToSvg({
    elements: restored.elements,
    appState: {
      ...restored.appState,
      exportBackground: true,
      exportWithDarkMode: false,
    },
    files,
    exportPadding: 16,
  });
}
