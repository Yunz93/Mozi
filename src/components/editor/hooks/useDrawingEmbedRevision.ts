import { useEffect, useState } from "react";
import { FILE_METADATA_CHANGED_EVENT } from "../../../services/filesystem/fileMetadataEvents";
import { isExcalidrawFileName } from "../../../utils/excalidrawDocument";

export function useDrawingEmbedRevision(enabled: boolean): number {
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!enabled) return;

    const refresh = () => setRevision((current) => current + 1);
    const handleFileChange = (event: Event) => {
      const paths = (event as CustomEvent<string[]>).detail;
      if (paths?.some(isExcalidrawFileName)) refresh();
    };
    // 目录轮询只报告结构变更，从另一个窗口切回时重新读取画板。
    window.addEventListener("focus", refresh);
    window.addEventListener(FILE_METADATA_CHANGED_EVENT, handleFileChange);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener(FILE_METADATA_CHANGED_EVENT, handleFileChange);
    };
  }, [enabled]);

  return revision;
}
