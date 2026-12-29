import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const config = JSON.parse(
  readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url)),
);
const decode = (value) => Buffer.from(value, "base64");
const lines = (value) => decode(value).toString().trim().split(/\r?\n/);

// 只认墨知内置公钥和带 BLAKE2b 预哈希的 minisign 签名，同时验证可信注释。
export function checkSignature(bytes, signature) {
  const key = decode(lines(config.plugins.updater.pubkey)[1]);
  const [, encoded, comment, global] = lines(signature);
  const sig = decode(encoded);
  const prefix = "trusted comment: ";
  assert.equal(key.length, 42);
  assert.equal(sig.length, 74);
  assert.equal(sig.toString("ascii", 0, 2), "ED");
  assert(sig.subarray(2, 10).equals(key.subarray(2, 10)));
  assert(comment.startsWith(prefix));
  const pub = createPublicKey({
    format: "jwk",
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: key.subarray(10).toString("base64url"),
    },
  });
  const payload = createHash("blake2b512").update(bytes).digest();
  const detached = sig.subarray(10);
  assert(verify(null, payload, pub, detached), "更新包签名不匹配");
  const metadata = Buffer.concat([
    detached,
    Buffer.from(comment.slice(prefix.length)),
  ]);
  assert(verify(null, metadata, pub, decode(global)), "更新包注释签名不匹配");
}

export function setSignature(manifest, version, signature) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, version);
  const name = `Mozi_${version}_aarch64.app.tar.gz`;
  for (const arch of ["darwin-aarch64", "darwin-aarch64-app"]) {
    const entry = manifest.platforms[arch];
    assert.equal(
      entry.url,
      `https://github.com/Yunz93/Mozi/releases/download/v${version}/${name}`,
    );
    entry.signature = signature;
  }
  return manifest;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [mode, dir, version] = process.argv.slice(2);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  const file = join(dir, `Mozi_${version}_aarch64.app.tar.gz`);
  const json = join(dir, "latest.json");
  const sig = readFileSync(file + ".sig", "utf8").trim();
  checkSignature(readFileSync(file), sig);
  const data = JSON.parse(readFileSync(json));
  const updated = setSignature(structuredClone(data), version, sig);
  if (mode === "check") assert.deepEqual(updated, data);
  else {
    assert.equal(mode, "update");
    writeFileSync(json, JSON.stringify(updated, null, 2) + "\n");
  }
  console.log("已验证墨知更新包签名和 macOS 更新地址");
}
