import { useMemo } from "react";
import MarkdownIt from "markdown-it";
import { useI18n } from "../hooks/useI18n";
import { useAppStore } from "../store/appStore";
import { openExternalUrl } from "../utils/externalLinks";
import "./ReleaseNotes.css";

// 发布说明可能来自远程更新源，只允许网页链接，不加载远程图片或原始 HTML。
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
markdown.validateLink = (url) => /^https?:\/\//i.test(url);
markdown.renderer.rules.image = (tokens, index) => {
  const token = tokens[index];
  const url = token.attrGet("src") ?? "";
  const label = markdown.utils.escapeHtml(token.content || url);
  return `<a href="${markdown.utils.escapeHtml(url)}">${label}</a>`;
};

export function ReleaseNotes({
  body,
  className = "",
}: {
  body: string;
  className?: string;
}) {
  const { t } = useI18n();
  const notify = useAppStore((state) => state.showNotification);
  const html = useMemo(() => markdown.render(body), [body]);

  return (
    <div
      className={`release-notes ${className}`}
      onClick={(event) => {
        if (!(event.target instanceof Element)) return;
        const link = event.target.closest("a");
        if (!link) return;
        event.preventDefault();
        if (!markdown.validateLink(link.href)) return;
        void openExternalUrl(link.href).catch(() =>
          notify(t("notifications_failedOpenLinkInBrowser"), "error"),
        );
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
