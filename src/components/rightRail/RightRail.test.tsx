// @vitest-environment happy-dom
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { RightRail } from "./RightRail";

vi.mock("../../hooks/useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));
afterEach(cleanup);

it("折叠右栏时保留展开按钮、移除拖拽区，再次打开时恢复页签", () => {
  const props = {
    headings: [],
    activeHeadingId: null,
    width: 180,
    onHeadingClick: vi.fn(),
    onWidthChange: vi.fn(),
    onOpenPath: vi.fn(),
  };
  const { container, rerender } = render(<RightRail {...props} isOpen />);
  const rail = container.querySelector(".right-rail")!;
  const collapse = screen.getByTitle("outline_collapse");
  expect(collapse.querySelector("svg")?.getAttribute("width")).toBe("16");
  fireEvent.click(collapse);
  expect(rail.classList.contains("collapsed")).toBe(true);
  expect(rail.querySelector(".workspace-resize-handle")).toBeNull();
  expect(
    screen.getByTitle("outline_expand").getAttribute("aria-expanded"),
  ).toBe("false");
  rerender(<RightRail {...props} isOpen={false} />);
  expect(rail.hasAttribute("inert")).toBe(true);
  rerender(<RightRail {...props} isOpen />);
  expect(rail.hasAttribute("inert")).toBe(false);
  expect(rail.classList.contains("collapsed")).toBe(false);
  expect(screen.getAllByRole("tab")).toHaveLength(3);
  expect(rail.querySelector(".right-rail-content")).toBeTruthy();
});
