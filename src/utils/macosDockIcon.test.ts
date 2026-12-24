import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { decode } from "fast-png";
import { describe, expect, it } from "vitest";

const tauri = resolve(import.meta.dirname, "../../src-tauri");

describe("macOS Dock 图标", () => {
  it.each(["icon.icns", "icon-light.icns"])(
    "%s 的明暗切换资源保留与安装包一致的透明边距",
    (name) => {
      const source = readFileSync(resolve(tauri, "src/native_icon.rs"), "utf8");
      expect(source).toContain(`include_bytes!("../icons/${name}")`);

      const file = readFileSync(resolve(tauri, "icons", name));
      expect(file.toString("ascii", 0, 4)).toBe("icns");
      const sizes = new Set<number>();
      // 每个 ICNS 条目的长度都包含自身的八字节头部。
      for (let start = 8; start < file.length; ) {
        const length = file.readUInt32BE(start + 4);
        expect(length).toBeGreaterThan(8);
        const entry = file.subarray(start + 8, start + length);
        start += length;
        if (entry.readUInt32BE(0) !== 0x89504e47) continue;
        const { data, width, height, channels } = decode(entry);
        expect(width).toBe(height);
        expect(channels).toBe(4);
        sizes.add(width);
        const margin = Math.round((width * 100) / 1024);
        const mid = width / 2;
        for (let i = 0; i < width; i++) {
          const opaque = i >= margin && i < width - margin;
          expect(data[(mid * width + i) * 4 + 3] >= 128).toBe(opaque);
          expect(data[(i * width + mid) * 4 + 3] >= 128).toBe(opaque);
        }
      }
      expect(sizes).toEqual(new Set([32, 64, 128, 256, 512, 1024]));
    },
  );
});
