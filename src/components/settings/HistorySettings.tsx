import { useState } from "react";
import { useI18n } from "../../hooks/useI18n";
import { clearHistory } from "../../services/documents/localHistory";
import { useAppStore } from "../../store/appStore";
import { ConfirmDialog } from "../ui/Dialog";

export function ClearLocalHistory() {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const clear = async () => {
    setBusy(true);
    try {
      await clearHistory();
      useAppStore.getState().showNotification(t("history_cleared"), "success");
    } catch {
      useAppStore.getState().showNotification(t("history_clearError"), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        type="button"
        className="text-sm text-red-600 dark:text-red-400"
        disabled={busy}
        onClick={() => setConfirm(true)}
      >
        {t("history_clear")}
      </button>
      <ConfirmDialog
        isOpen={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => void clear()}
        title={t("history_clear")}
        message={t("history_clearConfirm")}
        variant="danger"
      />
    </>
  );
}
