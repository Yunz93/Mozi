import { useEffect, useState } from "react";
import { ReleaseNotes } from "./ReleaseNotes";
import releaseBody from "../../.github/release-body.md?raw";
import { useI18n } from "../hooks/useI18n";
import { getInstalledAppVersion } from "../services/updaterService";
import {
  getCurrentAppWindowLabel,
  isPrimaryAppWindow,
} from "../utils/appWindow";
import { Dialog } from "./ui/Dialog";

// 与 GitHub 发布共用随包说明，版本号由弹窗标题统一展示。
const notes = releaseBody.replace(/^\s*##\s+{{VERSION}}\s*/, "").trim();
const seenKey = (version: string) => `mozi:whats-new:seen:${version}`;

export function WhatsNewDialog({ ready }: { ready: boolean }) {
  const { t } = useI18n();
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    if (!ready || !notes) {
      setVersion(null);
      return;
    }
    let cancelled = false;
    async function checkVersion() {
      const label = await getCurrentAppWindowLabel();
      if (cancelled || !isPrimaryAppWindow(label)) return;
      const installed = await getInstalledAppVersion();
      if (cancelled || !installed || localStorage.getItem(seenKey(installed)))
        return;
      setVersion(installed);
    }
    void checkVersion().catch((error) => {
      console.warn("无法读取新版本说明状态", error);
    });
    return () => {
      cancelled = true;
    };
  }, [ready]);

  const visible = ready && !!version;
  useEffect(() => {
    // 只在弹窗实际显示后记录，加载失败或引导未完成时不消耗首次提示。
    if (!visible || !version) return;
    try {
      localStorage.setItem(seenKey(version), "1");
    } catch (error) {
      console.warn("无法保存新版本说明状态", error);
    }
  }, [visible, version]);

  const close = () => setVersion(null);
  return (
    <Dialog
      isOpen={visible}
      onClose={close}
      title={t("whatsNew_title", { version: version ?? "" })}
      className="max-w-xl"
      contentScroll={false}
      contentClassName="flex flex-col"
    >
      {version && (
        <ReleaseNotes
          body={notes.replaceAll("{{VERSION}}", version)}
          className="min-h-0 overflow-y-auto pr-2"
        />
      )}
      <div className="mt-5 flex shrink-0 justify-end border-t border-[var(--workspace-divider)] pt-4">
        <button
          type="button"
          className="workspace-dialog-primary rounded-lg px-5 py-2 text-sm font-medium"
          onClick={close}
        >
          {t("whatsNew_dismiss")}
        </button>
      </div>
    </Dialog>
  );
}
