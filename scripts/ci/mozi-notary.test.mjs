import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { checkSignature, setSignature } from "./mozi-notary.mjs";
const url =
  "https://github.com/Yunz93/Mozi/releases/download/v2.4.0/Mozi_2.4.0_aarch64.app.tar.gz";
const data = {
  version: "2.4.0",
  platforms: {
    "darwin-aarch64": { url },
    "darwin-aarch64-app": { url },
    "linux-x86_64-deb": { signature: "linux" },
    "windows-x86_64": { signature: "windows" },
  },
};
test("同时替换两个 macOS 签名，保留其他平台", () => {
  const result = setSignature(structuredClone(data), "2.4.0", "new");
  for (const [k, v] of Object.entries(result.platforms)) {
    if (k.startsWith("darwin")) assert.deepEqual(v, { url, signature: "new" });
    else assert.deepEqual(v, data.platforms[k]);
  }
});
test("拒绝非正式版、错误地址、版本不符及无效签名", () => {
  for (const version of ["2.4.0-beta.3", "2.4.1"])
    assert.throws(() => setSignature(structuredClone(data), version, "new"));
  const bad = structuredClone(data);
  bad.platforms["darwin-aarch64"].url = "https://example.org/other";
  assert.throws(() => setSignature(bad, "2.4.0", "new"));
  assert.throws(() => checkSignature(Buffer.from("data"), "invalid"));
});
test("仅允许受保护的主分支签名，工作流不能修改发布", () => {
  const text = readFileSync(
    new URL("../../.github/workflows/notarize-macos.yml", import.meta.url),
    "utf8",
  );
  assert.match(text, /github.ref == 'refs\/heads\/main'/);
  assert.match(text, /environment: macos-release/);
  assert.match(text, /contents: read/);
  assert.doesNotMatch(
    text,
    /contents: write|release upload|release create|self-hosted/,
  );
});

test("独立更新签名命令保留空密码，避免向托管机器请求交互输入", () => {
  const text = readFileSync(
    new URL("../../.github/workflows/notarize-macos.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    text,
    /TAURI_SIGNING_PRIVATE_KEY_PASSWORD: .*secrets\.TAURI_SIGNING_PRIVATE_KEY_PASSWORD/,
  );
  assert.doesNotMatch(text, /unset TAURI_SIGNING_PRIVATE_KEY_PASSWORD/);
});
