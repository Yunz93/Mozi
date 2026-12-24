import { escapeHtml } from "../utils/export/core";
import { invoke } from "@tauri-apps/api/core";
import { isTauriEnvironment } from "../types/filesystem";
import type { WechatDraftPublishInput } from "../utils/wechatPublish";

export const palettes = {
  ink: "#a65f43",
  bamboo: "#187362",
  night: "#354f75",
} as const;
export type Palette = keyof typeof palettes;
export interface Delivery {
  path: string;
  title: string;
  palette: Palette;
  account: string;
}
export type Account = [string, string];
export async function listAccounts(): Promise<Account[]> {
  if (!isTauriEnvironment()) return [];
  const result = await invoke<Account[]>("list_wechat_accounts");
  return Array.isArray(result)
    ? result.filter(
        (item) =>
          Array.isArray(item) &&
          item.length === 2 &&
          item.every((field) => typeof field === "string"),
      )
    : [];
}
type Receipt = {
  at: number;
  title: string;
  target: string;
  channel: "wechat" | "blog";
  mediaId?: string;
};
type Ledger = {
  receipts: Receipt[];
  drafts: Record<string, WechatDraftPublishInput>;
};
const storageKey = (path: string) => "mozi-delivery-v1/" + path;
export function readDelivery(path: string): Ledger {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey(path)) || "null");
    if (
      data &&
      Array.isArray(data.receipts) &&
      data.drafts &&
      typeof data.drafts === "object"
    )
      return data;
  } catch {
    /* 存储不可用时仍允许复制和导出。 */
  }
  return { receipts: [], drafts: {} };
}
export function saveDelivery(
  path: string,
  draft?: WechatDraftPublishInput,
  receipt?: Receipt,
) {
  const data = readDelivery(path);
  if (draft) {
    const {
      account = "",
      palette,
      title,
      author,
      digest,
      contentSourceUrl,
      showCoverPic,
      coverImagePath,
      existingDraftMediaId,
    } = draft;
    data.drafts["id:" + account] = {
      account,
      palette,
      title,
      author,
      digest,
      contentSourceUrl,
      showCoverPic,
      coverImagePath,
      existingDraftMediaId: receipt?.mediaId || existingDraftMediaId,
    };
  }
  if (receipt) data.receipts = [receipt, ...data.receipts].slice(0, 50);
  try {
    localStorage.setItem(storageKey(path), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
export function deliveryDraft(path: string, account: string) {
  return readDelivery(path).drafts["id:" + account];
}

/** 交付预览已内联图片和排版，直接生成文档，避免再次请求资源或等待窗口重绘。 */
export function buildDeliveryDocument(
  title: string,
  language: string,
  articleHtml: string,
) {
  return `<!doctype html>
<html lang="${escapeHtml(language)}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>body{margin:0 auto;padding:36px 24px;max-width:720px;background:white;color:#333;font-family:system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}pre{overflow:auto}</style>
</head>
<body><article>${articleHtml}</article></body>
</html>`;
}
