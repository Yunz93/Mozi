/** @vitest-environment happy-dom */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canvasToPngBlob,
  rasterizeExportHtmlToPngBlob,
} from "./longImageExport";

const { rasterize, dimensions } = vi.hoisted(() => ({
  rasterize: vi.fn(),
  dimensions: { width: 832, height: 1000 },
}));
vi.mock("html2canvas", () => ({ default: rasterize }));
vi.mock("../platform", () => ({ getPlatformIdentifier: () => "windows" }));
vi.mock("./images", () => ({ waitForNextPaint: vi.fn(async () => {}) }));
vi.mock("./exportRasterHost", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./exportRasterHost")>()),
  prepareExportRenderTargetForRasterization: vi.fn(
    async (target: HTMLElement) => {
      Object.defineProperties(target, {
        scrollWidth: { value: dimensions.width },
        scrollHeight: { value: dimensions.height },
      });
    },
  ),
  yieldToEventLoopForRasterCapture: vi.fn(async () => {}),
}));

describe("canvasToPngBlob", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("rejects when the browser never calls toBlob", async () => {
    vi.useFakeTimers();
    const canvas = document.createElement("canvas");
    Object.defineProperty(canvas, "toBlob", {
      configurable: true,
      value: vi.fn(),
    });

    const pending = expect(canvasToPngBlob(canvas, 1000)).rejects.toThrow(
      "Long image export timed out while encoding PNG",
    );
    await vi.advanceTimersByTimeAsync(1000);

    await pending;
  });

  it("rejects when toBlob returns an empty PNG blob", async () => {
    const canvas = document.createElement("canvas");
    Object.defineProperty(canvas, "toBlob", {
      configurable: true,
      value: vi.fn((callback: BlobCallback) => callback(null)),
    });

    await expect(canvasToPngBlob(canvas)).rejects.toThrow(
      "Long image export failed: empty PNG blob",
    );
  });
});

describe("long image raster size guard", () => {
  afterEach(() => {
    rasterize.mockReset();
    document.body.innerHTML = "";
    dimensions.width = 832;
    dimensions.height = 1000;
  });

  it("renders a normal document and removes the temporary host", async () => {
    rasterize.mockResolvedValue({
      toBlob: (callback: BlobCallback) =>
        callback(new Blob(["png"], { type: "image/png" })),
    });
    const blob = await rasterizeExportHtmlToPngBlob(
      '<html><head></head><body><div class="export-document">Visible note</div></body></html>',
    );
    expect(await blob.text()).toBe("png");
    expect(rasterize).toHaveBeenCalledOnce();
    expect(document.querySelector(".mp-export-raster-host")).toBeNull();
  });

  it("沿用预览版心、行高和纸张边距，列表和待办只在导出副本中调整", async () => {
    document.body.innerHTML = `<section class="preview-scroll-container">
      <article class="preview-pane-document" style="--preview-line-height:1.85;--pane-content-px:28px;--pane-content-top:32px;--pane-content-bottom:50px;padding-bottom:300px">
        <h1 style="font-size:32px">标题</h1><ul><li>项目</li></ul>
      </article></section>`;
    const preview = document.querySelector("article")!;
    Object.defineProperty(preview, "clientWidth", { value: 650 });
    vi.spyOn(preview, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 650, 900),
    );
    rasterize.mockImplementationOnce((target: HTMLElement) => {
      const article = target.querySelector("article")!;
      expect(
        target.closest<HTMLElement>(".mp-export-raster-host")?.style.width,
      ).toBe("650px");
      expect(article.style.lineHeight).toBe("1.85");
      expect(article.style.paddingInline).toBe("28px");
      expect(article.style.paddingTop).toBe("32px");
      expect(article.style.paddingBottom).toBe("50px");
      expect(article.querySelector("h1")?.style.fontSize).toBe("32px");
      expect(
        Array.from(
          article.querySelectorAll("li"),
          (li) => li.dataset.pngMarker,
        ),
      ).toEqual(["9.", "10.", undefined, "•"]);
      expect(
        article
          .querySelector(".cm-live-preview-task")
          ?.getAttribute("data-checked"),
      ).toBe("true");
      return { toBlob: (cb: BlobCallback) => cb(new Blob(["png"])) };
    });
    await rasterizeExportHtmlToPngBlob(`<div class="export-document">
      <article class="preview-pane-document markdown-body">
        <h1>标题</h1><ol start="9"><li>甲</li><li>乙</li></ol>
        <ul><li class="task-list-item"><input class="task-list-item-checkbox" type="checkbox" checked>完成</li><li>项目</li></ul>
      </article></div>`);
    expect(rasterize).toHaveBeenCalledOnce();
    expect(preview.querySelector("[data-png-marker]")).toBeNull();
    expect(preview.style.paddingBottom).toBe("300px");
  });

  it("rejects an oversized image before allocating a canvas and cleans up", async () => {
    dimensions.height = 200_000;
    await expect(
      rasterizeExportHtmlToPngBlob(
        '<html><head></head><body><div class="export-document">Too long</div></body></html>',
      ),
    ).rejects.toThrow(/too large.*split/i);
    expect(rasterize).not.toHaveBeenCalled();
    expect(document.querySelector(".mp-export-raster-host")).toBeNull();
    expect(document.getElementById("mp-export-raster-styles")).toBeNull();
  });
});
