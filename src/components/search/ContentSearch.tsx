import { useShallow } from "zustand/react/shallow";
import React, { useState, useEffect, useRef } from "react";
import { useAppStore, selectContent } from "../../store/appStore";
import {
  focusEditorRangeByOffset,
  getActiveEditorSelection,
  getActiveEditorView,
} from "../../utils/editorSelectionBridge";
import { useI18n } from "../../hooks/useI18n";
import { isLargeFile } from "../../utils/performance";
import { ViewMode } from "../../types";
import { isImeComposingEvent, isPlainEnterKey } from "../../utils/imeKeyboard";

interface ContentSearchProps {
  onClose: () => void;
}

export interface SearchMatch {
  index: number;
  length: number;
}

export const MAX_MATCHES = 5000;

export function buildSearchRegex(
  text: string,
  options: { caseSensitive: boolean; useRegex: boolean; wholeWord: boolean },
): RegExp | null {
  let pattern = options.useRegex
    ? text
    : text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (options.wholeWord) {
    const word = "[\\p{L}\\p{M}\\p{N}_]";
    pattern = `(?<!${word})(?:${pattern})(?!${word})`;
  }
  try {
    const flags = options.caseSensitive ? "g" : "gi";
    return new RegExp(pattern, options.wholeWord ? flags + "u" : flags);
  } catch {
    return null;
  }
}

/** 在文档中查找匹配，不做逐匹配的 split("\\n")，避免大文档卡死。 */
export function findContentSearchMatches(
  content: string,
  searchText: string,
  options: { caseSensitive: boolean; useRegex: boolean; wholeWord: boolean },
): { matches: SearchMatch[]; truncated: boolean } {
  if (!searchText || !content) return { matches: [], truncated: false };

  const regex = buildSearchRegex(searchText, options);
  if (!regex) return { matches: [], truncated: false };

  const matches: SearchMatch[] = [];
  let truncated = false;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    if (match[0].length === 0) {
      // Unicode 模式下从代理对中间继续会退回同一个空匹配。
      const codePoint = content.codePointAt(regex.lastIndex);
      regex.lastIndex +=
        regex.unicode && codePoint && codePoint > 0xffff ? 2 : 1;
      continue;
    }

    matches.push({
      index: match.index,
      length: match[0].length,
    });

    if (matches.length >= MAX_MATCHES) {
      truncated = true;
      break;
    }
  }

  return { matches, truncated };
}

/** 内容变化后保留最接近旧 offset 的匹配下标。 */
export function findClosestMatchIndex(
  matches: SearchMatch[],
  targetOffset: number,
): number {
  if (matches.length === 0) return 0;
  let best = 0;
  let bestDist = Math.abs(matches[0].index - targetOffset);
  for (let i = 1; i < matches.length; i++) {
    const dist = Math.abs(matches[i].index - targetOffset);
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  }
  return best;
}

/** 使用完整匹配的捕获组和原文上下文展开原生替换串标记。 */
function expandSearchReplacement(
  match: RegExpExecArray,
  replacement: string,
): string {
  return replacement.replace(
    /\$(\$|&|`|'|\d{1,2}|<[^>]*>)/g,
    (token, key: string) => {
      if (key === "$") return "$";
      if (key === "&") return match[0];
      if (key === "`") return match.input.slice(0, match.index);
      if (key === "'") return match.input.slice(match.index + match[0].length);
      if (key.startsWith("<")) {
        return match.groups ? (match.groups[key.slice(1, -1)] ?? "") : token;
      }
      const index = Number(key);
      if (index > 0 && index < match.length) return match[index] ?? "";
      // $12 在不足十二个捕获组时按 $1 加字符 2 处理。
      const firstIndex = Number(key[0]);
      if (key.length === 2 && firstIndex > 0 && firstIndex < match.length) {
        return (match[firstIndex] ?? "") + key[1];
      }
      return token;
    },
  );
}

function focusCurrentMatch(match: SearchMatch) {
  focusEditorRangeByOffset(match.index, match.index + match.length, {
    alignTopRatio: 0.3,
    focus: false,
  });
}

/**
 * Content search component with find and replace functionality
 */
export const ContentSearch: React.FC<ContentSearchProps> = ({ onClose }) => {
  const { t } = useI18n();
  const content = useAppStore(selectContent);
  const { setContent, activeTabId } = useAppStore(
    useShallow((state) => ({
      setContent: state.setContent,
      activeTabId: state.activeTabId,
    })),
  );
  const [searchText, setSearchText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [result, setResult] = useState<{
    identity: string;
    tabId: string | null;
    source: string;
    matches: SearchMatch[];
    truncated: boolean;
  } | null>(null);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const searchIdentity = JSON.stringify([
    searchText,
    caseSensitive,
    useRegex,
    wholeWord,
  ]);
  const isCurrent =
    result?.identity === searchIdentity &&
    result.tabId === activeTabId &&
    result.source === content;
  const matches = result?.matches ?? [];
  const canUseMatches = isCurrent && matches.length > 0;

  const searchInputRef = useRef<HTMLInputElement>(null);
  const prevSearchIdentityRef = useRef("");
  const currentMatchIndexRef = useRef(0);
  const matchesRef = useRef<SearchMatch[]>([]);

  // Focus search input on mount
  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  // Ensure the editor pane is visible so match selection is not hidden.
  useEffect(() => {
    const state = useAppStore.getState();
    if (state.viewMode === ViewMode.PREVIEW) {
      state.setViewMode(ViewMode.LIVE, "direct");
    }
    // Only on open — avoid fighting other view-mode controllers while searching.
  }, []);

  currentMatchIndexRef.current = currentMatchIndex;
  matchesRef.current = matches;

  // Update matches when search text / content / options change
  useEffect(() => {
    if (!searchText) {
      prevSearchIdentityRef.current = searchIdentity;
      setResult(null);
      setCurrentMatchIndex(0);
      return;
    }

    const searchChanged = prevSearchIdentityRef.current !== searchIdentity;
    const delay = isLargeFile(content) ? 300 : 120;
    const timer = window.setTimeout(() => {
      const { matches: newMatches, truncated } = findContentSearchMatches(
        content,
        searchText,
        { caseSensitive, useRegex, wholeWord },
      );
      prevSearchIdentityRef.current = searchIdentity;
      setResult({
        identity: searchIdentity,
        tabId: activeTabId,
        source: content,
        matches: newMatches,
        truncated,
      });
      if (searchChanged) {
        setCurrentMatchIndex(0);
        if (newMatches.length) focusCurrentMatch(newMatches[0]);
      } else {
        const oldMatches = matchesRef.current;
        const oldIndex = currentMatchIndexRef.current;
        const oldOffset = oldMatches[oldIndex]?.index ?? 0;
        setCurrentMatchIndex(findClosestMatchIndex(newMatches, oldOffset));
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [
    activeTabId,
    searchIdentity,
    searchText,
    content,
    caseSensitive,
    useRegex,
    wholeWord,
  ]);

  // 用户主动导航时才定位，即使只有一个匹配也能重新选中它。
  function navigateMatch(step: number) {
    if (!canUseMatches) return;
    const index = (currentMatchIndex + step + matches.length) % matches.length;
    setCurrentMatchIndex(index);
    focusCurrentMatch(matches[index]);
  }

  function replaceMatches(all: boolean) {
    const current = matches[currentMatchIndex];
    if (!activeTabId || !canUseMatches || !current) return;

    // 编辑器输入会延迟同步到状态库，连点替换时不能复用旧文档的偏移量。
    const view = getActiveEditorView();
    if (
      view &&
      (getActiveEditorSelection()?.tabId !== activeTabId ||
        view.state.doc.toString() !== content)
    )
      return;

    const regex = buildSearchRegex(searchText, {
      caseSensitive,
      useRegex,
      wholeWord,
    });
    if (!regex) return;
    if (!all) regex.lastIndex = current.index;
    const changes = [];
    for (const match of content.matchAll(regex)) {
      if (!match[0].length) continue;
      if (
        !all &&
        (match.index !== current.index || match[0].length !== current.length)
      )
        return;
      changes.push({
        from: match.index,
        to: match.index + match[0].length,
        insert: useRegex
          ? expandSearchReplacement(match, replaceText)
          : replaceText,
      });
      if (!all || changes.length >= MAX_MATCHES) break;
    }
    if (!changes.length) return;
    // 替换后按钮可能被禁用，保留搜索面板的键盘焦点。
    searchInputRef.current?.focus();
    if (view) {
      view.dispatch({ changes, userEvent: "input.replace" });
      return;
    }

    // 编辑器尚未挂载时也只改动搜索结果中实际匹配的范围。
    let next = "";
    let offset = 0;
    for (const change of changes) {
      next += content.slice(offset, change.from) + change.insert;
      offset = change.to;
    }
    setContent(next + content.slice(offset));
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (isImeComposingEvent(e)) return;
    if (e.key === "Escape") {
      onClose();
    } else if (isPlainEnterKey(e)) {
      navigateMatch(e.shiftKey ? -1 : 1);
    }
  }

  return (
    <div
      className="workspace-find ui-scaled absolute top-0 right-0 w-96 max-w-full z-40"
      onKeyDown={handleKeyDown}
    >
      <div className="p-3">
        {/* 查找与替换 */}
        <div className="flex items-center justify-between mb-3">
          <div className="workspace-find-modes flex">
            <button
              type="button"
              onClick={() => setShowReplace(false)}
              aria-pressed={!showReplace}
            >
              {t("search_find")}
            </button>
            <button
              type="button"
              onClick={() => setShowReplace(true)}
              aria-pressed={showReplace}
            >
              {t("search_replace")}
            </button>
          </div>
          <button
            onClick={onClose}
            aria-label={t("common_close")}
            className="p-1 rounded-lg"
          >
            <svg
              className="w-4 h-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* 查找内容 */}
        <div className="flex items-center gap-2 mb-2">
          <div className="relative flex-1 min-w-0">
            <input
              ref={searchInputRef}
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={t("search_searchPlaceholder")}
              className="w-full pl-3 pr-24 py-2 text-sm rounded-lg workspace-text-input"
            />
            <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
              <button
                onClick={() => setCaseSensitive(!caseSensitive)}
                aria-pressed={caseSensitive}
                className="p-1 rounded"
                title={t("search_caseSensitive")}
              >
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M4 20l4-10 4 10" />
                  <line x1="5.5" y1="16" x2="10.5" y2="16" />
                  <path d="M16 8h4a2 2 0 0 1 0 4h-4v8" />
                </svg>
              </button>
              <button
                onClick={() => setWholeWord(!wholeWord)}
                aria-pressed={wholeWord}
                className="p-1 rounded text-[11px] font-semibold leading-none"
                title={t("search_wholeWord")}
              >
                <span className="inline-block w-3.5 text-center underline decoration-dotted underline-offset-2">
                  W
                </span>
              </button>
              <button
                onClick={() => setUseRegex(!useRegex)}
                aria-pressed={useRegex}
                className="p-1 rounded"
                title={t("search_regex")}
              >
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polyline points="4 7 8 7 8 11" />
                  <polyline points="20 17 16 17 16 13" />
                  <line x1="8" y1="7" x2="16" y2="15" />
                  <line x1="16" y1="9" x2="16" y2="9" />
                  <line x1="8" y1="15" x2="8" y2="15" />
                </svg>
              </button>
            </div>
          </div>
          <div className="flex items-center">
            <button
              onClick={() => navigateMatch(-1)}
              disabled={!canUseMatches}
              className="p-2 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
              title={t("search_prevMatch")}
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
            <button
              onClick={() => navigateMatch(1)}
              disabled={!canUseMatches}
              className="p-2 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
              title={t("search_nextMatch")}
            >
              <svg
                className="w-4 h-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <polyline points="9 18 15 12 9 6" />
              </svg>
            </button>
          </div>
        </div>

        {/* 匹配数量 */}
        <div className="text-xs mb-2">
          {searchText &&
            isCurrent &&
            (matches.length > 0
              ? t("search_matchCount", {
                  current: currentMatchIndex + 1,
                  total: matches.length,
                })
              : t("search_noMatches"))}
          {isCurrent && result.truncated && (
            <span className="ml-2 text-amber-600 dark:text-amber-400">
              {t("search_resultsTruncated", { count: MAX_MATCHES })}
            </span>
          )}
        </div>

        {/* 替换内容 */}
        {showReplace && (
          <div className="space-y-2">
            <input
              type="text"
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              placeholder={t("search_replacePlaceholder")}
              className="w-full px-3 py-2 text-sm rounded-lg workspace-text-input"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => replaceMatches(false)}
                disabled={!canUseMatches}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium workspace-find-action rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <polyline points="16 3 21 3 21 8" />
                  <line x1="4" y1="20" x2="21" y2="3" />
                  <polyline points="21 16 21 21 16 21" />
                </svg>
                {t("search_replace")}
              </button>
              <button
                onClick={() => replaceMatches(true)}
                disabled={!canUseMatches}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium workspace-find-action is-primary rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                <svg
                  className="w-3.5 h-3.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path d="M17 1l4 4-4 4" />
                  <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                  <path d="M7 23l-4-4 4-4" />
                  <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                </svg>
                {t("search_replaceAll")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
