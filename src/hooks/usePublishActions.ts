import { deliveryDraft, saveDelivery } from "../services/delivery";
import { flushDocumentIfDirty } from "../services/filesystem/flushActiveDocument";
import { useShallow } from "zustand/react/shallow";
import { useCallback, useRef } from "react";
import { useAppStore } from "../store/appStore";
import { hydrateSensitiveSettingsIntoStore } from "../services/secureSettingsService";
import { updateFrontmatter } from "../utils/frontmatter";
import { type Frontmatter } from "../types";
import {
  applySimpleBlogPublishInput,
  buildSimpleBlogPostUrl,
  prepareSimpleBlogPublish,
  ensureSimpleBlogPublishBinding,
  validateSimpleBlogPublishSource,
  SIMPLE_BLOG_PUBLISH_SOURCE_ERROR,
  SIMPLE_BLOG_PUBLISH_DUPLICATE_SOURCE_ERROR,
  type SimpleBlogPublishInput,
} from "../utils/simpleBlogPublish";
import {
  applyWechatDraftPublishInput,
  prepareWechatDraftPublish,
  type WechatDraftPublishInput,
} from "../utils/wechatPublish";
import { replaceLocalImagesWithHostingForPublish } from "../utils/publishLocalImagesToHosting";
import {
  isImageHostingConfigured,
  shouldAbortSimpleBlogPublishForMissingHosting,
} from "../utils/publish/markdownAssetPipeline";
import { getFileSystem, isTauriEnvironment } from "../types/filesystem";
import {
  isValidBlogRepoUrl,
  isValidBlogSiteUrl,
  normalizeBlogRepoUrl,
  normalizeBlogSiteUrl,
} from "../utils/blogRepo";
import { refreshDocumentUpdateTime } from "../utils/metadataFields";
import { getErrorMessage } from "../utils/errorHandler";
import { getWechatErrorNotificationDuration } from "../utils/wechatPublishErrors";
import { localizeKnownError, t, type TranslationKey } from "../utils/i18n";
import { findFileInTree } from "../utils/fileTree";
import { isMarkdownFile } from "../utils/fileTypes";
import { flushActiveEditorPendingChanges } from "../utils/editorSelectionBridge";
import { acquireDocumentWrite } from "../services/filesystem/documentWriteQueue";
import { notifyVaultFileSaved } from "../services/vault/linkIndexEvents";
import { sameDocumentText } from "../utils/documentText";

// Publishing can legitimately take a while (image uploads, GitHub tree
// writes). Keep the timeout generous - a premature timeout is worse than a
// slow publish because the backend command keeps running either way.
const PUBLISH_TIMEOUT_MS = 120000;

/** 发布写回前比对：当前内容已偏离快照则放弃覆盖。 */
export function shouldApplyPublishWriteback(
  currentContent: string | undefined,
  expectedContent: string,
): boolean {
  return currentContent === expectedContent;
}

/**
 * Thrown when the UI stops waiting for a publish command. The backend
 * invocation is NOT cancelled and may still succeed remotely, so callers
 * must not roll back local publish state on this error.
 */
class PublishTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PublishTimeoutError";
  }
}

/**
 * Encapsulates blog and WeChat publish actions.
 * Split out of useExportActions to keep export and publish concerns separate.
 */
export function usePublishActions(
  forceSave: (
    contentOverride?: string,
    options?: {
      formatBeforeSave?: boolean;
      trigger?: "auto" | "manual" | "system";
    },
  ) => Promise<boolean>,
) {
  const {
    files,
    activeTabId,
    settings,
    setContentForFile,
    setPublishing,
    showNotification,
  } = useAppStore(
    useShallow((state) => ({
      files: state.files,
      activeTabId: state.activeTabId,
      settings: state.settings,
      setContentForFile: state.setContentForFile,
      setPublishing: state.setPublishing,
      showNotification: state.showNotification,
    })),
  );
  const publishInFlightRef = useRef<Promise<unknown> | null>(null);

  const invokePublishWithTimeout = useCallback(
    async <T>(
      command: string,
      payload: Record<string, unknown>,
      onSuccess?: (result: T) => void,
    ): Promise<T> => {
      if (publishInFlightRef.current) {
        const lang = useAppStore.getState().settings.language;
        throw new Error(t(lang, "notifications_publishInProgress"));
      }

      const { invoke } = await import("@tauri-apps/api/core");

      let timeoutId: number | null = null;
      // 超时后仍跟踪远端结果，避免重试时重复创建草稿。
      const publishPromise = invoke<T>(command, payload).then((result) => {
        onSuccess?.(result);
        return result;
      });
      publishInFlightRef.current = publishPromise;
      const clearInFlight = () => {
        if (publishInFlightRef.current === publishPromise) {
          publishInFlightRef.current = null;
        }
      };
      // 两条分支都消费结果，避免 finally 派生出无人接收的拒绝。
      void publishPromise.then(clearInFlight, clearInFlight);

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(() => {
          const lang = useAppStore.getState().settings.language;
          reject(
            new PublishTimeoutError(t(lang, "notifications_publishTimeout")),
          );
        }, PUBLISH_TIMEOUT_MS);
      });

      try {
        return await Promise.race([publishPromise, timeoutPromise]);
      } finally {
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
        }
      }
    },
    [],
  );

  const backfillFrontmatter = useCallback(
    async (
      fileId: string,
      filePath: string,
      updates: Frontmatter,
      backfillFailedKey: TranslationKey,
    ) => {
      const originRoot = useAppStore.getState().rootFolderPath;
      const release = await acquireDocumentWrite(filePath);
      try {
        const fs = await getFileSystem();
        while (true) {
          flushActiveEditorPendingChanges();
          const state = useAppStore.getState();
          const node = findFileInTree(state.files, fileId);
          if (
            state.rootFolderPath !== originRoot ||
            !state.openTabs.includes(fileId) ||
            node?.path !== filePath
          )
            return false;
          const source = state.fileContents[fileId];
          if (source === undefined) return false;
          const diskContent = await fs.readFile(filePath);
          if (!sameDocumentText(diskContent, state.lastSavedContent[fileId])) {
            state.showNotification(
              t(settings.language, "notifications_publishContentChangedDuring"),
              "warning",
            );
            return false;
          }
          // 读取磁盘期间继续输入或切库时，重新取得上下文再合并。
          const afterRead = useAppStore.getState();
          if (
            afterRead.rootFolderPath !== originRoot ||
            !afterRead.openTabs.includes(fileId)
          )
            return false;
          if (afterRead.fileContents[fileId] !== source) continue;
          const linkedContent = refreshDocumentUpdateTime(
            updateFrontmatter(source, updates),
          );
          // 元数据先合入缓冲，后续排队的保存也会取得同一份最新内容。
          state.updateTabContent(fileId, linkedContent);
          if (fs.writeFileIfUnchanged) {
            if (
              !(await fs.writeFileIfUnchanged(
                filePath,
                linkedContent,
                diskContent,
              ))
            ) {
              state.showNotification(
                t(
                  settings.language,
                  "notifications_publishContentChangedDuring",
                ),
                "warning",
              );
              return false;
            }
          } else await fs.writeFile(filePath, linkedContent);
          notifyVaultFileSaved(filePath, linkedContent);
          flushActiveEditorPendingChanges();
          const latest = useAppStore.getState();
          if (
            latest.rootFolderPath !== originRoot ||
            !latest.openTabs.includes(fileId)
          ) {
            return true;
          }
          latest.markAsSaved(fileId, linkedContent);
          // 慢写盘期间的新输入继续合并保存，绝不标成旧快照已保存。
          if (latest.fileContents[fileId] !== linkedContent) continue;
          return true;
        }
      } catch (error) {
        console.error("Failed to backfill publish metadata:", error);
        useAppStore
          .getState()
          .showNotification(t(settings.language, backfillFailedKey), "error");
        return false;
      } finally {
        release();
      }
    },
    [settings.language],
  );

  const persistWechatDraftForm = useCallback(
    async (input: WechatDraftPublishInput) => {
      flushActiveEditorPendingChanges();
      const state = useAppStore.getState();
      const tabId = state.activeTabId;
      if (!tabId) {
        return;
      }
      const latestContent = state.fileContents[tabId];
      if (latestContent === undefined) {
        return;
      }
      let nextContent: string;
      try {
        nextContent = applyWechatDraftPublishInput(latestContent, input);
      } catch (error) {
        console.error("Failed to apply WeChat draft form:", error);
        return;
      }
      if (nextContent === latestContent) {
        return;
      }

      // 先合并到编辑缓冲，再通过同一个保存队列写盘，避免旧写入覆盖新输入。
      state.setContentForFile(tabId, nextContent);
      if (!findFileInTree(state.files, tabId)) {
        return;
      }

      try {
        await forceSave(nextContent, { trigger: "system" });
      } catch (error) {
        // 保存失败时保留当前缓冲和未保存状态，不把旧快照写回。
        console.error("Failed to persist WeChat draft form:", error);
      }
    },
    [forceSave],
  );

  const handlePublishSimpleBlog = useCallback(
    async (input: SimpleBlogPublishInput) => {
      const hydratedSettings = await hydrateSensitiveSettingsIntoStore();
      const targetTabId = activeTabId;
      const language = hydratedSettings.language;

      if (!targetTabId) {
        showNotification(t(language, "notifications_noFileToPublish"), "error");
        return false;
      }

      if (!isTauriEnvironment()) {
        showNotification(
          t(language, "notifications_desktopPublishOnly"),
          "error",
        );
        return false;
      }

      if (!hydratedSettings.blogRepoUrl.trim()) {
        showNotification(
          t(language, "notifications_setBlogRepoFirst"),
          "error",
        );
        return false;
      }

      if (!isValidBlogRepoUrl(hydratedSettings.blogRepoUrl)) {
        showNotification(
          t(language, "notifications_setValidBlogRepoFirst"),
          "error",
        );
        return false;
      }

      if (!hydratedSettings.blogSiteUrl.trim()) {
        showNotification(
          t(language, "notifications_setBlogSiteFirst"),
          "error",
        );
        return false;
      }

      if (!isValidBlogSiteUrl(hydratedSettings.blogSiteUrl)) {
        showNotification(
          t(language, "notifications_setValidBlogSiteFirst"),
          "error",
        );
        return false;
      }

      if (!hydratedSettings.blogGithubToken?.trim()) {
        showNotification(
          t(language, "notifications_setGithubTokenFirst"),
          "error",
        );
        return false;
      }

      if (!input.title.trim()) {
        showNotification(
          t(language, "notifications_noContentToPublish"),
          "error",
        );
        return false;
      }

      const currentContent = useAppStore.getState().fileContents[targetTabId];
      if (!currentContent) {
        showNotification(
          t(language, "notifications_noContentToPublish"),
          "error",
        );
        return false;
      }

      const activeFile = findFileInTree(files, targetTabId);
      if (!activeFile) {
        showNotification(t(language, "notifications_noFileToPublish"), "error");
        return false;
      }

      if (!isMarkdownFile(activeFile.name)) {
        showNotification(
          t(language, "notifications_exportMarkdownOnly"),
          "error",
        );
        return false;
      }

      const normalizedBlogRepoUrl = normalizeBlogRepoUrl(
        hydratedSettings.blogRepoUrl,
      );
      const normalizedBlogSiteUrl = normalizeBlogSiteUrl(
        hydratedSettings.blogSiteUrl,
      );
      const blogGithubToken = hydratedSettings.blogGithubToken.trim();

      setPublishing(true);
      let publishCheckpointContent: string | null = null;
      let lastWrittenByUs = currentContent;

      try {
        // Keep the local note unpublished until the remote publish succeeds.
        // `prepareSimpleBlogPublish` still stamps `is_publish: true` onto the
        // uploaded markdown payload so the remote post is marked correctly.
        publishCheckpointContent = currentContent;

        const { invoke } = await import("@tauri-apps/api/core");
        const sourceRoot = useAppStore.getState().rootFolderPath;
        const sourceCheckedContent = await validateSimpleBlogPublishSource(
          currentContent,
          activeFile.path,
          useAppStore.getState().files,
          (path) => invoke<string>("read_file_prefix", { path }),
          normalizedBlogRepoUrl,
          normalizedBlogSiteUrl,
        );
        const checkedState = useAppStore.getState();
        // 读头期间可能发生输入、切库或移动；不能继续用旧快照强制保存。
        if (
          checkedState.rootFolderPath !== sourceRoot ||
          findFileInTree(checkedState.files, targetTabId)?.path !==
            activeFile.path ||
          !shouldApplyPublishWriteback(
            checkedState.fileContents[targetTabId],
            currentContent,
          )
        ) {
          showNotification(
            t(language, "notifications_publishContentChangedDuring"),
            "warning",
          );
          return false;
        }
        const boundContent = ensureSimpleBlogPublishBinding(
          sourceCheckedContent,
          activeFile.path,
          normalizedBlogRepoUrl,
          normalizedBlogSiteUrl,
        );
        const contentWithMeta = applySimpleBlogPublishInput(
          boundContent,
          input,
        );
        // 失败回滚也必须保留发布身份，避免远端成功但响应丢失后重试创建另一篇。
        publishCheckpointContent = boundContent;
        const contentBeforeMeta =
          useAppStore.getState().fileContents[targetTabId] ?? currentContent;
        if (shouldApplyPublishWriteback(contentBeforeMeta, currentContent)) {
          setContentForFile(targetTabId, contentWithMeta);
          lastWrittenByUs = contentWithMeta;
        } else {
          showNotification(
            t(language, "notifications_publishContentChangedDuring"),
            "warning",
          );
        }

        const saved = await forceSave(contentWithMeta, { trigger: "system" });
        if (!saved) {
          showNotification(
            t(language, "notifications_saveBeforePublishFailed"),
            "error",
          );
          return false;
        }

        const storeState = useAppStore.getState();
        const contentToPublish =
          storeState.fileContents[targetTabId] ?? contentWithMeta;
        const latestFiles = storeState.files;
        const latestRootFolderPath = storeState.rootFolderPath;

        let markdownForPublish = contentToPublish;
        const hostingConfigured = isImageHostingConfigured(hydratedSettings);
        if (
          hostingConfigured ||
          shouldAbortSimpleBlogPublishForMissingHosting({
            imageHostingConfigured: hostingConfigured,
            hasLocalImages: true,
          })
        ) {
          const hostingResult = await replaceLocalImagesWithHostingForPublish(
            contentToPublish,
            {
              files: latestFiles,
              rootFolderPath: latestRootFolderPath,
              currentFilePath: activeFile.path,
              settings: hydratedSettings,
            },
          );

          if (!hostingResult.ok) {
            if (hostingResult.reason === "hosting_not_configured") {
              // 图床未配置：交给仓库资源管线处理本地图片
            } else {
              showNotification(
                t(language, "notifications_imageUploadFailed", {
                  error: hostingResult.message,
                }),
                "error",
              );
              return false;
            }
          } else {
            markdownForPublish = hostingResult.markdown;
          }
        }
        if (markdownForPublish !== contentToPublish) {
          const beforeHostingContent =
            useAppStore.getState().fileContents[targetTabId] ??
            contentToPublish;

          if (
            !shouldApplyPublishWriteback(beforeHostingContent, contentToPublish)
          ) {
            showNotification(
              t(language, "notifications_publishContentChangedDuring"),
              "warning",
            );
          } else {
            setContentForFile(targetTabId, markdownForPublish);
            lastWrittenByUs = markdownForPublish;
            const savedHosting = await forceSave(markdownForPublish, {
              trigger: "system",
            });
            if (!savedHosting) {
              if (
                shouldApplyPublishWriteback(
                  useAppStore.getState().fileContents[targetTabId],
                  markdownForPublish,
                )
              ) {
                setContentForFile(targetTabId, beforeHostingContent);
              }
              showNotification(
                t(language, "notifications_saveBeforePublishFailed"),
                "error",
              );
              return false;
            }
            markdownForPublish =
              useAppStore.getState().fileContents[targetTabId] ??
              markdownForPublish;
          }
        }

        const prepared = await prepareSimpleBlogPublish({
          files: latestFiles,
          blogSiteUrl: normalizedBlogSiteUrl,
          rootFolderPath: latestRootFolderPath,
          currentFilePath: activeFile.path,
          markdownContent: markdownForPublish,
          markdownStylePreset: storeState.settings.markdownStylePreset,
        });

        if (prepared.unresolvedImages.length > 0) {
          console.warn(
            "[publish] unresolved local images:",
            prepared.unresolvedImages,
          );
        }

        await invokePublishWithTimeout<{ deploymentUrl?: string | null }>(
          "publish_simple_blog",
          {
            request: {
              blogRepoUrl: normalizedBlogRepoUrl,
              blogGithubToken,
              postRelativePath: prepared.postRelativePath,
              assetDirectoryRelativePath: prepared.assetDirectoryRelativePath,
              markdownContent: prepared.markdownContent,
              assets: prepared.assets,
              publishId: prepared.publishId,
              legacySlug: prepared.legacySlug,
            },
          },
          () => {
            saveDelivery(activeFile.path, undefined, {
              at: Date.now(),
              target: normalizedBlogSiteUrl,
              title: input.title,
              channel: "blog",
            });
          },
        );

        const publishedUrl = buildSimpleBlogPostUrl(
          normalizedBlogSiteUrl,
          prepared.markdownContent,
          prepared.postRelativePath,
        );

        // Remote publish succeeded — now write local publish markers.
        const backfilled = await backfillFrontmatter(
          targetTabId,
          activeFile.path,
          {
            is_publish: true,
            ...(publishedUrl ? { link: publishedUrl } : {}),
            mozi_blog_legacy_slug: null,
          },
          "notifications_publishBackfillFailed",
        );

        if (!backfilled) {
          showNotification(
            t(language, "notifications_publishBackfillFailed"),
            "warning",
          );
          return true;
        }

        if (!publishedUrl) {
          showNotification(
            t(language, "notifications_publishUrlBuildFailed"),
            "warning",
          );
          return true;
        }

        if (prepared.unresolvedImages.length > 0) {
          // The publish itself succeeded; missing images are a warning, not an error.
          showNotification(
            t(language, "notifications_publishSuccessWithMissingImages", {
              count: String(prepared.unresolvedImages.length),
            }),
            "warning",
          );
        } else {
          showNotification(
            t(language, "notifications_publishSuccess"),
            "success",
          );
        }
        return true;
      } catch (error) {
        console.error("Failed to publish blog:", error);
        if (error instanceof PublishTimeoutError) {
          // Backend may still succeed remotely. Local note stays unpublished
          // until the user re-publishes or we confirm; avoid forging success.
          showNotification(
            t(language, "notifications_publishResultUnknown"),
            "warning",
          );
          return false;
        }
        if (publishCheckpointContent !== null && targetTabId) {
          const latest = useAppStore.getState().fileContents[targetTabId];
          if (
            shouldApplyPublishWriteback(latest, lastWrittenByUs) &&
            latest !== publishCheckpointContent
          ) {
            setContentForFile(targetTabId, publishCheckpointContent);
            await forceSave(publishCheckpointContent, { trigger: "system" });
          } else if (!shouldApplyPublishWriteback(latest, lastWrittenByUs)) {
            showNotification(
              t(language, "notifications_publishContentChangedDuring"),
              "warning",
            );
          }
        }
        const message =
          error instanceof Error
            ? localizeKnownError(language, error.message)
            : t(language, "notifications_publishFailed");
        showNotification(
          message,
          "error",
          error instanceof Error &&
            [
              SIMPLE_BLOG_PUBLISH_SOURCE_ERROR,
              SIMPLE_BLOG_PUBLISH_DUPLICATE_SOURCE_ERROR,
            ].includes(error.message)
            ? 15000
            : undefined,
        );
        return false;
      } finally {
        setPublishing(false);
      }
    },
    [
      activeTabId,
      backfillFrontmatter,
      files,
      forceSave,
      invokePublishWithTimeout,
      setContentForFile,
      setPublishing,
      showNotification,
    ],
  );

  const handlePublishWechatDraft = useCallback(
    async (input: WechatDraftPublishInput) => {
      let hydratedSettings;
      try {
        hydratedSettings = await hydrateSensitiveSettingsIntoStore();
      } catch (error) {
        console.error("Failed to load WeChat publish settings:", error);
        showNotification(
          t(
            useAppStore.getState().settings.language,
            "notifications_wechatPublishFailed",
          ),
          "error",
        );
        return false;
      }
      const targetTabId = activeTabId;

      if (!targetTabId) {
        showNotification(
          t(hydratedSettings.language, "notifications_noFileToPublish"),
          "error",
        );
        return false;
      }

      if (!isTauriEnvironment()) {
        showNotification(
          t(hydratedSettings.language, "notifications_desktopPublishOnly"),
          "error",
        );
        return false;
      }

      const account = hydratedSettings.wechatAppId.trim();
      if (!account) {
        showNotification(
          t(hydratedSettings.language, "notifications_setWechatAppIdFirst"),
          "error",
        );
        return false;
      }

      if (input.account != null && input.account.trim() !== account) {
        showNotification(
          t(hydratedSettings.language, "notifications_wechatAccountChanged"),
          "error",
        );
        return false;
      }

      const secret = hydratedSettings.wechatAppSecret?.trim();
      if (!secret) {
        showNotification(
          t(hydratedSettings.language, "notifications_setWechatAppSecretFirst"),
          "error",
        );
        return false;
      }

      if (!input.coverImagePath.trim()) {
        showNotification(
          t(hydratedSettings.language, "notifications_setWechatCoverFirst"),
          "error",
        );
        return false;
      }

      const currentContent = useAppStore.getState().fileContents[targetTabId];
      if (!currentContent) {
        showNotification(
          t(hydratedSettings.language, "notifications_noContentToPublish"),
          "error",
        );
        return false;
      }

      const activeFile = findFileInTree(files, targetTabId);
      if (!activeFile) {
        showNotification(
          t(hydratedSettings.language, "notifications_noFileToPublish"),
          "error",
        );
        return false;
      }

      if (!isMarkdownFile(activeFile.name)) {
        showNotification(
          t(hydratedSettings.language, "notifications_exportMarkdownOnly"),
          "error",
        );
        return false;
      }

      setPublishing(true);
      try {
        const saved = await flushDocumentIfDirty(targetTabId);
        const storeState = useAppStore.getState();
        if (
          !saved ||
          storeState.activeTabId !== targetTabId ||
          storeState.fileContents[targetTabId] !== currentContent
        ) {
          showNotification(
            t(
              hydratedSettings.language,
              "notifications_saveBeforePublishFailed",
            ),
            "error",
          );
          return false;
        }
        const prepared = await prepareWechatDraftPublish({
          files: storeState.files,
          rootFolderPath: storeState.rootFolderPath,
          currentFilePath: activeFile.path,
          markdownContent: currentContent,
          palette: input.palette,
          title: input.title.trim(),
          settings: storeState.settings,
        });

        if (prepared.unresolvedImages.length > 0) {
          showNotification(
            t(hydratedSettings.language, "notifications_unresolvedImages", {
              count: String(prepared.unresolvedImages.length),
            }),
            "error",
          );
          return false;
        }

        const { invoke } = await import("@tauri-apps/api/core");
        const pathsToAllow = [
          input.coverImagePath.trim(),
          ...prepared.imageAssets.map(
            (asset) => asset.sourcePath?.trim() || "",
          ),
        ].filter((path) => Boolean(path) && !/^https?:\/\//i.test(path));
        await Promise.all(
          pathsToAllow.map((path) =>
            invoke("register_allowed_path", { path, recursive: false }).catch(
              () => {},
            ),
          ),
        );

        if (useAppStore.getState().settings.wechatAppId.trim() !== account) {
          showNotification(
            t(hydratedSettings.language, "notifications_wechatAccountChanged"),
            "error",
          );
          return false;
        }
        let recorded = false;
        await invokePublishWithTimeout<{ mediaId: string }>(
          "publish_wechat_draft",
          {
            request: {
              wechatAppId: account,
              wechatAppSecret: secret,
              draftMediaId:
                deliveryDraft(activeFile.path, account)?.existingDraftMediaId ||
                input.existingDraftMediaId?.trim() ||
                null,
              title: input.title.trim(),
              author: input.author.trim() || null,
              digest: input.digest.trim() || null,
              contentSourceUrl: input.contentSourceUrl.trim() || null,
              showCoverPic: input.showCoverPic,
              coverImagePath: input.coverImagePath.trim(),
              contentHtml: prepared.contentHtml,
              imageAssets: prepared.imageAssets,
            },
          },
          (result) => {
            recorded = saveDelivery(
              activeFile.path,
              { ...input, account },
              {
                at: Date.now(),
                title: input.title,
                target: account,
                channel: "wechat",
                mediaId: result.mediaId,
              },
            );
          },
        );
        if (!recorded) {
          showNotification(
            t(hydratedSettings.language, "delivery_remote"),
            "warning",
          );
          return true;
        }
        showNotification(
          t(hydratedSettings.language, "notifications_wechatDraftSuccess"),
          "success",
        );
        return true;
      } catch (error) {
        console.error("Failed to publish WeChat draft:", error);
        if (error instanceof PublishTimeoutError) {
          showNotification(
            t(hydratedSettings.language, "notifications_publishResultUnknown"),
            "warning",
          );
          return false;
        }
        const rawMessage = getErrorMessage(error);
        const message = rawMessage
          ? localizeKnownError(hydratedSettings.language, rawMessage)
          : t(hydratedSettings.language, "notifications_wechatPublishFailed");
        showNotification(
          message,
          "error",
          getWechatErrorNotificationDuration(rawMessage),
        );
        return false;
      } finally {
        setPublishing(false);
      }
    },
    [
      activeTabId,
      files,
      invokePublishWithTimeout,
      setPublishing,
      showNotification,
    ],
  );

  return {
    handlePublishSimpleBlog,
    handlePublishWechatDraft,
    persistWechatDraftForm,
  };
}
