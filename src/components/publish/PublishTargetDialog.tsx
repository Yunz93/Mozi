import { GuideButton } from "../FeatureGuide";
import { useEffect, useState, useRef, useMemo } from "react";
import { Copy, Download, Settings2 } from "lucide-react";
import { Dialog } from "../ui/Dialog";
import { useI18n } from "../../hooks/useI18n";
import { useAppStore, selectContent } from "../../store/appStore";
import {
  buildDeliveryDocument,
  deliveryDraft,
  readDelivery,
  saveDelivery,
  listAccounts,
  palettes,
  type Account,
  type Delivery,
  type Palette,
} from "../../services/delivery";
import {
  prepareWechatDraftPublish,
  extractWechatDraftDefaults,
} from "../../utils/wechatPublish";
import { prepareExportImages } from "../../utils/export/images";
import { saveExportFile } from "../../utils/export/core";

interface PublishTargetDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSimpleBlog: (delivery: Delivery) => void;
  onSelectWechatDraft: (delivery: Delivery) => void;
  onExportPdf?: () => void;
  onShareLongImage?: () => void;
}

export function PublishTargetDialog(props: PublishTargetDialogProps) {
  const path = useAppStore((s) => s.currentFilePath);
  if (!props.isOpen || !path) return null;
  return <DeliveryCenter key={path} path={path} {...props} />;
}

async function copyArticle(body: HTMLElement) {
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([body.innerHTML], { type: "text/html" }),
        "text/plain": new Blob([body.innerText], { type: "text/plain" }),
      }),
    ]);
  } catch {
    const selection = window.getSelection();
    if (!selection) throw new Error("Clipboard unavailable");
    const range = document.createRange();
    range.selectNodeContents(body);
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      if (!document.execCommand("copy"))
        throw new Error("Clipboard unavailable");
    } finally {
      selection.removeAllRanges();
    }
  }
}

function DeliveryCenter({
  path,
  onClose,
  onSelectSimpleBlog,
  onSelectWechatDraft,
  onExportPdf,
  onShareLongImage,
}: PublishTargetDialogProps & { path: string }) {
  const { t } = useI18n();
  const settings = useAppStore((s) => s.settings);
  const files = useAppStore((s) => s.files);
  const rootFolderPath = useAppStore((s) => s.rootFolderPath);
  const markdownContent = useAppStore(selectContent);
  const original = useMemo(
    () => extractWechatDraftDefaults(markdownContent, path),
    [markdownContent, path],
  );
  const primary = settings.wechatAppId.trim();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [account, setAccount] = useState(primary);
  const [first] = useState(
    () => deliveryDraft(path, primary) ?? deliveryDraft(path, ""),
  );
  const [title, setTitle] = useState(first?.title ?? original.title);
  const [palette, setPalette] = useState<Palette>(first?.palette ?? "ink");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [blog, setBlog] = useState(false);
  const [preview, setPreview] = useState<{
    html: string;
    missing: number;
    links: boolean;
  } | null>(null);
  const [error, setError] = useState(false);
  const article = useRef<HTMLDivElement>(null);
  const receipts = useMemo(() => readDelivery(path).receipts, [path]);
  const delivery = { title: title.trim(), path, palette, account };
  const connected = blog ? !!settings.blogRepoUrl.trim() : !!account;
  const blocked =
    !delivery.title || !preview || !!preview.missing || busy || loading;
  useEffect(() => {
    let cancelled = false;
    void listAccounts()
      .then((items) => {
        if (!cancelled) setAccounts(items.filter(([id]) => id !== primary));
      })
      .catch(() => {
        if (!cancelled) setNotice(t("delivery_accountFailure"));
      });
    return () => {
      cancelled = true;
    };
  }, [primary, t]);

  function changeAccount(id: string) {
    const draft = deliveryDraft(path, id) ?? deliveryDraft(path, "");
    setAccount(id);
    setTitle(draft?.title ?? original.title);
    setPalette(draft?.palette ?? "ink");
    setNotice("");
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    const timer = setTimeout(async () => {
      try {
        const result = await prepareWechatDraftPublish({
          files,
          rootFolderPath,
          currentFilePath: path,
          markdownContent,
          settings,
          palette,
          title,
        });
        if (cancelled) return;
        const node = document.createElement("div");
        node.innerHTML = result.previewHtml;
        await prepareExportImages(node, path, { files, rootFolderPath });
        if (cancelled) return;
        let missing = result.unresolvedImages.length;
        node.querySelectorAll("img").forEach((img) => {
          img.removeAttribute("data-original-src");
          if (
            !/^(data:image\/|https?:\/\/)/i.test(img.getAttribute("src") || "")
          ) {
            img.removeAttribute("src");
            if (!result.unresolvedImages.length) missing++;
          }
        });
        setPreview({
          html: node.innerHTML,
          missing,
          links: !!result.localLinkCount,
        });
      } catch {
        if (!cancelled) {
          setError(true);
          setPreview(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 130);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [files, rootFolderPath, path, markdownContent, settings, palette, title]);

  function save() {
    const previous = deliveryDraft(path, account);
    const ok = saveDelivery(path, {
      ...original,
      existingDraftMediaId:
        account === primary ? original.existingDraftMediaId : "",
      ...previous,
      ...delivery,
    });
    setNotice(t(ok ? "delivery_saved" : "delivery_error"));
  }
  async function output(copy: boolean) {
    if (!article.current || blocked) return;
    setBusy(true);
    setNotice("");
    try {
      if (copy) {
        await copyArticle(article.current);
        setNotice(t("pref_copied"));
      } else {
        const filename = delivery.title
          .replace(/[\\/:*?"<>|]/g, "-")
          .slice(0, 100);
        const saved = await saveExportFile({
          content: buildDeliveryDocument(
            delivery.title,
            settings.language,
            article.current.innerHTML,
          ),
          filename,
          defaultExtension: ".html",
          mimeType: "text/html;charset=utf-8",
          description: "HTML",
        });
        if (saved !== null) setNotice(t("notifications_htmlExported"));
      }
    } catch {
      setNotice(
        t(copy ? "delivery_copyFailed" : "notifications_exportHtmlFailed"),
      );
    } finally {
      setBusy(false);
    }
  }
  function configure() {
    onClose();
    useAppStore.getState().setSettingsOpen(true, blog ? "general" : "wechat");
  }
  return (
    <Dialog
      headerAction={<GuideButton compact topic="general" />}
      isOpen
      onClose={onClose}
      title={t("publish_targetTitle")}
      className="max-w-5xl h-[88vh]"
      contentClassName="flex flex-col"
      contentScroll={false}
    >
      <div className="delivery-layout">
        <section className="delivery-form">
          <label>
            {t("delivery_title")}
            <input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setNotice("");
              }}
            />
          </label>
          <div>
            <div className="mb-2">{t("delivery_theme")}</div>
            <div className="delivery-row">
              {(Object.keys(palettes) as Palette[]).map((id) => (
                <button
                  key={id}
                  aria-pressed={palette === id}
                  onClick={() => {
                    setPalette(id);
                    setNotice("");
                  }}
                >
                  <i style={{ background: palettes[id] }} />
                  {t(`delivery_${id}`)}
                </button>
              ))}
            </div>
          </div>
          {error && <p role="alert">{t("delivery_failed")}</p>}
          {!!preview?.missing && (
            <p role="alert">
              {t("delivery_missing", { count: String(preview.missing) })}
            </p>
          )}
          {preview?.links && <p>{t("delivery_local")}</p>}
          <div className="delivery-row">
            <button
              className="delivery-main"
              disabled={blocked}
              onClick={() => void output(true)}
            >
              <Copy size={15} />
              {t("delivery_copy")}
            </button>
            <button disabled={blocked} onClick={() => void output(false)}>
              <Download size={15} />
              {t("delivery_html")}
            </button>
            <button disabled={!delivery.title} onClick={save}>
              {t("delivery_save")}
            </button>
          </div>
          {notice && <p role="status">{notice}</p>}
          <div className="delivery-row">
            <span>{t("delivery_original")}</span>
            {onExportPdf && (
              <button
                onClick={() => {
                  onClose();
                  onExportPdf();
                }}
              >
                PDF
              </button>
            )}
            {onShareLongImage && (
              <button
                onClick={() => {
                  onClose();
                  onShareLongImage();
                }}
              >
                {t("delivery_image")}
              </button>
            )}
          </div>
          <hr />
          <strong>{t("delivery_submit")}</strong>
          <div className="delivery-row">
            {[false, true].map((isBlog) => (
              <button
                className="flex-1"
                key={String(isBlog)}
                aria-pressed={blog === isBlog}
                onClick={() => {
                  setBlog(isBlog);
                  setNotice("");
                }}
              >
                {t(
                  isBlog
                    ? "publish_targetSimpleBlog"
                    : "publish_targetWechatDraft",
                )}
              </button>
            ))}
          </div>
          {!blog && accounts.length > 0 && (
            <label>
              {t("delivery_account")}
              <select
                value={account}
                onChange={(e) => changeAccount(e.target.value)}
              >
                <option value={primary}>
                  {t("delivery_default")} {primary}
                </option>
                {accounts.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name} · {id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {blog && <p>{t("guide_publish")}</p>}
          {!connected && <p>{t("delivery_noAccount")}</p>}
          <div className="delivery-row">
            {connected && (
              <button
                className="delivery-main"
                disabled={blog ? !delivery.title : blocked}
                onClick={() =>
                  blog
                    ? onSelectSimpleBlog(delivery)
                    : onSelectWechatDraft(delivery)
                }
              >
                {t(
                  blog
                    ? "publish_targetSimpleBlog"
                    : "publish_targetWechatDraft",
                )}{" "}
                →
              </button>
            )}
            <button onClick={configure}>
              <Settings2 size={15} />
              {t("delivery_connect")}
            </button>
          </div>
          <details>
            <summary>
              {t("delivery_history")} · {receipts.length}
            </summary>
            {receipts.length === 0 && <p>{t("delivery_empty")}</p>}
            {receipts.map((entry, i) => (
              <p key={i}>
                {entry.title} ·{" "}
                {accounts.find(([id]) => id === entry.target)?.[1] ||
                  entry.target}{" "}
                · {new Date(entry.at).toLocaleString()}
              </p>
            ))}
          </details>
        </section>
        <section className="delivery-pane">
          <p>{t("delivery_preview")}</p>
          <article
            aria-busy={loading}
            ref={article}
            onClick={(event) => event.preventDefault()}
          >
            <h1
              style={{
                color: palettes[palette],
                fontSize: "26px",
                lineHeight: 1.4,
                margin: "0 0 20px",
                fontWeight: 650,
              }}
            >
              {title}
            </h1>
            {preview ? (
              <div dangerouslySetInnerHTML={{ __html: preview.html }} />
            ) : (
              <p>{t(error ? "delivery_failed" : "delivery_busy")}</p>
            )}
          </article>
        </section>
      </div>
    </Dialog>
  );
}
