import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { Dialog } from "../ui/Dialog";
import { useI18n } from "../../hooks/useI18n";
import { saveDelivery } from "../../services/delivery";
import { useAppStore, selectContent } from "../../store/appStore";
import { isTauriEnvironment } from "../../types/filesystem";
import {
  hydrateWechatPreviewImages,
  prepareWechatDraftPublish,
  type WechatDraftDefaults,
  type WechatDraftPublishInput,
} from "../../utils/wechatPublish";
import {
  isUsablePreviewDisplaySrc,
  resolvePreviewSource,
} from "../../utils/previewImageCache";
import {
  getClipboardImageFile,
  savePastedCoverImage,
  shouldApplyPastedCoverImage,
} from "../../utils/wechatCoverImage";

interface WechatDraftDialogProps {
  isOpen: boolean;
  isSubmitting: boolean;
  defaults: WechatDraftDefaults | null;
  onClose: () => void;
  onSubmit: (input: WechatDraftPublishInput) => void;
  onPersist?: (input: WechatDraftPublishInput) => void | Promise<void>;
}

export const WechatDraftDialog: React.FC<WechatDraftDialogProps> = ({
  isOpen,
  isSubmitting,
  defaults,
  onClose,
  onSubmit,
  onPersist,
}) => {
  const { t } = useI18n();
  const showNotification = useAppStore((state) => state.showNotification);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [digest, setDigest] = useState("");
  const [contentSourceUrl, setContentSourceUrl] = useState("");
  const [showCoverPic, setShowCoverPic] = useState(true);
  const [coverImagePath, setCoverImagePath] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);
  const edits = useRef<Partial<WechatDraftPublishInput>>({});
  const [coverPreviewSrc, setCoverPreviewSrc] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const previewMarkup = useMemo(() => ({ __html: previewHtml }), [previewHtml]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [unresolvedImages, setUnresolvedImages] = useState<string[]>([]);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const previewRequestId = useRef(0);
  const previewNoteKeyRef = useRef<string | null>(null);
  const hydratedDraftKeyRef = useRef<string | null>(null);

  const files = useAppStore((state) => state.files);
  const rootFolderPath = useAppStore((state) => state.rootFolderPath);
  const currentFilePath = useAppStore((state) => state.currentFilePath);
  const markdownContent = useAppStore(selectContent);
  const settings = useAppStore((state) => state.settings);

  const draftKey = JSON.stringify([currentFilePath, defaults?.account]);
  const previewTitle =
    hydratedDraftKeyRef.current === draftKey
      ? title.trim()
      : (defaults?.title.trim() ?? "");
  const buildInput = (): WechatDraftPublishInput => ({
    title: title.trim(),
    author: author.trim(),
    digest: digest.trim(),
    contentSourceUrl: contentSourceUrl.trim(),
    showCoverPic,
    coverImagePath: coverImagePath.trim(),
    account: defaults?.account,
    palette: defaults?.palette,
    existingDraftMediaId: defaults?.existingDraftMediaId || "",
  });

  function autosave(change: Partial<WechatDraftPublishInput>) {
    if (!currentFilePath || !defaults?.account || isSubmitting) return;
    if (change.title === "") return;
    // 只记录手动编辑的字段，异步选取封面完成时也要保留期间输入的内容。
    edits.current = { ...edits.current, ...change };
    setSaveFailed(
      !saveDelivery(currentFilePath, { ...defaults, ...edits.current }),
    );
  }

  function changeCover(path: string) {
    if (hydratedDraftKeyRef.current !== draftKey) return;
    setCoverImagePath(path);
    autosave({ coverImagePath: path });
  }

  useEffect(() => {
    if (!isOpen) {
      hydratedDraftKeyRef.current = null;
      return;
    }
    if (!defaults) {
      return;
    }

    // 只在切换笔记或账号时重置表单，避免正文刷新覆盖正在编辑的内容。
    if (hydratedDraftKeyRef.current === draftKey) {
      return;
    }
    hydratedDraftKeyRef.current = draftKey;

    edits.current = {};
    setSaveFailed(false);
    setTitle(defaults.title);
    setAuthor(defaults.author);
    setDigest(defaults.digest);
    setContentSourceUrl(defaults.contentSourceUrl);
    setShowCoverPic(defaults.showCoverPic);
    setCoverImagePath(defaults.coverImagePath || "");
    setCoverPreviewSrc("");

    requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  }, [draftKey, defaults, isOpen]);

  useEffect(() => {
    if (
      !isOpen ||
      !coverImagePath ||
      /^https?:\/\//i.test(coverImagePath) ||
      !isTauriEnvironment()
    ) {
      return;
    }
    void invoke("register_allowed_path", {
      path: coverImagePath,
      recursive: false,
    }).catch(() => {
      // Preview/publish will surface a real error if the path is unusable.
    });
  }, [coverImagePath, isOpen]);

  useEffect(() => {
    if (!isOpen || !currentFilePath || !markdownContent) {
      previewNoteKeyRef.current = null;
      setPreviewHtml("");
      setUnresolvedImages([]);
      setPreviewError(false);
      setPreviewLoading(false);
      return;
    }

    if (previewNoteKeyRef.current !== currentFilePath) {
      previewNoteKeyRef.current = currentFilePath;
      setPreviewHtml("");
    }
    const requestId = previewRequestId.current + 1;
    previewRequestId.current = requestId;
    setPreviewLoading(true);
    setPreviewError(false);

    void (async () => {
      try {
        const prepared = await prepareWechatDraftPublish({
          files,
          rootFolderPath,
          currentFilePath,
          markdownContent,
          title: previewTitle,
          palette: defaults?.palette,
          settings,
        });
        if (previewRequestId.current !== requestId) return;
        // 已保存或手动选择的封面优先，预览刷新只补齐空封面。
        setCoverImagePath(
          (current) => current || prepared.defaultCoverImagePath || "",
        );
        const hydrated = await hydrateWechatPreviewImages(
          prepared.previewHtml,
          currentFilePath,
        );
        if (previewRequestId.current !== requestId) return;
        setPreviewHtml(hydrated);
        setUnresolvedImages(prepared.unresolvedImages.filter(Boolean));
      } catch {
        if (previewRequestId.current !== requestId) return;
        setUnresolvedImages([]);
        setPreviewError(true);
      } finally {
        if (previewRequestId.current === requestId) {
          setPreviewLoading(false);
        }
      }
    })();
    return () => {
      if (previewRequestId.current === requestId) {
        previewRequestId.current += 1;
      }
    };
  }, [
    isOpen,
    files,
    rootFolderPath,
    currentFilePath,
    markdownContent,
    previewTitle,
    defaults?.palette,
    settings,
  ]);

  useEffect(() => {
    if (!coverImagePath) {
      setCoverPreviewSrc("");
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const resolved = await resolvePreviewSource(coverImagePath);
        if (!cancelled && isUsablePreviewDisplaySrc(resolved)) {
          setCoverPreviewSrc(resolved);
        }
      } catch {
        if (!cancelled) {
          setCoverPreviewSrc("");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [coverImagePath]);

  const applyCoverFile = async (file: File) => {
    if (!rootFolderPath) {
      showNotification(t("wechatDraftDialog_pasteCoverNeedVault"), "error");
      return;
    }

    try {
      const path = await savePastedCoverImage({
        file,
        rootFolderPath,
        currentFilePath,
        resourceFolder: settings.resourceFolder,
        attachmentLocation: settings.attachmentLocation,
      });
      if (isTauriEnvironment()) {
        await invoke("register_allowed_path", { path, recursive: false });
      }
      changeCover(path);
    } catch (error) {
      console.error("Failed to paste WeChat cover image:", error);
      showNotification(t("wechatDraftDialog_pasteCoverFailed"), "error");
    }
  };

  const handleCoverPaste = (event: React.ClipboardEvent<HTMLElement>) => {
    if (!shouldApplyPastedCoverImage(event.clipboardData, event.target)) {
      return;
    }
    const image = getClipboardImageFile(event.clipboardData);
    if (!image) return;
    event.preventDefault();
    event.stopPropagation();
    void applyCoverFile(image);
  };

  const handleCoverDrop = (event: React.DragEvent<HTMLElement>) => {
    const image = getClipboardImageFile(event.dataTransfer);
    if (!image) return;
    event.preventDefault();
    void applyCoverFile(image);
  };

  const handlePickCover = async () => {
    if (!isTauriEnvironment()) {
      return;
    }

    try {
      const selected = await open({
        multiple: false,
        filters: [
          {
            name: "Images",
            extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp"],
          },
        ],
      });

      const path = typeof selected === "string" ? selected : null;
      if (!path) {
        return;
      }

      await invoke("register_allowed_path", { path, recursive: false });
      changeCover(path);
    } catch (error) {
      console.error("Failed to pick WeChat cover image:", error);
      showNotification(t("wechatDraftDialog_pickCoverFailed"), "error");
    }
  };

  const handleClose = useCallback(() => {
    if (isSubmitting) {
      return;
    }
    onClose();
  }, [isSubmitting, onClose]);

  const handleSubmit = () => {
    const input = buildInput();
    void (async () => {
      try {
        await onPersist?.(input);
      } catch (error) {
        console.error("Failed to persist WeChat draft form:", error);
      }
      onSubmit(input);
    })();
  };

  const canSubmit =
    !isSubmitting &&
    !previewLoading &&
    !previewError &&
    Boolean(title.trim()) &&
    Boolean(coverImagePath.trim()) &&
    unresolvedImages.length === 0;

  return (
    <Dialog
      isOpen={isOpen}
      onClose={handleClose}
      title={t("wechatDraftDialog_title")}
      className="max-w-5xl h-[88vh]"
      contentClassName="flex min-h-0 flex-col overflow-hidden py-3"
      contentScroll={false}
      closable={!isSubmitting}
    >
      <div
        className="publish-form-panel flex min-h-0 flex-1 flex-col overflow-hidden"
        onPaste={handleCoverPaste}
      >
        <div className="wechat-draft-layout">
          <div className="wechat-draft-form min-h-0 min-w-0 space-y-3">
            {defaults?.account && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t("delivery_account")} · {defaults.account}
              </p>
            )}
            {defaults?.existingDraftMediaId && (
              <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/80 px-3 py-2 text-xs leading-5 text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200">
                {t("wechatDraftDialog_updateHint")}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                {t("wechatDraftDialog_titleLabel")}
              </label>
              <input
                ref={titleInputRef}
                type="text"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  autosave({ title: event.target.value.trim() });
                }}
                className="w-full rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 text-sm bg-white dark:bg-white/5 text-gray-900 dark:text-white wechat-draft-field transition-colors"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("wechatDraftDialog_authorLabel")}
                </label>
                <input
                  type="text"
                  value={author}
                  onChange={(event) => {
                    setAuthor(event.target.value);
                    autosave({ author: event.target.value.trim() });
                  }}
                  className="w-full rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 text-sm bg-white dark:bg-white/5 text-gray-900 dark:text-white wechat-draft-field transition-colors"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("wechatDraftDialog_sourceUrlLabel")}
                </label>
                <input
                  type="text"
                  value={contentSourceUrl}
                  onChange={(event) => {
                    setContentSourceUrl(event.target.value);
                    autosave({ contentSourceUrl: event.target.value.trim() });
                  }}
                  placeholder="https://"
                  className="w-full rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 text-sm bg-white dark:bg-white/5 text-gray-900 dark:text-white wechat-draft-field transition-colors"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium text-gray-700 dark:text-gray-300">
                {t("wechatDraftDialog_digestLabel")}
              </label>
              <textarea
                value={digest}
                onChange={(event) => {
                  setDigest(event.target.value);
                  autosave({ digest: event.target.value.trim() });
                }}
                rows={3}
                className="w-full max-h-32 min-h-20 resize-y rounded-xl border border-gray-200 dark:border-white/10 px-3 py-2 text-sm bg-white dark:bg-white/5 text-gray-900 dark:text-white wechat-draft-field transition-colors"
              />
            </div>

            <div
              className="rounded-xl border border-gray-200/70 bg-white/70 px-3 py-3 dark:border-white/10 dark:bg-white/[0.03]"
              data-wechat-cover-drop
              onDragOver={(event) => {
                if (getClipboardImageFile(event.dataTransfer)) {
                  event.preventDefault();
                }
              }}
              onDrop={handleCoverDrop}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex-1 min-w-56">
                  <div className="text-sm font-semibold text-gray-900 dark:text-white">
                    {t("wechatDraftDialog_coverLabel")}
                  </div>
                  <p className="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
                    {t("wechatDraftDialog_coverDesc")}
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    checked={showCoverPic}
                    onChange={(event) => {
                      setShowCoverPic(event.target.checked);
                      autosave({ showCoverPic: event.target.checked });
                    }}
                    className="h-4 w-4 rounded border-gray-300 text-accent-DEFAULT focus:ring-accent-DEFAULT/30"
                  />
                  {t("wechatDraftDialog_showCover")}
                </label>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-3">
                {coverPreviewSrc ? (
                  <img
                    src={coverPreviewSrc}
                    alt=""
                    className="h-14 w-14 shrink-0 rounded-lg object-cover ring-1 ring-black/10 dark:ring-white/10"
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    void handlePickCover();
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-gray-200/70 bg-white/85 px-4 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-black/5 dark:border-white/10 dark:bg-white/[0.03] dark:text-gray-200 dark:hover:bg-white/10"
                >
                  {t("wechatDraftDialog_pickCover")}
                </button>
                <span className="min-w-0 flex-1 truncate text-xs text-gray-500 dark:text-gray-400">
                  {coverImagePath || t("wechatDraftDialog_coverEmpty")}
                </span>
              </div>
            </div>
          </div>

          <aside
            className="wechat-draft-preview-pane"
            aria-label={t("wechatDraftDialog_previewTitle")}
          >
            <div className="mb-2">
              <div className="text-sm font-semibold text-gray-900 dark:text-white">
                {t("wechatDraftDialog_previewTitle")}
              </div>
              <p className="mt-1 text-xs leading-5 text-gray-500 dark:text-gray-400">
                {t("wechatDraftDialog_previewHint")}
              </p>
            </div>
            <div className="wechat-phone-frame" aria-busy={previewLoading}>
              {previewLoading && !previewHtml ? (
                <p className="wechat-phone-empty">
                  {t("wechatDraftDialog_previewLoading")}
                </p>
              ) : previewError && !previewHtml ? (
                <p className="wechat-phone-empty">
                  {t("wechatDraftDialog_previewFailed")}
                </p>
              ) : previewHtml ? (
                <div
                  className="wechat-phone-preview"
                  dangerouslySetInnerHTML={previewMarkup}
                />
              ) : (
                <p className="wechat-phone-empty">
                  {t("wechatDraftDialog_previewFailed")}
                </p>
              )}
            </div>
            {previewError && previewHtml ? (
              <p
                role="alert"
                className="mt-2 text-xs text-amber-700 dark:text-amber-200"
              >
                {t("wechatDraftDialog_previewFailed")}
              </p>
            ) : null}
          </aside>
        </div>

        <div className="wechat-draft-footer mt-2 flex shrink-0 flex-col items-end gap-1.5 border-t border-gray-200/50 pt-2 dark:border-white/10">
          <div className="wechat-draft-tips w-full text-left">
            <p className="text-[11px] leading-4 text-gray-500 dark:text-gray-400">
              {t("wechatDraftDialog_desc")} {t("wechatDraftDialog_ipHint")}
            </p>
            {unresolvedImages.length > 0 ? (
              <p className="mt-1 text-[11px] leading-4 text-amber-700 dark:text-amber-200">
                {t("wechatDraftDialog_unresolvedImages")}
              </p>
            ) : null}
          </div>
          {!coverImagePath.trim() ? (
            <p className="w-full text-right text-xs leading-5 text-amber-700 dark:text-amber-200">
              {t("wechatDraftDialog_coverRequired")}
            </p>
          ) : null}
          {saveFailed && <p role="alert">{t("delivery_error")}</p>}
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={handleClose}
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gray-100 dark:bg-gray-800 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-200 transition-colors hover:bg-gray-200 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {t("common_cancel")}
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={!canSubmit}
              className="inline-flex items-center gap-1.5 rounded-xl bg-black dark:bg-white px-5 py-2 text-sm font-medium text-white dark:text-black transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 shadow-sm"
            >
              {isSubmitting
                ? t("toolbar_publishing")
                : t("wechatDraftDialog_submit")}
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
