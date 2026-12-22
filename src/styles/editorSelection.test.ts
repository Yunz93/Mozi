import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("keeps the CodeMirror selection layer origin flush with the scroller", () => {
  const css = readFileSync(resolve("src/styles/editor.css"), "utf8");
  expect(css).toMatch(
    /\.editor-pane-layout \.cm-scroller\s*\{[^}]*scrollbar-gutter:\s*stable\s*;/,
  );
});
