import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

describe("live preview / reading visual parity", () => {
  const editorCss = readFileSync(
    resolve(process.cwd(), "src/styles/editor.css"),
    "utf8",
  );
  const preview = postcss.parse(
    readFileSync(resolve(process.cwd(), "src/styles/preview.css"), "utf8"),
  );

  preview.append(
    postcss.parse(
      readFileSync(
        resolve(process.cwd(), "src/styles/markdownTables.css"),
        "utf8",
      ),
    ),
  );

  function sharedStyles(live: string, reading: string) {
    const declarations: Record<string, string> = {};
    preview.walkRules((rule) => {
      const selectors = rule.selectors.map((s) => s.replace(/\s+/g, " "));
      if (!selectors.includes(live) || !selectors.includes(reading)) return;
      rule.walkDecls((decl) => {
        declarations[decl.prop] = decl.value;
      });
    });
    return declarations;
  }

  it("紧凑模式下编辑器与阅读正文共用行高，标记和正文同时缩进", () => {
    const styles = sharedStyles(
      '.editor-pane-layout[data-live-preview="true"][data-density="compact"]',
      ".preview-pane-document-compact.markdown-body",
    );
    expect(styles["--preview-line-height"]).toBe("1.85");
    expect(editorCss).toMatch(
      /\.cm-content\s*\{[^}]*line-height:\s*var\(--preview-line-height,/,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-list-line\s*\{[^}]*--mp-live-list-step:\s*calc\(2\.35rem \+ 1px\)/,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-list-line\s+\.mp-tok-muted\s*\{[^}]*color:\s*var\(--mp-doc-text\)/,
    );
  });

  it.each([
    ["image", "attachment-image", "border-radius"],
    ["video video", "attachment-video", "max-height"],
    ["note-embed", "note-embed", "background"],
    ["note-embed-title", "note-embed-title", "font-weight"],
    [
      "note-embed-body.markdown-body",
      "note-embed-body.markdown-body",
      "line-height",
    ],
  ])("%s 两种模式使用同一套显示规则", (live, reading, prop) => {
    const styles = sharedStyles(
      `.editor-pane-layout[data-live-preview="true"] .cm-live-preview-${live}`,
      `.preview-pane-document.markdown-body .preview-${reading}`,
    );
    expect(styles[prop]).toBeTruthy();
  });

  it("编辑和阅读共用灰色待办框，完成后边框和底色才变绿", () => {
    const live = ".cm-live-preview-task";
    const reading =
      ".preview-pane-document.markdown-body .task-list-item-checkbox";
    expect(sharedStyles(live, reading)).toMatchObject({
      "--task-green": "#568f2e",
      border: "1.5px solid var(--mp-doc-task-border, #8c8c8c)",
      width: "1em",
      height: "1em",
    });
    expect(
      sharedStyles(`.dark ${live}`, `.dark ${reading}`)["--task-green"],
    ).toBe("#70a83d");
    expect(
      sharedStyles(`${live}[data-checked="true"]`, `${reading}:checked`),
    ).toMatchObject({
      "border-color": "var(--task-green)",
      "background-color": "var(--task-green)",
      "background-image": expect.stringContaining("image/svg+xml"),
    });
  });

  it("待办文本与续行按复选框字号缩进，放大字号时仍有间距", () => {
    const reading = preview.toString();
    expect(reading).toMatch(
      /\.task-list-item\s*\{[^}]*padding-left:\s*max\(0px, calc\(1\.5em - 1\.18rem\)\)/,
    );
    expect(editorCss).toMatch(
      /:has\(\.cm-live-preview-task\)\s*\{[^}]*calc\(0\.82rem \+ 1\.5em\)/,
    );
  });

  it("将编辑焦点框放在单元格内，避免圆角裁切", () => {
    expect(editorCss).toMatch(
      /\.cm-live-preview-table-cell-editing\s*\{[^}]*outline-offset:\s*-2px;[^}]*border-radius:\s*8px;/,
    );
  });

  it("表格共用圆角外框、横向分隔线、单元格间距和主题色", () => {
    const live =
      '.editor-pane-layout[data-live-preview="true"] .cm-live-preview-table';
    const reading = ".preview-pane-document.markdown-body table";
    expect(sharedStyles(live, reading)).toMatchObject({
      "border-collapse": "separate",
      "border-spacing": "0",
      "border-radius": "10px",
      border: "1px solid var(--mp-doc-border)",
      "line-height": "1.6",
      "font-variant-numeric": "tabular-nums",
    });
    expect(
      sharedStyles(`${live} tbody td`, `${reading} tbody td`)["border-top"],
    ).toBe("1px solid var(--mp-doc-border)");
    for (const cell of ["th", "td"]) {
      expect(
        sharedStyles(`${live} ${cell}`, `${reading} ${cell}`),
      ).toMatchObject({
        padding: "0.6em 1em",
        "vertical-align": "middle",
        border: "0",
      });
    }
    for (const [selector, token] of [
      ["th", "header"],
      ["tbody tr:nth-child(2n)", "row-alt"],
      ["tbody tr:hover", "hover"],
    ]) {
      expect(
        sharedStyles(`${live} ${selector}`, `${reading} ${selector}`)
          .background,
      ).toContain(`--mp-doc-table-${token}-bg`);
    }
  });

  it("gives both document panes the same fixed-width scrollbar and thumb", () => {
    const css = readFileSync(resolve(process.cwd(), "index.css"), "utf8");
    const documentPanes = String.raw`:is\(\s*\.editor-pane-layout\s+\.cm-scroller\s*,\s*\.preview-scroll-container\s*\)`;

    expect(css).toMatch(
      new RegExp(
        `${documentPanes}::-webkit-scrollbar\\s*\\{[^}]*width:\\s*9px;`,
      ),
    );
    expect(css).toMatch(
      new RegExp(
        `${documentPanes}::-webkit-scrollbar-thumb\\s*\\{[^}]*background-color:\\s*transparent;[^}]*background-clip:\\s*padding-box;[^}]*border-inline:\\s*2px solid transparent;`,
      ),
    );
    expect(css).toMatch(
      new RegExp(
        `${documentPanes}\\[data-scrollbar-visible\\]::-webkit-scrollbar-thumb\\s*\\{[^}]*background-color:\\s*rgba\\(`,
      ),
    );
    expect(css).not.toMatch(
      new RegExp(
        `${documentPanes}::-webkit-scrollbar[^\\s{]*:(?:hover|active)`,
      ),
    );
  });

  it("insets live block widgets to --pane-content-px like Reading padding", () => {
    expect(editorCss).toMatch(
      /\.cm-live-preview-callout,[\s\S]*?\.cm-live-preview-math-display\s*\{[^}]*margin-inline:\s*var\(--pane-content-px\)/,
    );
  });

  it("clips blockquote fill to the text column instead of full-bleed inset shadow", () => {
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-blockquote\s*\{[^}]*padding-left:\s*calc\(\s*var\(--pane-content-px\)\s*\+\s*var\(--mp-live-quote-inline-pad\)\s*\*\s*var\(--mp-live-quote-depth,\s*1\)/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-blockquote\s*\{[^}]*background-position:\s*var\(--pane-content-px\)/s,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-blockquote::before\s*\{[^}]*left:\s*var\(--pane-content-px\)/s,
    );
  });

  it("paints fenced code chrome in the text column instead of clipping the line", () => {
    expect(editorCss).toMatch(
      /\.cm-fenced-code-line::before\s*\{[^}]*left:\s*var\(--pane-content-px\)/s,
    );
    expect(editorCss).toMatch(
      /\.cm-fenced-code-line::before\s*\{[^}]*right:\s*var\(--pane-content-px\)/s,
    );
    expect(editorCss).not.toMatch(/\.cm-fenced-code-line\s*\{[^}]*clip-path:/s);
  });

  it("centers live mermaid diagrams in the text column", () => {
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-mermaid\s*\{[^}]*width:\s*fit-content/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-mermaid\s*\{[^}]*max-width:\s*calc\(100% - 2 \* var\(--pane-content-px\)\)/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-mermaid\s+\.mermaid\s*\{[^}]*justify-content:\s*flex-start/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-mermaid\s+\.mermaid\s+>\s+svg\s*\{[^}]*margin-inline:\s*auto/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-mermaid\s+\.mermaid\s+>\s+svg\s*\{[^}]*flex-shrink:\s*0/s,
    );
  });

  it("uses the same heading weight as Reading for h3–h6", () => {
    for (const level of [3, 4, 5, 6]) {
      expect(editorCss).toMatch(
        new RegExp(
          `mp-tok-heading-${level}\\s*\\{[^}]*font-weight:\\s*var\\(--mp-doc-heading-weight,\\s*700\\)`,
        ),
      );
      expect(editorCss).not.toMatch(
        new RegExp(
          `\\[data-live-preview="true"\\][^{]*mp-tok-heading-${level}\\s*\\{[^}]*font-weight:\\s*var\\(--mp-doc-heading-weight,\\s*650\\)`,
        ),
      );
    }
  });

  it("keeps KaTeX from inheriting live line wrapping", () => {
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-math\s+\.katex\s+\*\s*\{[^}]*word-break:\s*normal\s*!important/s,
    );
  });

  it("draws a continuous live-preview link underline through URL punctuation", () => {
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\][\s\S]*?\.cm-md-link-dest\s*\{[^}]*text-decoration-skip-ink:\s*none/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\][\s\S]*?\.cm-md-link-dest\s*\{[^}]*text-decoration-skip:\s*none/s,
    );
    const theme = readFileSync(
      resolve(
        process.cwd(),
        "src/components/editor/livePreview/hideFormattingMarks.ts",
      ),
      "utf8",
    );
    expect(theme).toMatch(
      /\.cm-live-preview-link":\s*\{[^}]*textDecorationSkipInk:\s*"none"/s,
    );
  });

  it("列表源码前缀和预览标记共用层级缩进与悬挂宽度", () => {
    expect(editorCss).toMatch(
      /\.cm-live-list-source\s*\{[^}]*display:\s*inline-block;[^}]*width:\s*var\(--mp-live-list-marker-em\);[^}]*white-space:\s*pre;/,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-list-level-2\s*\{[^}]*padding-left:\s*calc\(\s*var\(--pane-content-px\)\s*\+\s*var\(--mp-live-list-step\)/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-list-line\.is-nested::before\s*\{[^}]*background:\s*var\(--mp-doc-border/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-list-line\s*\{[^}]*text-indent:\s*calc\(-1 \* var\(--mp-live-list-marker-em\)\) !important/s,
    );
  });

  it("does not shrink live mermaid diagrams to the text column", () => {
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\]\s+\.cm-live-preview-mermaid\s*\{[^}]*overflow-x:\s*auto/s,
    );
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\][\s\S]*?\.cm-live-preview-mermaid[\s\S]*?\.mermaid\s*>\s*svg\s*\{[^}]*max-width:\s*none !important/s,
    );
  });

  it("uses the Reading code-block fill for live/source fences", () => {
    expect(editorCss).toMatch(
      /--editor-code-block-bg:\s*var\(--mp-doc-code-bg/,
    );
    expect(editorCss).toMatch(
      /\.cm-fenced-code-line\s*\{[^}]*isolation:\s*isolate/s,
    );
    expect(editorCss).toMatch(
      /\.cm-fenced-code-line::before\s*\{[^}]*background-color:\s*var\(--editor-code-block-bg\)/s,
    );
    expect(editorCss).toMatch(
      /\.cm-fenced-code-line::before\s*\{[^}]*z-index:\s*-1/s,
    );
    expect(editorCss).not.toMatch(
      /\.cm-fenced-code-line::before\s*\{[^}]*color-mix\([^)]*--editor-code-block-bg/s,
    );
    expect(editorCss).toMatch(
      /\.cm-fenced-code-line \.tok-inline-code[\s\S]*?background:\s*none/s,
    );
  });

  it("underlines live URL tokens like markdown links", () => {
    expect(editorCss).toMatch(
      /\[data-live-preview="true"\] \.tok-link,[\s\S]*?\[data-live-preview="true"\] \.tok-url,/s,
    );
  });

  it("keeps live callout body line spacing aligned with prose", () => {
    expect(editorCss).toMatch(
      /\.cm-live-preview-callout\s*\{[^}]*white-space:\s*normal;/m,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-callout\s*\{[^}]*padding:\s*0\.9rem 1rem;/m,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-callout-body\.markdown-body\s*\{[^}]*line-height:\s*inherit;/m,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-callout-body\.markdown-body\s*\{[^}]*white-space:\s*normal;/m,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-callout-body\.markdown-body\s*\{[^}]*background:\s*transparent;/m,
    );
    expect(editorCss).toMatch(
      /\.cm-live-preview-callout-body\.markdown-body\s*\n\s*p\s*\{[^}]*margin-bottom:\s*0;/m,
    );
  });
});
