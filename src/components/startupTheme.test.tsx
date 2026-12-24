/** @vitest-environment happy-dom */

import React from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postcss from "postcss";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KnowledgeBaseLoadingScreen } from "./KnowledgeBaseLoadingScreen";
import { KnowledgeBaseOnboarding } from "./KnowledgeBaseOnboarding";

const css = readFileSync(
  resolve(process.cwd(), "src/styles/workspace.css"),
  "utf8",
);
let stylesheet: HTMLStyleElement;

beforeEach(() => {
  stylesheet = document.createElement("style");
  stylesheet.textContent = css;
  document.head.appendChild(stylesheet);
});

afterEach(() => {
  cleanup();
  stylesheet.remove();
  document.documentElement.classList.remove("dark");
});

describe("startup page theme consistency", () => {
  it("欢迎卡片变窄时三个操作一起转为纵排，避免最后一个按钮单独换行", () => {
    const { container } = render(
      <KnowledgeBaseOnboarding
        embedded
        vault
        uiScaleStyle={{}}
        uiFontFamily="sans-serif"
        onStart={() => {}}
        onOpen={() => {}}
        onOpenFile={() => {}}
      />,
    );
    const actions = container.querySelector(".start-sheet > .start-actions")!;
    expect(actions.querySelectorAll("button")).toHaveLength(3);
    expect(getComputedStyle(actions).flexWrap).not.toBe("wrap");
    // happy-dom 不计算容器宽度，按打开助手后的实测宽度应用对应规则。
    postcss.parse(css).walkAtRules("container", (rule) => {
      const max = rule.params.match(/max-width:\s*(\d+)px/);
      if (rule.nodes && max && Number(max[1]) >= 430) {
        stylesheet.textContent += rule.nodes
          .map((node) => node.toString())
          .join("\n");
      }
    });
    expect(getComputedStyle(actions).flexDirection).toBe("column");
    expect(getComputedStyle(actions.firstElementChild!).justifyContent).toBe(
      "center",
    );
  });

  it.each([
    ["light", "loading"],
    ["dark", "loading"],
    ["light", "onboarding"],
    ["dark", "onboarding"],
  ] as const)("uses the %s workspace palette for %s", (theme, page) => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    const props = { uiScaleStyle: {}, uiFontFamily: "sans-serif" };
    const { container } = render(
      page === "loading" ? (
        <KnowledgeBaseLoadingScreen {...props} />
      ) : (
        <KnowledgeBaseOnboarding
          {...props}
          onOpen={() => {}}
          onOpenFile={() => {}}
          onSkip={() => {}}
        />
      ),
    );
    const tokens = getComputedStyle(document.documentElement);
    const canvas = tokens.getPropertyValue("--workspace-canvas").trim();
    const surface = getComputedStyle(container.firstElementChild!);
    expect(canvas).toMatch(/^#[\da-f]{6}$/);
    expect(surface.backgroundColor).toBe(canvas);
    expect(surface.color).toBe(
      tokens.getPropertyValue("--workspace-text").trim(),
    );
    const control = container.querySelector(
      page === "loading" ? ".workspace-startup-status" : "button",
    )!;
    expect(getComputedStyle(control).backgroundColor).toBe(
      tokens
        .getPropertyValue(
          page === "loading" ? "--workspace-menu" : "--workspace-primary-bg",
        )
        .trim(),
    );
  });
});
