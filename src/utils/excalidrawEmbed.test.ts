/** @vitest-environment happy-dom */

import { describe, expect, it, vi } from "vitest";
import { createEmptyExcalidrawDocument } from "./excalidrawDocument";
import {
  createExcalidrawEmbedContainer,
  renderExcalidrawEmbedSvg,
} from "./excalidrawEmbed";
import { exportToSvg } from "@excalidraw/excalidraw";

vi.mock("@excalidraw/excalidraw", () => ({
  restore: (scene: unknown) => scene,
  exportToSvg: vi.fn(async () =>
    document.createElementNS("http://www.w3.org/2000/svg", "svg"),
  ),
}));

describe("createExcalidrawEmbedContainer", () => {
  it("builds a pending embed host with path metadata", () => {
    const host = createExcalidrawEmbedContainer(document, {
      title: "board.excalidraw",
      path: "/vault/board.excalidraw",
      width: 480,
      height: 320,
    });

    expect(host.className).toContain("preview-attachment-excalidraw");
    expect(host.dataset.attachmentPath).toBe("/vault/board.excalidraw");
    expect(host.dataset.excalidrawState).toBe("pending");
    expect(host.style.width).toBe("480px");
    expect(host.style.height).toBe("320px");
    expect(createEmptyExcalidrawDocument()).toContain('"type": "excalidraw"');
  });
});

it("预览保留内嵌图片，不加载画板附件里的外部地址", async () => {
  const host = createExcalidrawEmbedContainer(document, {
    title: "board.excalidraw",
    path: "/vault/board.excalidraw",
  });
  const embedded = { dataURL: "data:image/png;base64,iVBORw0KGgo=" };
  const content = JSON.stringify({
    type: "excalidraw",
    elements: [],
    files: { embedded, external: { dataURL: "https://example.invalid/image.png" } },
  });

  await renderExcalidrawEmbedSvg(host, content);

  expect(host.dataset.excalidrawState).toBe("ready");
  expect(exportToSvg).toHaveBeenCalledWith(
    expect.objectContaining({ files: { embedded } }),
  );
});
