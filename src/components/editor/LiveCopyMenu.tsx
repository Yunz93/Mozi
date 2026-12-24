import { canLookup, lookupSelection } from "../ai/selectionRequest";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { EditorView } from "@codemirror/view";
import { useI18n } from "../../hooks/useI18n";
import { useAppStore } from "../../store/appStore";
import { livePreviewContextFacet } from "./livePreview/context";
import { isModMouseEvent } from "./livePreview/clickableLinks";
import { cancelPendingLivePreviewReveals } from "./livePreview/shared";

type CopyAction = { x: number; y: number; text: string };

export function LiveCopyMenu({ view }: { view: EditorView }) {
  const { t } = useI18n();
  const focusMode = useAppStore((s) => s.settings.focusMode);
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
    root.addEventListener("mouseup", showText, true);
    document.addEventListener("mousedown", dismiss, true);
    document.addEventListener("keydown", dismiss, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("blur", dismiss);
    return () => {
      window.clearTimeout(selectionTimer);
      root.removeEventListener("mousedown", handleMedia, true);
      root.removeEventListener("click", handleMedia, true);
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
      await navigator.clipboard.writeText(action.text);
      notify(t("editor_copiedCode"), "success");
    } catch {
      notify(t("editor_copyFailed"), "error");
    }
    setAction(null);
  };
  return createPortal(
    <div
      data-live-copy=""
      className="xz xz-float xz-quick"
      style={{
        left: Math.max(8, Math.min(window.innerWidth - 190, action.x - 20)),
        top: action.y < 56 ? action.y + 16 : action.y - 50,
      }}
      onMouseDown={(event) => event.preventDefault()}
    >
      <button type="button" onClick={() => void copy()}>
        {t("editor_copy")}
      </button>
      {!focusMode && canLookup(action.text) && (
        <button
          type="button"
          onClick={() => {
            setAction(null);
            lookupSelection(view);
          }}
        >
          {t("xz_lookup")}
        </button>
      )}
    </div>,
    document.body,
  );
}
