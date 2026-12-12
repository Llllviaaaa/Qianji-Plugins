import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { buildCatalog, verifyUpgrades } from "../scripts/catalog.mjs";
import { checkHostManifest, verifySource } from "../scripts/host-catalog.mjs";
import { validateManifest } from "../scripts/validate.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = filename => JSON.parse(readFileSync(join(root, filename), "utf8"));
const refs = read("host-releases.json");
const { index, artifacts } = buildCatalog();
const hosts = index.items.filter(item => item.source.type === "github");
const repo = "Llllviaaaa/Qianji-Plugins";

test("静态包和 GitHub 固定版本都可从同一目录发现，且没有未识别来源", () => {
  assert.deepEqual(hosts.map(item => item.id), Object.keys(refs).sort());
  assert.ok(index.items.every(item => ["bundle", "github"].includes(item.source.type)));
  assert.ok(hosts.some(item => item.id === "cc-safety-net") && hosts.some(item => item.id === "dsh-remote"));
});

for (const item of hosts) {
  test(item.id + " 对应同仓固定提交、目录、清单和截图，无静态安装包", () => {
    const { id, version, targets, source, screenshots, sourceUrl } = item;
    const path = "host-extensions/" + id;
    assert.deepEqual(source, { type: "github", repository: repo, path, commit: refs[id] });
    assert.equal(sourceUrl, "https://github.com/" + repo + "/tree/" + refs[id] + "/" + path);
    assert.deepEqual(screenshots, ["./screenshots/" + id + ".png"]);
    assert.equal(artifacts.has("plugins/" + id + ".json"), false);
    const pkg = read(path + "/package.json");
    assert.equal(pkg.version, version);
    assert.equal(pkg.qianji.host, "./index.ts");
    assert.deepEqual(pkg.qianji.targets, targets);
    assert.throws(() => validateManifest(pkg, id));
  });
}

test("固定版本不能使用分支、短提交或目录外路径", () => {
  for (const pin of ["", "main", "HEAD", "abcdef0", "a".repeat(39), "0".repeat(41)]) {
    assert.throws(() => verifySource(root, hosts[0].id, pin), /完整/);
  }
  assert.throws(() => verifySource(root, "../escape", hosts[0].source.commit), /插件 ID/);
});

test("Host 渠道拒绝依赖、安装脚本、虚构权限、非标准入口和主题", () => {
  for (const mutate of [
    p => { p.dependencies = { dependency: "*" }; },
    p => { p.scripts = { install: "no" }; },
    p => { p.qianji.permissions = {}; },
    p => { p.qianji.host = "../index.ts"; },
    p => { p.qianji.client = "./unsafe.js"; },
    p => { p.market.kind = "theme"; },
  ]) {
    const { id, source } = hosts[0];
    const pkg = read(source.path + "/package.json");
    mutate(pkg);
    assert.throws(() => checkHostManifest(pkg, id));
  }
});

test("更换 Git 提交、仓库、目录或渠道时同样校验版本和更新说明", () => {
  const old = { items: [hosts[0]] };
  verifyUpgrades(old, structuredClone(old));
  for (const change of [
    { commit: "a".repeat(40) }, { repository: "example/other" }, { path: "host-extensions/other" },
    { type: "bundle", sha256: "b".repeat(64), url: "./plugins/demo.json" },
  ]) {
    const next = structuredClone(old);
    Object.assign(next.items[0].source, change);
    assert.throws(() => verifyUpgrades(old, next), /版本号/);
    next.items[0].version = "999.0.0";
    assert.throws(() => verifyUpgrades(old, next), /changelog/);
    next.items[0].changelog = "新的说明";
    verifyUpgrades(old, next);
  }
});
