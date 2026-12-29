import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { load } from "js-yaml";
import { collect, manifest } from "./stable-assets.mjs";

test("只接受正式标签，每个平台都需要唯一更新包和对应的签名", () => {
  const root = mkdtempSync(join(tmpdir(), "mozi-stage-"));
  const dir = join(root, "out");
  for (const [platform, sub, file, suffix] of [
    ["mac", "macos", "墨知.app.tar.gz", "aarch64.app.tar.gz"],
    ["windows", "nsis", "Mozi.exe", "x64-setup.exe"],
    ["linux", "deb", "墨知.deb", "amd64.deb"],
  ]) {
    const src = join(root, sub);
    mkdirSync(src);
    const path = join(src, file);
    writeFileSync(path, platform);
    const run = (tag = "v2.4.0") => collect(platform, tag, root, dir);
    assert.throws(() => run(), /ENOENT/);
    writeFileSync(path + ".sig", "bad");
    assert.throws(() => run("v2.4.0-beta.1"));
    run();
    const final = join(dir, "Mozi_2.4.0_" + suffix);
    assert.equal(readFileSync(final, "utf8"), platform);
    assert.equal(readFileSync(final + ".sig", "utf8"), "bad");
    writeFileSync(join(src, "copy-" + file), platform);
    assert.throws(() => run(), /恰好/);
  }
  assert.throws(() => manifest(dir, "v2.4.0", ""));
});
test("正式版必须等待公证与跨平台验签，只有 Beta 可以直接上传", () => {
  const { jobs } = load(
    readFileSync(
      new URL("../../.github/workflows/release.yml", import.meta.url),
      "utf8",
    ),
  );
  for (const platform of ["macos", "windows", "linux"]) {
    const steps = jobs["build-" + platform].steps;
    const upload = steps.find(
      (s) =>
        s.uses?.startsWith("tauri-apps/") ||
        s.run?.includes("gh release upload"),
    );
    assert.match(upload.if, /channel == 'beta'/);
    assert.match(
      steps.find((s) => s.with?.name?.startsWith("stable-")).if,
      /channel == 'stable'/,
    );
  }
  assert.ok(jobs.apple.needs.includes("build-macos"));
  const verify = jobs["verify-published-assets"];
  assert.ok(verify.needs.includes("apple"));
  const inputs = verify.steps
    .filter((s) => s.uses?.startsWith("actions/download-artifact"))
    .map((s) => s.with);
  assert.deepEqual(
    inputs.map((s) => s.name),
    ["Mozi-notarized", "stable-windows", "stable-linux"],
  );
  assert.match(inputs[0]["run-id"], /needs.apple.outputs.run/);
  const publish = jobs["publish-update-index"];
  assert.deepEqual(publish.needs, ["verify-published-assets"]);
  assert.match(
    publish.steps.find((s) => s.run?.includes("publish-stable.sh")).if,
    /channel == 'stable'/,
  );
});
