import { useEffect, useState } from "react";
import { canCompare, type TextEdit } from "../services/documents/textDiff";

// undefined 表示计算中，null 表示回退到全文。切换版本时不复用旧偏移量。
export function useTextDiff(
  before?: string,
  after?: string,
  insertion?: TextEdit,
) {
  const [result, setResult] = useState<{
    before: string;
    after: string;
    edits: TextEdit[] | null;
  }>();
  useEffect(() => {
    if (
      before === undefined ||
      after === undefined ||
      before === after ||
      insertion
    ) {
      setResult(undefined);
      return;
    }
    let worker: Worker | undefined;
    let timeout: number | undefined;
    let active = true;
    const stop = () => {
      active = false;
      window.clearTimeout(timeout);
      worker?.terminate();
    };
    const finish = (edits: TextEdit[] | null) => {
      if (!active) return;
      stop();
      setResult({ before, after, edits });
    };
    if (!canCompare(before) || !canCompare(after)) finish(null);
    else {
      try {
        worker = new Worker(
          new URL("../services/documents/textDiff.worker.ts", import.meta.url),
          { type: "module" },
        );
        worker.onmessage = (event: MessageEvent<TextEdit[] | null>) =>
          finish(event.data);
        worker.onerror = () => finish(null);
        timeout = window.setTimeout(() => finish(null), 3000);
        worker.postMessage({ before, after });
      } catch {
        finish(null);
      }
    }
    return stop;
  }, [before, after, insertion]);
  if (before === undefined || after === undefined) return undefined;
  if (before === after) return [];
  if (insertion) return [insertion];
  return result?.before === before && result.after === after
    ? result.edits
    : undefined;
}
