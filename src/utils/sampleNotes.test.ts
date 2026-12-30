/** @vitest-environment happy-dom */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseFrontmatter } from "./frontmatter";
import { renderMarkdown } from "./markdown";

const root = resolve(import.meta.dirname, "../..");
const samples = join(root, "src-tauri/resources/sample-notes");
const fixture = join(root, "docs/fixtures/retrieval-eval/vault");
const notes = readdirSync(samples).filter((name) => name.endsWith(".md"));

function renderNote(name: string) {
  const { body } = parseFrontmatter(readFileSync(join(samples, name), "utf8"));
  return new DOMParser().parseFromString(renderMarkdown(body), "text/html");
}

describe("bundled sample notes", () => {
  it("keeps the retrieval fixture identical to the shipped notes", () => {
    expect(
      readdirSync(fixture)
        .filter((name) => name.endsWith(".md"))
        .sort(),
    ).toEqual([...notes].sort());
    expect([...notes].sort()).toEqual([
      "00-快速上手.md",
      "01-写作手册.md",
      "02-发布排版示例.md",
    ]);
    for (const name of notes) {
      expect(readFileSync(join(fixture, name), "utf8")).toBe(
        readFileSync(join(samples, name), "utf8"),
      );
    }
  });

  it("renders the getting-started navigation as two columns with working Wiki links", () => {
    const doc = renderNote("00-快速上手.md");
    const rows = [...doc.querySelectorAll("table:first-of-type tbody tr")];
    expect(rows).toHaveLength(6);
    for (const row of rows) expect(row.querySelectorAll("td")).toHaveLength(2);
    const links = [
      ...doc.querySelectorAll("table:first-of-type [data-wikilink]"),
    ];
    expect(links).toHaveLength(rows.length);
    expect(links.map((link) => link.textContent)).toContain(
      "Markdown 排版练习",
    );
  });

  it("resolves rendered Wiki links and section embeds across the three notes", () => {
    const handbook = renderNote("01-写作手册.md");
    expect(
      handbook.querySelector(
        '[data-wiki-embed][data-wikilink="02-发布排版示例#六点的第一声响"]',
      ),
    ).not.toBeNull();
    for (const name of notes) {
      for (const link of renderNote(name).querySelectorAll("[data-wikilink]")) {
        const value = link.getAttribute("data-wikilink")!;
        expect(value).toBe(value.trim());
        if (value.startsWith("resources/")) continue;
        const [note, heading] = value.split("#");
        const file = note ? note + ".md" : name;
        expect(notes, value).toContain(file);
        if (heading) {
          const headings =
            renderNote(file).querySelectorAll("h1,h2,h3,h4,h5,h6");
          expect(
            [...headings].map((h) => h.textContent),
            value,
          ).toContain(heading);
        }
      }
    }
  });

  it("bundles only the images referenced by the three sample notes", () => {
    expect(existsSync(join(samples, "assets"))).toBe(false);
    const images = new Set<string>();
    for (const name of notes) {
      const doc = renderNote(name);
      for (const image of doc.querySelectorAll(
        "img, [data-wiki-embed][data-wiki-target^='resources/']",
      )) {
        images.add(
          image.getAttribute("src") ?? image.getAttribute("data-wiki-target")!,
        );
      }
    }
    expect(images).toContain("resources/01-live-writing.png");
    expect(images).toContain("resources/04-publish-targets.png");
    const files = readdirSync(join(samples, "resources")).sort();
    expect([...images].sort()).toEqual(
      files.map((file) => "resources/" + file),
    );
    expect(readdirSync(join(fixture, "resources")).sort()).toEqual(files);
  });

  it("uses the same local mockups in both READMEs", () => {
    const getImages = (name: string) =>
      [
        ...readFileSync(join(root, name), "utf8").matchAll(
          /<(?:img|source)\b[^>]*\bsrc(?:set)?="([^"]+)"/g,
        ),
      ].map((match) => match[1]);
    const [darkIcon, lightIcon, ...images] = getImages("README.md");
    expect([darkIcon, lightIcon]).toEqual([
      "./src/app-icon.png",
      "./src/app-icon-light.png",
    ]);
    for (const icon of [darkIcon, lightIcon]) {
      expect(existsSync(join(root, icon))).toBe(true);
    }
    expect(images.length).toBeGreaterThan(20);
    expect(getImages("README.en.md")).toEqual([darkIcon, lightIcon, ...images]);
    for (const image of images) {
      expect(image).toMatch(
        /^\.\/(?:src-tauri\/resources\/sample-notes\/resources|docs\/assets\/guide)\//,
      );
      expect(existsSync(join(root, image))).toBe(true);
    }
  });
});
