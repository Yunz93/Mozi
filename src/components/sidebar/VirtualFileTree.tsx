import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RefObject } from "react";
import type { FileNode, FileSortMode } from "../../types";
import type { FileEntryMetadata } from "../../types/filesystem";
import { useI18n } from "../../hooks/useI18n";
import { sortFileNodes } from "./fileSorting";
import { FileTreeItem, type FileTreeItemProps } from "./FileTree";

const OVERSCAN = 6;
const ROW_GAP = 2;
const EMPTY_NODES: FileNode[] = [];
const EMPTY_METADATA = new Map<string, FileEntryMetadata>();

interface Props extends Omit<
  FileTreeItemProps,
  "node" | "level" | "expanded" | "onExpandedChange"
> {
  forceExpanded?: boolean;
  expandedPathIds?: Set<string>;
  locateRequestKey?: number;
  onRenameNode?: (node: FileNode) => void;
  nodes: FileNode[];
  scrollElementRef: RefObject<HTMLDivElement | null>;
  sortMode?: FileSortMode;
  metadata?: ReadonlyMap<string, FileEntryMetadata>;
}

/** Keep expansion state outside rows, which unmount as they leave the viewport. */
export function VirtualFileTree({
  nodes,
  scrollElementRef,
  activeId,
  expandedPathIds,
  locateRequestKey = 0,
  forceExpanded = false,
  sortMode = "name",
  metadata = EMPTY_METADATA,
  onRenameNode,
  ...itemProps
}: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [viewport, setViewport] = useState({ top: 0, height: 600, padding: 0 });
  const [rowHeight, setRowHeight] = useState(38);
  const hostRef = useRef<HTMLDivElement>(null);
  const pendingLocateRef = useRef(false);
  const lastLocateRef = useRef({ key: 0, id: activeId });
  const childrenOf = useMemo(() => {
    const cache = new WeakMap<FileNode[], FileNode[]>();
    return (node: FileNode) => {
      const children = node.children ?? EMPTY_NODES;
      let sorted = cache.get(children);
      if (!sorted) {
        sorted = sortFileNodes(
          children.filter((child) => !child.isTrash),
          sortMode,
          metadata,
        );
        cache.set(children, sorted);
      }
      return sorted;
    };
  }, [sortMode, metadata]);

  const onExpandedChange = useCallback((id: string, value: boolean) => {
    setExpanded((previous) => {
      if (previous.has(id) === value) return previous;
      const next = new Set(previous);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const rows = useMemo(() => {
    const result: { node: FileNode; level: number }[] = [];
    const visit = (entries: FileNode[], level: number) => {
      for (const node of entries) {
        if (node.isTrash) continue;
        result.push({ node, level });
        if (
          node.type === "folder" &&
          (forceExpanded || expanded.has(node.id))
        ) {
          visit(childrenOf(node), level + 1);
        }
      }
    };
    // The sidebar already sorts root entries (folders first).
    visit(sortFileNodes(nodes, sortMode, metadata), 0);
    return result;
  }, [nodes, expanded, forceExpanded, sortMode, metadata, childrenOf]);

  const virtual = rows.length > 200;
  const visibleCount = Math.ceil(viewport.height / rowHeight);
  const first = virtual
    ? Math.max(
        0,
        Math.min(
          Math.floor(Math.max(0, viewport.top - viewport.padding) / rowHeight) -
            OVERSCAN,
          rows.length - visibleCount,
        ),
      )
    : 0;
  const end = virtual
    ? Math.min(rows.length, first + visibleCount + OVERSCAN * 2)
    : rows.length;

  useEffect(() => {
    const element = scrollElementRef.current;
    if (!element) return;
    const measure = () => {
      const next = {
        top: element.scrollTop,
        height: element.clientHeight || 600,
        padding: Number.parseFloat(getComputedStyle(element).paddingTop) || 0,
      };
      setViewport((previous) =>
        previous.top === next.top &&
        previous.height === next.height &&
        previous.padding === next.padding
          ? previous
          : next,
      );
    };
    measure();
    element.addEventListener("scroll", measure, { passive: true });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [scrollElementRef]);

  useLayoutEffect(() => {
    const row = hostRef.current?.querySelector<HTMLElement>(
      "[data-file-tree-item]",
    );
    if (!row) return;
    // offsetHeight stays in CSS pixels and includes the user's UI font sizing.
    const measure = () => {
      if (row.offsetHeight > 0) setRowHeight(row.offsetHeight + ROW_GAP);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [first, nodes, virtual]);

  useLayoutEffect(() => {
    if (
      locateRequestKey <= 0 ||
      (lastLocateRef.current.key === locateRequestKey &&
        lastLocateRef.current.id === activeId &&
        !pendingLocateRef.current)
    )
      return;
    lastLocateRef.current = { key: locateRequestKey, id: activeId };
    pendingLocateRef.current = true;
    setExpanded((previous) => {
      if (
        !expandedPathIds ||
        [...expandedPathIds].every((id) => previous.has(id))
      )
        return previous;
      return new Set([...previous, ...expandedPathIds]);
    });
  }, [activeId, expandedPathIds, locateRequestKey]);

  useLayoutEffect(() => {
    if (!pendingLocateRef.current) return;
    const index = rows.findIndex(({ node }) => node.id === activeId);
    const element = scrollElementRef.current;
    if (index < 0 || !element) return;
    element.scrollTop = Math.max(
      0,
      index * rowHeight + viewport.padding - (viewport.height - rowHeight) / 2,
    );
    setViewport((previous) => ({ ...previous, top: element.scrollTop }));
    pendingLocateRef.current = false;
  }, [
    activeId,
    locateRequestKey,
    rows,
    rowHeight,
    scrollElementRef,
    viewport.height,
    viewport.padding,
  ]);

  const { t } = useI18n();
  const [focusId, setFocusId] = useState<string | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const focusIndex = useMemo(
    () => rows.findIndex((row) => row.node.id === (focusId ?? activeId)),
    [rows, focusId, activeId],
  );
  const entry =
    focusIndex >= first && focusIndex < end
      ? focusIndex
      : Math.min(end - 1, first + (first > 0 ? OVERSCAN : 0));

  // 虚拟列表必须先滚动并挂载目标行，再将键盘焦点移过去。
  useLayoutEffect(() => {
    if (!pendingFocus.current) return;
    const id = pendingFocus.current;
    pendingFocus.current = null;
    const row = hostRef.current?.querySelector<HTMLElement>(
      '[role="treeitem"][tabindex="0"]',
    );
    if (row && rows[entry]?.node.id === id) {
      row.focus({ preventScroll: true });
      row.scrollIntoView?.({ block: "nearest" });
    }
  }, [entry, rows, focusId, first]);

  function handleKey(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    const row = (event.target as HTMLElement).closest<HTMLElement>(
      '[role="treeitem"]',
    );
    if (!row) return;
    const current = Number(
      row.closest<HTMLElement>("[data-index]")?.dataset.index,
    );
    if (!rows[current]) return;
    const { node, level } = rows[current];
    const folder = node.type === "folder";
    const open = forceExpanded || expanded.has(node.id);
    let next = current;
    switch (event.key) {
      case "ArrowUp":
        next--;
        break;
      case "ArrowDown":
        next++;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = rows.length - 1;
        break;
      case "ArrowRight":
        if (folder && !open) onExpandedChange(node.id, true);
        else if (rows[current + 1]?.level > level) next++;
        break;
      case "ArrowLeft":
        if (folder && open && !forceExpanded) onExpandedChange(node.id, false);
        else if (level > 0)
          while (next > 0 && rows[next].level >= level) next--;
        break;
      case "Enter":
      case " ":
        row.click();
        break;
      case "F2":
        onRenameNode?.(node);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (next === current || !rows[next]) return;
    const element = scrollElementRef.current;
    if (element && (next < first || next >= end)) {
      element.scrollTop = Math.max(
        0,
        next * rowHeight + viewport.padding - (viewport.height - rowHeight) / 2,
      );
      setViewport((prev) => ({ ...prev, top: element.scrollTop }));
    }
    pendingFocus.current = rows[next].node.id;
    setFocusId(rows[next].node.id);
  }

  return (
    <div
      ref={hostRef}
      role="tree"
      aria-label={t("sidebar_rootFolder")}
      onKeyDown={handleKey}
      onFocus={(event) => {
        const index = Number(
          (event.target as HTMLElement).closest<HTMLElement>("[data-index]")
            ?.dataset.index,
        );
        if (rows[index]) setFocusId(rows[index].node.id);
      }}
      data-virtual-file-tree
      data-tree-total={rows.length}
      style={
        virtual
          ? { position: "relative", height: rows.length * rowHeight - ROW_GAP }
          : undefined
      }
    >
      {rows.slice(first, end).map(({ node, level }, offset) => (
        <div
          key={node.id}
          data-index={first + offset}
          style={
            virtual
              ? {
                  position: "absolute",
                  top: (first + offset) * rowHeight,
                  width: "100%",
                }
              : { marginBottom: ROW_GAP }
          }
        >
          <FileTreeItem
            {...itemProps}
            tabIndex={first + offset === entry ? 0 : -1}
            node={node}
            level={level}
            activeId={activeId}
            expanded={forceExpanded || expanded.has(node.id)}
            onExpandedChange={onExpandedChange}
          />
        </div>
      ))}
    </div>
  );
}
