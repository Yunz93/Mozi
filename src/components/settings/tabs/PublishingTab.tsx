import { invoke } from "@tauri-apps/api/core";
import { listAccounts, type Account } from "../../../services/delivery";
import React, { useEffect, useRef, useState } from "react";
import { isTauriEnvironment } from "../../../types/filesystem";
import {
  isValidOrEmptyBlogRepoUrl,
  isValidOrEmptyBlogSiteUrl,
  normalizeBlogRepoUrl,
  normalizeBlogSiteUrl,
} from "../../../utils/blogRepo";
import { useI18n } from "../../../hooks/useI18n";
import type { SettingsTabProps } from "../types";
import { useSecureSettings } from "../useSecureSettings";
import {
  checkSimpleBlogConnection,
  type BlogConnectionResult,
} from "../../../services/publishingConnectionService";
import { readSecureSetting } from "../../../services/secureSettingsService";
import type { TranslationKey } from "../../../utils/i18n";

type PublishingTargetTab = "simpleBlog" | "wechat";

export const PublishingTab: React.FC<
  SettingsTabProps & { initialTarget?: PublishingTargetTab }
> = ({ initialTarget = "simpleBlog", settings, onUpdateSettings }) => {
  const { t } = useI18n();
  const {
    handleSecureSettingChange,
    renderSecureSaveState,
    getSecureSaveState,
  } = useSecureSettings(onUpdateSettings);
  const [activeTab, setActiveTab] =
    useState<PublishingTargetTab>(initialTarget);
  const [showGithubToken, setShowGithubToken] = useState(false);
  const [showWechatSecret, setShowWechatSecret] = useState(false);
  const [blogCheck, setBlogCheck] = useState<BlogConnectionResult | null>(null);
  const [wechatCheck, setWechatCheck] = useState<TranslationKey | null>(null);
  const [checking, setChecking] = useState(false);
  const checkGenerationRef = useRef(0);
  const desktop = isTauriEnvironment();
  const checkButtonClass =
    "inline-flex min-h-10 items-center rounded-xl bg-accent-DEFAULT/10 px-4 py-2 text-sm font-medium text-gray-900 hover:bg-accent-DEFAULT/20 active:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-DEFAULT dark:text-gray-100 disabled:cursor-not-allowed disabled:opacity-50 transition-colors";

  useEffect(() => {
    checkGenerationRef.current += 1;
    setBlogCheck(null);
    setWechatCheck(null);
    setChecking(false);
    return () => {
      // 配置变化或离开设置后，旧检查不能覆盖新状态。
      checkGenerationRef.current += 1;
    };
  }, [
    activeTab,
    settings.blogRepoUrl,
    settings.blogGithubToken,
    settings.wechatAppId,
    settings.wechatAppSecret,
  ]);

  const handleBlogCheck = async () => {
    if (checking) return;
    const generation = ++checkGenerationRef.current;
    setChecking(true);
    setBlogCheck(null);
    const result = await checkSimpleBlogConnection(
      settings.blogRepoUrl,
      settings.blogGithubToken ?? "",
    );
    if (generation !== checkGenerationRef.current) return;
    setBlogCheck(result);
    setChecking(false);
  };

  const handleWechatCheck = async () => {
    if (checking) return;
    const secretState = getSecureSaveState("wechatAppSecret");
    if (!settings.wechatAppId.trim()) {
      setWechatCheck("publishCheck_missingAppId");
      return;
    }
    if (!settings.wechatAppSecret?.trim()) {
      setWechatCheck("publishCheck_missingAppSecret");
      return;
    }
    if (secretState === "saving") {
      return;
    }
    if (secretState === "error") {
      setWechatCheck("publishCheck_secretNotSaved");
      return;
    }
    const generation = ++checkGenerationRef.current;
    setChecking(true);
    setWechatCheck(null);
    try {
      const saved = await readSecureSetting("wechatAppSecret");
      if (generation !== checkGenerationRef.current) return;
      setWechatCheck(
        saved.trim() === settings.wechatAppSecret.trim()
          ? "publishCheck_wechatReady"
          : "publishCheck_secretNotSaved",
      );
    } catch {
      if (generation !== checkGenerationRef.current) return;
      setWechatCheck("publishCheck_secretCheckFailed");
    } finally {
      if (generation === checkGenerationRef.current) setChecking(false);
    }
  };

  const renderSimpleBlogPanel = () => (
    <div className="rounded-2xl border border-gray-200/70 bg-white/70 px-4 py-4 dark:border-white/10 dark:bg-white/[0.03]">
      <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
        {t("settings_simpleBlogSectionTitle")}
      </h4>
      <p className="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
        {t("settings_simpleBlogSectionDesc")}
      </p>

      <div className="mt-4 space-y-4">
        <div>
          <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t("settings_blogRepoUrl")}
          </label>
          <input
            type="text"
            value={settings.blogRepoUrl}
            onChange={(e) => onUpdateSettings({ blogRepoUrl: e.target.value })}
            onBlur={() => {
              const normalized = normalizeBlogRepoUrl(settings.blogRepoUrl);
              if (normalized && normalized !== settings.blogRepoUrl) {
                onUpdateSettings({ blogRepoUrl: normalized });
              }
            }}
            placeholder={t("settings_blogRepoUrlPlaceholder")}
            className={`w-full rounded-xl border px-3 py-2 text-sm transition-all focus:outline-none bg-white dark:bg-white/5 ${
              isValidOrEmptyBlogRepoUrl(settings.blogRepoUrl)
                ? "border-gray-200 dark:border-white/10"
                : "border-red-500 dark:border-red-500"
            }`}
          />
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t("settings_blogRepoUrlDesc")}
          </p>
          {settings.blogRepoUrl &&
            !isValidOrEmptyBlogRepoUrl(settings.blogRepoUrl) && (
              <p className="mt-1.5 flex items-center gap-1 text-xs text-red-500">
                <svg
                  className="h-3 w-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                {t("settings_blogRepoUrlInvalid")}
              </p>
            )}
        </div>

        <div>
          <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t("settings_githubToken")}
          </label>
          <div className="relative">
            <input
              type={showGithubToken ? "text" : "password"}
              value={settings.blogGithubToken ?? ""}
              onChange={(e) =>
                handleSecureSettingChange("blogGithubToken", e.target.value)
              }
              placeholder="github_pat_xxx..."
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-gray-200 px-3 py-2 pr-10 text-sm font-mono transition-all focus:outline-none dark:border-white/10 dark:bg-white/5"
            />
            <button
              type="button"
              onClick={() => setShowGithubToken((value) => !value)}
              className="absolute inset-y-0 right-3 flex items-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              title={
                showGithubToken
                  ? t("settings_hideToken")
                  : t("settings_showToken")
              }
              aria-label={
                showGithubToken
                  ? t("settings_hideToken")
                  : t("settings_showToken")
              }
            >
              {showGithubToken ? (
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              ) : (
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t("settings_githubTokenDesc")}
          </p>
          <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
            {t("settings_githubTokenPermission")}
          </p>
          {renderSecureSaveState("blogGithubToken")}
        </div>

        <div>
          <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t("settings_blogSiteUrl")}
          </label>
          <input
            type="text"
            value={settings.blogSiteUrl}
            onChange={(e) => onUpdateSettings({ blogSiteUrl: e.target.value })}
            onBlur={() => {
              const normalized = normalizeBlogSiteUrl(settings.blogSiteUrl);
              if (normalized && normalized !== settings.blogSiteUrl) {
                onUpdateSettings({ blogSiteUrl: normalized });
              }
            }}
            placeholder={t("settings_blogSiteUrlPlaceholder")}
            className={`w-full rounded-xl border px-3 py-2 text-sm transition-all focus:outline-none bg-white dark:bg-white/5 ${
              isValidOrEmptyBlogSiteUrl(settings.blogSiteUrl)
                ? "border-gray-200 dark:border-white/10"
                : "border-red-500 dark:border-red-500"
            }`}
          />
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t("settings_blogSiteUrlDesc")}
          </p>
          {settings.blogSiteUrl &&
            !isValidOrEmptyBlogSiteUrl(settings.blogSiteUrl) && (
              <p className="mt-1.5 flex items-center gap-1 text-xs text-red-500">
                <svg
                  className="h-3 w-3"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                {t("settings_blogSiteUrlInvalid")}
              </p>
            )}
        </div>
        <div className="space-y-2 border-t border-gray-200/50 pt-4 dark:border-white/10">
          <button
            type="button"
            className={checkButtonClass}
            disabled={checking || !desktop}
            onClick={() => void handleBlogCheck()}
          >
            {checking
              ? t("publishCheck_checking")
              : t("publishCheck_connection")}
          </button>
          <div
            role="status"
            aria-live="polite"
            aria-busy={checking}
            className="space-y-1 text-xs leading-5 [overflow-wrap:anywhere]"
          >
            {blogCheck?.repository ? (
              <p className="text-green-700 dark:text-green-400">
                {t("publishCheck_repository", {
                  repository: blogCheck.repository,
                })}
              </p>
            ) : null}
            {blogCheck?.branch ? (
              <p className="text-green-700 dark:text-green-400">
                {t("publishCheck_branch", { branch: blogCheck.branch })}
              </p>
            ) : null}
            {blogCheck?.errorKind ? (
              <p
                className={
                  blogCheck.status === "warning"
                    ? "text-amber-700 dark:text-amber-300"
                    : "text-red-600 dark:text-red-400"
                }
              >
                {t(`publishCheck_${blogCheck.errorKind}`)}
              </p>
            ) : null}
          </div>
          <p className="text-xs leading-5 text-gray-500 dark:text-gray-400">
            {t("publishCheck_readOnlyHint")}
          </p>
        </div>
      </div>
    </div>
  );

  const renderWechatPanel = () => (
    <div className="rounded-2xl border border-gray-200/70 bg-white/70 px-4 py-4 dark:border-white/10 dark:bg-white/[0.03]">
      <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
        {t("settings_wechatSectionTitle")}
      </h4>
      <p className="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
        {t("settings_wechatSectionDesc")}
      </p>

      <div className="mt-4 space-y-4">
        <div>
          <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t("settings_wechatAppId")}
          </label>
          <input
            type="text"
            value={settings.wechatAppId}
            onChange={(e) => onUpdateSettings({ wechatAppId: e.target.value })}
            placeholder={t("settings_wechatAppIdPlaceholder")}
            autoComplete="off"
            spellCheck={false}
            className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono transition-all focus:outline-none dark:border-white/10 dark:bg-white/5"
          />
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t("settings_wechatAppIdDesc")}
          </p>
        </div>

        <div>
          <label className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t("settings_wechatAppSecret")}
          </label>
          <div className="relative">
            <input
              type={showWechatSecret ? "text" : "password"}
              value={settings.wechatAppSecret ?? ""}
              onChange={(e) =>
                handleSecureSettingChange("wechatAppSecret", e.target.value)
              }
              placeholder={t("settings_wechatAppSecretPlaceholder")}
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-xl border border-gray-200 px-3 py-2 pr-10 text-sm font-mono transition-all focus:outline-none dark:border-white/10 dark:bg-white/5"
            />
            <button
              type="button"
              onClick={() => setShowWechatSecret((value) => !value)}
              className="absolute inset-y-0 right-3 flex items-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              title={
                showWechatSecret
                  ? t("settings_hideToken")
                  : t("settings_showToken")
              }
              aria-label={
                showWechatSecret
                  ? t("settings_hideToken")
                  : t("settings_showToken")
              }
            >
              {showWechatSecret ? (
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              ) : (
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
            </button>
          </div>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t("settings_wechatAppSecretDesc")}
          </p>
          <p className="mt-1.5 text-xs text-gray-500 dark:text-gray-400">
            {t("settings_wechatAppSecretHint")}
          </p>
          {renderSecureSaveState("wechatAppSecret")}
        </div>

        <div className="space-y-2 border-t border-gray-200/50 pt-4 dark:border-white/10">
          <button
            type="button"
            className={checkButtonClass}
            disabled={
              checking ||
              !desktop ||
              getSecureSaveState("wechatAppSecret") === "saving"
            }
            onClick={() => void handleWechatCheck()}
          >
            {checking
              ? t("publishCheck_checking")
              : t("publishCheck_configuration")}
          </button>
          <div
            role="status"
            aria-live="polite"
            aria-busy={checking}
            className="text-xs leading-5"
          >
            {wechatCheck ? (
              <p
                className={
                  wechatCheck === "publishCheck_wechatReady"
                    ? "text-green-700 dark:text-green-400"
                    : "text-amber-700 dark:text-amber-300"
                }
              >
                {t(wechatCheck)}
              </p>
            ) : null}
          </div>
          <p className="text-xs leading-5 text-gray-500 dark:text-gray-400">
            {t("publishCheck_wechatHint")}
          </p>
        </div>

        {desktop && <WechatAccounts primary={settings.wechatAppId.trim()} />}
        <div className="rounded-2xl border border-gray-200/70 bg-gray-50/80 px-4 py-3 text-xs leading-6 text-gray-600 dark:border-white/10 dark:bg-white/[0.04] dark:text-gray-300">
          <p>{t("settings_wechatGuide1")}</p>
          <p className="mt-2">{t("settings_wechatGuide2")}</p>
          <p className="mt-2">{t("settings_wechatGuide3")}</p>
        </div>
      </div>
    </div>
  );

  const tabs: Array<{ id: PublishingTargetTab; label: string }> = [
    { id: "simpleBlog", label: t("settings_publishingTabSimpleBlog") },
    { id: "wechat", label: t("settings_publishingTabWechat") },
  ];

  return (
    <div className="space-y-4 animate-fade-in-02s">
      <div>
        <h3 className="mb-4 text-base font-semibold text-gray-900 dark:text-white">
          {t("settings_publishingTitle")}
        </h3>

        <div
          className="mb-4 flex gap-2 overflow-x-auto pb-1"
          role="tablist"
          aria-label={t("settings_publishingTitle")}
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;

            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 rounded-xl px-3 py-2 text-sm font-medium transition-all ${
                  isActive
                    ? "bg-gray-900 text-white shadow-sm dark:bg-white dark:text-black"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-white/5 dark:text-gray-300 dark:hover:bg-white/10"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div role="tabpanel">
          {activeTab === "simpleBlog"
            ? renderSimpleBlogPanel()
            : renderWechatPanel()}
        </div>

        {!isTauriEnvironment() && (
          <p className="mt-4 rounded-xl border border-yellow-200/70 bg-yellow-50 px-3 py-2 text-xs text-yellow-800 dark:border-yellow-500/20 dark:bg-yellow-500/10 dark:text-yellow-200">
            {t("settings_desktopPublishOnly")}
          </p>
        )}
      </div>
    </div>
  );
};

function WechatAccounts({ primary }: { primary: string }) {
  const { t } = useI18n();
  const [items, setItems] = useState<Account[]>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [appId, setAppId] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let cancelled = false;
    void listAccounts()
      .then((accounts) => {
        if (!cancelled) setItems(accounts);
      })
      .catch(() => {
        if (!cancelled) setMessage(t("delivery_accountFailure"));
      });
    return () => {
      cancelled = true;
    };
  }, [t]);
  const id = appId.trim();
  const valid =
    !!name.trim() &&
    !!secret.trim() &&
    /^[a-zA-Z0-9]+$/.test(id) &&
    id !== primary &&
    (!!selected || !items.some(([key]) => key === id));
  function choose(key: string) {
    setSelected(key);
    setName(items.find(([k]) => k === key)?.[1] ?? "");
    setAppId(key);
    setSecret("");
    setMessage("");
  }
  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await invoke("save_wechat_account", {
        appId: id,
        name: name.trim(),
        secret: secret.trim(),
      });
      setItems((old) => [...old.filter(([k]) => k !== id), [id, name.trim()]]);
      setSelected(id);
      setSecret("");
      setMessage(t("delivery_accountSaved"));
    } catch {
      setMessage(t("delivery_accountFailure"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="account-editor border-t border-black/10 pt-4 text-sm dark:border-white/10">
      <summary className="cursor-pointer font-medium">
        {t("delivery_add")} · {items.length}
      </summary>
      <fieldset disabled={busy} className="grid gap-3 mt-3">
        <select
          aria-label={t("delivery_account")}
          value={selected}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">{t("delivery_newAccount")}</option>
          {items.map(([key, label]) => (
            <option value={key} key={key}>
              {label} · {key}
            </option>
          ))}
        </select>
        <label>
          {t("delivery_name")}
          <input
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t("settings_wechatAppId")}
          <input
            autoComplete="off"
            disabled={!!selected}
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
          />
        </label>
        <label>
          {t("settings_wechatAppSecret")}
          <input
            type="password"
            autoComplete="new-password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </label>
        <button type="button" disabled={!valid} onClick={() => void save()}>
          {t("delivery_saveAccount")}
        </button>
        {message && <p role="status">{message}</p>}
      </fieldset>
    </details>
  );
}
