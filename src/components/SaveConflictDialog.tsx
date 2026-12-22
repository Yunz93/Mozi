import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "./ui/Dialog";
import { useI18n } from "../hooks/useI18n";
import { getFileSystem } from "../types/filesystem";

interface Conflict {
  path: string;
  disk: string;
  local: string;
  resolve: (overwrite: boolean) => void;
}

export function useSaveConflictDialog() {
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const pending = useRef<Conflict | null>(null);
  const compare = useCallback(
    (path: string, disk: string, local: string) =>
      new Promise<boolean>((resolve) => {
        if (pending.current) {
          resolve(false);
          return;
        }
        pending.current = { path, disk, local, resolve };
        setConflict(pending.current);
      }),
    [],
  );
  useEffect(
    () => () => {
      pending.current?.resolve(false);
      pending.current = null;
    },
    [],
  );
  function finish(overwrite: boolean) {
    pending.current?.resolve(overwrite);
    pending.current = null;
    setConflict(null);
  }
  return {
    compare,
    dialog: conflict ? (
      <SaveConflictDialog conflict={conflict} finish={finish} />
    ) : null,
  };
}

function SaveConflictDialog({
  conflict,
  finish,
}: {
  conflict: Conflict;
  finish: (overwrite: boolean) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function saveCopy() {
    setBusy(true);
    setError("");
    try {
      const fs = await getFileSystem();
      if (await fs.saveFile(null, conflict.local)) finish(false);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      isOpen
      closable={!busy}
      title={t("saveConflict_title")}
      onClose={() => finish(false)}
      className="max-w-4xl"
    >
      <p className="break-all mb-3">
        {t("notifications_confirmOverwrite", { path: conflict.path })}
      </p>
      <div className="grid grid-cols-2 gap-3">
        {(
          [
            ["saveConflict_disk", conflict.disk],
            ["saveConflict_local", conflict.local],
          ] as const
        ).map(([label, value]) => (
          <label className="min-w-0" key={label}>
            {t(label)}
            <textarea
              readOnly
              className="mt-1 block h-56 w-full rounded border border-gray-400/40 bg-transparent p-2 font-mono text-sm"
              value={value}
            />
          </label>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-4">
        <button disabled={busy} onClick={() => finish(false)}>
          {t("common_cancel")}
        </button>
        <button disabled={busy} onClick={() => void saveCopy()}>
          {t("saveConflict_copy")}
        </button>
        <button
          disabled={busy}
          className="rounded bg-red-700 px-3 py-2 text-white"
          onClick={() => finish(true)}
        >
          {t("saveConflict_replace")}
        </button>
      </div>
    </Dialog>
  );
}
