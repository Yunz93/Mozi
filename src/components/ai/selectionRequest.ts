import type { EditorView } from "@codemirror/view";
import { getActiveEditorView } from "../../utils/editorSelectionBridge";

export const selectionEvent = "mozi:lookup-selection";

export function lookupSelection(
  view: EditorView | null = getActiveEditorView(),
) {
  document.dispatchEvent(new CustomEvent(selectionEvent, { detail: view }));
}

export function canLookup(text: string) {
  return !!text.trim() && !/^!\[.*?\](?:\(.*\)|\[.*?\])$/.test(text.trim());
}
