import assert from "node:assert/strict";
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  copyFileSync,
  mkdirSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolveReleaseChannel } from "../release-channel.mjs";
import { checkSignature } from "./mozi-notary.mjs";

const targets = {
  mac: [
    "macos",
    ".app.tar.gz",
    "aarch64.app.tar.gz",
    ["darwin-aarch64", "darwin-aarch64-app"],
  ],
  windows: [
    "nsis",
    ".exe",
    "x64-setup.exe",
    ["windows-x86_64", "windows-x86_64-nsis"],
  ],
  linux: ["deb", ".deb", "amd64.deb", ["linux-x86_64-deb"]],
};

export function collect(platform, tag, root, dir) {
  const { version } = resolveReleaseChannel(tag, "stable");
  const [folder, ext, suffix] = targets[platform];
  const src = join(root, folder);
  const files = readdirSync(src).filter((name) => name.endsWith(ext));
  assert.equal(files.length, 1, "每个平台必须恰好有一个更新包");
  mkdirSync(dir, { recursive: true });
  for (const end of ["", ".sig"])
    copyFileSync(
      join(src, files[0] + end),
      join(dir, `Mozi_${version}_${suffix}` + end),
    );
}

// macOS 送签前也要验证原更新签名。最终清单只能引用重新签名后的包。
export function manifest(dir, tag, notes, macOnly = false) {
  const { version } = resolveReleaseChannel(tag, "stable");
  const platforms = {};
  for (const [key, [, , suffix, keys]] of Object.entries(targets)) {
    if (macOnly && key !== "mac") continue;
    const name = `Mozi_${version}_${suffix}`;
    const file = join(dir, name);
    const signature = readFileSync(file + ".sig", "utf8").trim();
    checkSignature(readFileSync(file), signature);
    const url = `https://github.com/Yunz93/Mozi/releases/download/${tag}/${name}`;
    for (const platform of keys) platforms[platform] = { signature, url };
  }
  return { version, notes, pub_date: new Date().toISOString(), platforms };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [mode, dir] = process.argv.slice(2);
  const tag = process.env.RELEASE_TAG;
  if (Object.hasOwn(targets, mode))
    collect(mode, tag, "src-tauri/target/release/bundle", dir);
  else {
    assert(["source", "final"].includes(mode));
    const notes = readFileSync(".github/release-body.md", "utf8").replaceAll(
      "{{VERSION}}",
      tag.slice(1),
    );
    const data =
      mode === "source"
        ? manifest(dir, tag, notes, true)
        : manifest(
            dir,
            tag,
            notes.trimEnd() +
              "\n\nmacOS 应用与 DMG 已使用 Developer ID 签名并通过 Apple 公证。",
          );
    writeFileSync(
      join(dir, "latest.json"),
      JSON.stringify(data, null, 2) + "\n",
    );
  }
}
