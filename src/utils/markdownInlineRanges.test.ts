import { describe, expect, it } from "vitest";
import {
  collectMarkdownImageRanges,
  collectMarkdownLinkRanges,
} from "./markdownInlineRanges";

describe("markdownInlineRanges", () => {
  it("保留图片说明里的转义方括号和完整源码范围", () => {
    const doc = "![a\\]b](<images/a (1).png>)";
    const [image] = collectMarkdownImageRanges(doc);
    expect(image?.alt).toBe("a]b");
    expect(image?.url).toBe("images/a (1).png");
    expect(doc.slice(image!.from, image!.to)).toBe(doc);
  });
  it("keeps a remote image destination that contains a space", () => {
    const doc =
      "![M 記](https://raw.githubusercontent.com/Yunz93/PicRepo/main/image/M 記-1776170252301.png)";
    const [image] = collectMarkdownImageRanges(doc);
    expect(image).toBeDefined();
    expect(doc.slice(image!.from, image!.to)).toBe(doc);
    expect(image!.url).toBe(
      "https://raw.githubusercontent.com/Yunz93/PicRepo/main/image/M 記-1776170252301.png",
    );
    expect(doc.slice(image!.urlFrom, image!.urlTo)).toBe(image!.url);
  });

  it("keeps a local image destination after a leading space in the parens", () => {
    const doc = "![M 記]( 記-1776170252301.png)";
    const [image] = collectMarkdownImageRanges(doc);
    expect(image).toBeDefined();
    expect(image!.url).toBe("記-1776170252301.png");
    expect(doc.slice(image!.urlFrom, image!.urlTo)).toBe(
      "記-1776170252301.png",
    );
  });

  it("collects markdown links whose paths contain spaces", () => {
    const doc = "see [PRD](docs/完整 PRD.md) please";
    const [link] = collectMarkdownLinkRanges(doc);
    expect(link?.url).toBe("docs/完整 PRD.md");
    expect(link?.alt).toBe("PRD");
  });
});

it("长图片前后的链接仍能匹配，带空白、转义和标题的地址保持原文位置", () => {
  const url = "data:image/png;base64," + "AZ+/".repeat(10000);
  const doc = `[前](a)![a\\]b](  <${url}> "图")[后](  <b c> )`;
  const [image] = collectMarkdownImageRanges(doc);
  expect(doc.slice(image.urlFrom, image.urlTo)).toBe(url);
  expect(
    collectMarkdownLinkRanges(doc).map((r) => doc.slice(r.urlFrom, r.urlTo)),
  ).toEqual(["a", "b c"]);
});
