import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp, Search, X } from "lucide-react";
import { useI18n } from "../hooks/useI18n";
import { useAppStore, defaultSettings } from "../store/appStore";
import { getResolvedUiFontFamily } from "../utils/fontSettings";
import { isLinuxPlatform, isMacOSPlatform } from "../utils/platform";
import type { TranslationKey } from "../utils/i18n";
import { isImeComposingEvent } from "../utils/imeKeyboard";
import { guideTopics, type GuideTopic } from "./guideTopics";

export function GuideButton({
  topic,
  compact = false,
}: {
  topic: GuideTopic;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="guide-link"
        aria-haspopup="dialog"
        aria-label={t("writing_help")}
        title={compact ? t("writing_help") : undefined}
        onClick={() => setOpen(true)}
      >
        <CircleHelp size={16} aria-hidden />
        {!compact && t("writing_help")}
      </button>
      {open && <FeatureGuide initial={topic} onClose={() => setOpen(false)} />}
    </>
  );
}

const topics = Object.keys(guideTopics) as GuideTopic[];
export function FeatureGuide({
  initial,
  onClose,
}: {
  initial: GuideTopic;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const settings = useAppStore((s) => s.settings);
  const [current, setCurrent] = useState(initial);
  const [search, setSearch] = useState("");
  const term = search.trim().toLocaleLowerCase();
  const ref = useRef<HTMLDialogElement>(null);
  const results = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0;
  }, [current, term]);
  const describe = (key: TranslationKey) => {
    if (key === "settings_updatesGuide1")
      return t(
        isMacOSPlatform()
          ? "settings_updatesMacGuide1"
          : isLinuxPlatform()
            ? "settings_updatesLinuxGuide1"
            : key,
      );
    if (key === "settings_updatesGuide2")
      return t(
        isMacOSPlatform()
          ? "settings_updatesMacGuide2"
          : isLinuxPlatform()
            ? "settings_updatesLinuxGuide2"
            : key,
      );
    return t(key, {
      shortcut: settings.shortcuts.aiAnalyze,
      now: "{now}",
      nowDatetime: "{now:datetime}",
    });
  };
  const sections = (term ? topics : [current])
    .map((id) => {
      const [label, items] = guideTopics[id];
      const name = t(label);
      const entries = items
        .map(([key, ...body]) => ({
          key,
          title: t(key),
          lines: body.map(describe),
        }))
        .filter(
          ({ title, lines }) =>
            !term ||
            [name, title, ...lines]
              .join(" ")
              .toLocaleLowerCase()
              .includes(term),
        );
      return { id, name, entries };
    })
    .filter((s) => s.entries.length);
  return createPortal(
    <dialog
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={t("writing_help")}
      className="ui-scaled workspace-dialog feature-guide"
      style={
        {
          "--ui-font-size": settings.uiFontSize + "px",
          "--ui-font-scale": settings.uiFontSize / defaultSettings.uiFontSize,
          fontFamily: getResolvedUiFontFamily(settings),
        } as React.CSSProperties
      }
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        // 弹层内的快捷键不传给下层表单或编辑器。
        e.stopPropagation();
        if (e.key === "Escape" && !isImeComposingEvent(e.nativeEvent)) {
          e.preventDefault();
          if (search) setSearch("");
          else onClose();
        }
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <header>
        <h2>{t("writing_help")}</h2>
        <label>
          <Search size={15} aria-hidden />
          <input
            type="search"
            placeholder={t("guide_find")}
            aria-label={t("guide_find")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button type="button" aria-label={t("common_close")} onClick={onClose}>
          <X size={17} />
        </button>
      </header>
      <div className="guide-body">
        <nav aria-label={t("writing_help")}>
          {topics.map((id) => (
            <button
              type="button"
              key={id}
              aria-current={!term && id === current ? "page" : undefined}
              onClick={() => {
                setCurrent(id);
                setSearch("");
              }}
            >
              {t(guideTopics[id][0])}
            </button>
          ))}
        </nav>
        <div ref={results} className="guide-results" tabIndex={0}>
          {!sections.length && <p role="status">{t("guide_noResults")}</p>}
          {sections.map(({ id, name, entries }) => (
            <section key={id}>
              <h3>{name}</h3>
              {entries.map(({ key, title, lines }) => (
                <article key={key}>
                  {title !== name && <h4>{title}</h4>}
                  {lines.map((line, i) => (
                    <p key={i}>{line}</p>
                  ))}
                </article>
              ))}
            </section>
          ))}
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
