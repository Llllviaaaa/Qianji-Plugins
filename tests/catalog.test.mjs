import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
import { buildCatalog, verifyUpgrades, syncArtifacts } from "../scripts/catalog.mjs";
import { safeId, validateManifest, checkScreenshot } from "../scripts/validate.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { index, artifacts } = buildCatalog();
const manifest = id => JSON.parse(readFileSync(resolve(root, "extensions", id, "package.json"), "utf8"));
const base = "https://raw.githubusercontent.com/Llllviaaaa/Qianji-Plugins/main/";

test("全量重新生成结果与发布文件逐字节相符，发现过期文件会拒绝发布", () => {
  assert.deepEqual(buildCatalog().artifacts, artifacts);
  syncArtifacts(root, artifacts, false);
  const stale = new Map(artifacts);
  stale.set("index.json", "{}");
  assert.throws(() => syncArtifacts(root, stale, false), /已过期/);
  assert.equal(index.schemaVersion, 1);
  assert.deepEqual(index.items.map(item => item.id), [
    ...readdirSync(resolve(root, "extensions")), ...readdirSync(resolve(root, "host-extensions")),
  ].sort());
  assert.deepEqual(index.items.map(item => item.id + ".png").sort(), readdirSync(resolve(root, "screenshots")).sort());
});

for (const item of index.items.filter(item => item.source.type === "bundle")) {
  test(item.id + " 索引、截图、包内清单、源码和摘要一一对应", () => {
    const { source, id, screenshots, targets, kind, version } = item;
    assert.equal(source.type, "bundle");
    assert.equal(new URL(source.url, base).href, base + "plugins/" + id + ".json");
    assert.equal(new URL(screenshots[0], base).href, base + "screenshots/" + id + ".png");
    const bytes = readFileSync(resolve(root, source.url));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), source.sha256);
    const { files } = JSON.parse(bytes.toString("utf8"));
    const pkg = JSON.parse(files["package.json"]);
    assert.deepEqual(pkg, manifest(id));
    assert.equal(pkg.qianji.id, id);
    assert.equal(pkg.version, version);
    assert.equal(pkg.market.kind, kind);
    assert.deepEqual(pkg.qianji.targets, targets);
    assert.ok(files[pkg.qianji.client.slice(2)]);
    assert.equal(pkg.qianji.host, undefined);
    for (const [file, source] of Object.entries(files)) {
      assert.equal(readFileSync(resolve(root, "extensions", id, file), "utf8").replaceAll("\r\n", "\n"), source);
    }
  });
}

test("禁止非法标识、路径和非 PNG 截图", () => {
  for (const id of ["../escape", "a/b", "A", "a.b", "nul", "lpt1", "constructor", "x".repeat(81)]) {
    assert.throws(() => safeId(id));
  }
  assert.throws(() => checkScreenshot(resolve(root, "index.json")), /PNG/);
});

test("客户端清单拒绝脚本、Host、虚构权限及错误的版本、日期和平台", () => {
  for (const mutation of [
    m => { m.scripts = { install: "no" }; },
    m => { m.qianji.host = "./host.ts"; },
    m => { m.qianji.permissions = []; },
    m => { m.qianji.client = "../client.ts"; },
    m => { m.qianji.targets = ["agent", "agent"]; },
    m => { m.version = "1.2"; },
    m => { m.market.kind = "unknown"; },
    m => { m.market.publishedAt = "2026-02-29"; },
    m => { m.market.usage = "   "; },
    m => { m.market.capabilities = Array(33).fill("操作"); },
  ]) {
    const data = manifest("text-workshop");
    mutation(data);
    assert.throws(() => validateManifest(data, "text-workshop"));
  }
});

test("对照上次发布，安装包有变化时要求递增数字版本并更新说明和日期", () => {
  const old = { items: [{ id: "demo", version: "1.9.9", changelog: "初版",
    publishedAt: "2026-12-10", source: { sha256: "a" } }] };
  const next = structuredClone(old);
  const item = next.items[0];
  verifyUpgrades(old, next);
  item.source.sha256 = "b";
  assert.throws(() => verifyUpgrades(old, next), /版本号/);
  item.version = "1.8.0";
  assert.throws(() => verifyUpgrades(old, next), /版本号/);
  item.version = "1.10.0";
  assert.throws(() => verifyUpgrades(old, next), /changelog/);
  item.changelog = "可以导出";
  item.publishedAt = "2026-11-01";
  assert.throws(() => verifyUpgrades(old, next), /publishedAt/);
  item.publishedAt = "2026-12-11";
  verifyUpgrades(old, next);
});
