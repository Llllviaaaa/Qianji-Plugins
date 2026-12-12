import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

function luminance(hex) {
  const values = Array.from(Buffer.from(hex, "hex"), byte => {
    const x = byte / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
}

for (const [id, scheme] of [["theme-porcelain", "light"], ["theme-night-harbor", "dark"]]) {
  const entry = new URL("../extensions/" + id + "/client.ts", import.meta.url);
  const source = readFileSync(entry, "utf8");
  test(id + " 使用可卸载的主题令牌，保留用户局部样式", () => {
    assert.match(source, /ctx\.styles\.injectGlobal\(/);
    assert.match(source, /:where\(body\)\s*\{/);
    assert.ok(source.includes("color-scheme: " + scheme));
    assert.doesNotMatch(source, /!important|@import|url\(|\b(?:localStorage|document|window|fetch|themeService)\b/);
    const keys = [...source.matchAll(/^\s*--([a-z0-9-]+):/gm)].map(m => m[1]);
    assert.equal(new Set(keys).size, keys.length);
  });
  test(id + " 正文、辅助文字、状态及操作按钮在各实色背景上对比度至少为 4.5", () => {
    const colors = new Map([...source.matchAll(/--qj-([a-z-]+): #([a-f0-9]{6});/g)]
      .map(([, token, value]) => [token, luminance(value)]));
    function compare(fg, bg) {
      const a = colors.get(fg);
      const b = colors.get(bg);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      assert.ok(ratio >= 4.5, fg + " / " + bg + " = " + ratio.toFixed(2));
    }
    for (const fg of ["text-primary", "text-secondary", "text-muted", "brand-primary",
      "status-success", "status-warning", "status-danger", "status-info"]) {
      for (const bg of ["app", "canvas", "sidebar", "surface", "subtle", "elevated"]) compare(fg, "bg-" + bg);
    }
    compare("brand-contrast", "brand-primary");
    compare("brand-contrast", "brand-hover");
    compare("text-inverse", "text-primary");
  });
}
