import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "@codemirror/view";
import { useI18n } from "../../hooks/useI18n";
import { useAppStore } from "../../store/appStore";
import { livePreviewContextFacet } from "./livePreview/context";
import { isModMouseEvent } from "./livePreview/clickableLinks";
import { cancelPendingLivePreviewReveals } from "./livePreview/shared";

type CopyAction = { x: number; y: number } & (
  | { image: HTMLImageElement }
  | { text: string }
);

async function originalPng(image: HTMLImageElement): Promise<Blob> {
  // 本地 PNG 直接交给剪贴板，其他格式按原始像素尺寸转为 PNG。
  const src = image.currentSrc || image.src;
  if (src.startsWith("blob:") || src.startsWith("data:image/png")) {
    const blob = await fetch(src).then((response) => response.blob());
    if (blob.type === "image/png") return blob;
  }
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context || !canvas.width || !canvas.height)
    throw new Error("Invalid image");
  context.drawImage(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Invalid PNG"))),
      "image/png",
    );
  });
}

export function LiveCopyMenu({ view }: { view: EditorView }) {
  const { t } = useI18n();
  const notify = useAppStore((state) => state.showNotification);
  const [action, setAction] = useState<CopyAction | null>(null);

  useEffect(() => {
    let selectionTimer = 0;
    const dismiss = (event?: Event) => {
      if (
        event?.target instanceof Element &&
        event.target.closest("[data-live-copy]")
      )
        return;
      if (event?.type === "keydown") cancelPendingLivePreviewReveals();
      window.clearTimeout(selectionTimer);
      setAction(null);
    };
    const media = (event: MouseEvent) =>
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-attachment-target]")
        : null;
    const handleMedia = (event: MouseEvent) => {
      const target = media(event)?.dataset.attachmentTarget;
      if (!target || !isModMouseEvent(event)) return;
      event.preventDefault();
      event.stopPropagation();
      cancelPendingLivePreviewReveals();
      if (event.type === "click") {
        void view.state.facet(livePreviewContextFacet).onOpenLink?.(target);
      }
    };
    const showImage = (event: MouseEvent) => {
      const image = media(event)?.querySelector("img");
      if (!image || isModMouseEvent(event)) return;
      event.preventDefault();
      event.stopPropagation();
      cancelPendingLivePreviewReveals();
      setAction({ image, x: event.clientX, y: event.clientY });
    };
    const showText = (event: MouseEvent) => {
      if (event.button !== 0 || isModMouseEvent(event) || media(event)) return;
      // 等 CodeMirror 完成双击选词或拖选，避免读取上一次的选区。
      window.clearTimeout(selectionTimer);
      selectionTimer = window.setTimeout(() => {
        const { from, to, empty } = view.state.selection.main;
        if (!view.hasFocus || empty || !view.dom.isConnected) return;
        setAction({
          text: view.state.sliceDoc(from, to),
          x: event.clientX,
          y: event.clientY,
        });
      }, 0);
    };
    const root = view.contentDOM;
    root.addEventListener("mousedown", handleMedia, true);
    root.addEventListener("click", handleMedia, true);
    root.addEventListener("dblclick", showImage, true);
    root.addEventListener("mouseup", showText, true);
    document.addEventListener("mousedown", dismiss, true);
    document.addEventListener("keydown", dismiss, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("blur", dismiss);
    return () => {
      window.clearTimeout(selectionTimer);
      root.removeEventListener("mousedown", handleMedia, true);
      root.removeEventListener("click", handleMedia, true);
      root.removeEventListener("dblclick", showImage, true);
      root.removeEventListener("mouseup", showText, true);
      document.removeEventListener("mousedown", dismiss, true);
      document.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("blur", dismiss);
    };
  }, [view]);

  if (!action) return null;
  const copy = async () => {
    try {
      if ("image" in action) {
        // WebKit 需要在用户手势内立即写入，图片解码通过 Promise 交给剪贴板。
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": originalPng(action.image) }),
        ]);
      } else {
        await navigator.clipboard.writeText(action.text);
      }
      notify(t("editor_copiedCode"), "success");
    } catch {
      notify(t("editor_copyFailed"), "error");
    }
    setAction(null);
  };
  return createPortal(
    <button
      type="button"
      data-live-copy=""
      className="fixed z-[160] rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-800 shadow-lg hover:bg-gray-100 dark:border-white/10 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-700"
      style={{
        left: Math.max(8, Math.min(window.innerWidth - 136, action.x - 20)),
        top: action.y < 56 ? action.y + 16 : action.y - 50,
      }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void copy()}
    >
      {t("image" in action ? "editor_copyOriginal" : "editor_copy")}
    </button>,
    document.body,
  );
}
