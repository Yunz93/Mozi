import React, { useEffect, useState } from "react";
import { FileText, FolderOpen, PencilLine, FileUp } from "lucide-react";
import { isTauriEnvironment } from "../types/filesystem";
import { useI18n } from "../hooks/useI18n";
import { listLocalDrafts } from "../services/documents/localDrafts";

function Scene() {
  return (
    <svg
      viewBox="0 0 800 186"
      preserveAspectRatio="xMidYMax slice"
      className="start-scene"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="start-ink" x2="0" y2="1">
          <stop stopColor="currentColor" stopOpacity=".34" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".02" />
        </linearGradient>
      </defs>
      <circle cx="554" cy="73" r="33" fill="#cb7049" opacity=".83" />
      <path
        d="M0 51 Q67 35 106 70T210 78L269 53L295 57L341 31L371 39L399 58L439 62L477 81L525 73L556 95L688 62L800 72V141H0"
        fill="url(#start-ink)"
        opacity=".55"
      />
      <path
        d="M0 57L59 61L93 78L118 74L185 101L226 92L271 104L343 78L378 88L411 76L453 92L517 102L576 99L614 83L639 85L705 67L731 68L800 32V142H0"
        fill="url(#start-ink)"
      />
      <path
        d="M0 87L45 81L108 109L144 110L238 125L35 139H0M800 70L759 73L709 91L655 116L572 126L800 139"
        fill="currentColor"
        opacity=".46"
      />
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <path d="M363 54q6 -4 10 2q4 -7 11 -6M394 39q4 -3 7 2q3 -5 8 -3" />
        <path
          d="M0 135h340m48 0h412M99 148h157m281 -7h97m-233 26h92m-208-13h54m364-1h95M105 160h82"
          strokeOpacity=".3"
        />
        <path
          stroke="#d88e66"
          d="M531 139h50m-40 7h21m-14 6h19m-29 6h11"
          opacity=".55"
        />
      </g>
      <path
        fill="currentColor"
        d="M421 141l16 1h17l24-3 -10 7h-38zm10 0 4-8h17l7 8h-3l-5-6h-15l-3 6zM466 140v-12h2v12z"
      />
      <path d="M464 133l14 13" stroke="currentColor" />
      <circle cx="467" cy="126" r="2.4" fill="currentColor" />
    </svg>
  );
}

export const KnowledgeBaseOnboarding: React.FC<{
  uiScaleStyle: React.CSSProperties;
  uiFontFamily: string;
  onOpen: () => void;
  onOpenFile: () => void;
  onSkip?: () => void;
  onStart?: () => void;
  onResume?: (path: string) => void;
  embedded?: boolean;
  vault?: boolean;
}> = ({
  uiScaleStyle,
  uiFontFamily,
  onOpen,
  onOpenFile,
  onSkip,
  onStart,
  onResume,
  embedded,
  vault,
}) => {
  const { t } = useI18n();
  const [recent, setRecent] = useState<
    Awaited<ReturnType<typeof listLocalDrafts>>
  >([]);
  const canResume = Boolean(onResume);
  useEffect(() => {
    if (!canResume) return;
    let active = true;
    void listLocalDrafts()
      .then((items) => {
        if (active) setRecent(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canResume]);
  return (
    <div
      className={
        "workspace-startup start-shell " +
        (embedded ? "h-full flex-1" : "ui-scaled min-h-screen")
      }
      style={{ ...uiScaleStyle, fontFamily: uiFontFamily }}
    >
      <section className="workspace-startup-panel start-sheet">
        <div className="flex items-center justify-center gap-2 font-semibold text-lg">
          <span className="app-logo size-8" aria-hidden />
          墨知
        </div>
        <Scene />
        <h1>{t("start_title")}</h1>
        {onStart && (
          <p>
            {t(
              vault
                ? "start_vaultHint"
                : isTauriEnvironment()
                  ? "start_hint"
                  : "start_browserHint",
            )}
          </p>
        )}

        <div className="start-actions">
          {onStart && (
            <button className="workspace-startup-open" onClick={onStart}>
              <PencilLine size={16} />
              {t(vault ? "start_new" : "start_now")}
            </button>
          )}
          <button
            className={onStart ? undefined : "workspace-startup-open"}
            onClick={onOpenFile}
          >
            <FileUp size={16} />
            {t("app_openFile")}
          </button>
          <button onClick={onOpen}>
            <FolderOpen size={16} />
            {t("app_openKnowledgeBase")}
          </button>
        </div>
        {recent.length > 0 && (
          <div className="start-list">
            <strong>{t("start_drafts")}</strong>
            {recent.map((item) => (
              <button
                key={item.path}
                title={item.path}
                onClick={() => onResume?.(item.path)}
              >
                <FileText size={15} />
                {item.name}
              </button>
            ))}
          </div>
        )}
        {onSkip && (
          <button
            className="mt-4 text-sm workspace-startup-description hover:underline"
            onClick={onSkip}
          >
            {t("app_skipForNow")}
          </button>
        )}
      </section>
    </div>
  );
};
