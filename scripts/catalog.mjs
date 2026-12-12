import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensure, safeId, validateManifest, sources, checkScreenshot, MiB } from "./validate.mjs";
import { hostEntries } from "./host-catalog.mjs";

const script = fileURLToPath(import.meta.url);
const repository = "https://github.com/Llllviaaaa/Qianji-Plugins";
const root = resolve(dirname(script), "..");
const json = value => JSON.stringify(value, null, 2) + "\n";

export function buildCatalog(base = root) {
  const artifacts = new Map();
  const extensions = join(base, "extensions");
  const screenshots = join(base, "screenshots");
  ensure(lstatSync(extensions).isDirectory() && lstatSync(screenshots).isDirectory(), "缺少真实源码或截图目录");
  const ids = readdirSync(extensions).sort();
  ensure(ids.length > 0 && ids.length <= 1000, "需要 1 至 1000 个插件");
  const items = ids.map(id => {
    try {
      safeId(id);
      const files = sources(join(extensions, id));
      const manifest = JSON.parse(files["package.json"]);
      validateManifest(manifest, id);
      const { version, author, description, keywords, qianji: q, market: m } = manifest;
      ensure(files[q.client.slice(2)], "声明的入口文件不存在");
      checkScreenshot(join(screenshots, id + ".png"));
      const payload = json({ files });
      ensure(Buffer.byteLength(payload) <= 8 * MiB, "插件包超过 8 MiB");
      const filename = "plugins/" + id + ".json";
      artifacts.set(filename, payload);
      return {
        id, name: q.name, version, description, author, category: m.category,
        keywords, capabilities: m.capabilities, targets: q.targets, minHostVersion: m.minHostVersion,
        sourceUrl: repository + "/tree/main/extensions/" + id, kind: m.kind, usage: m.usage,
        screenshots: ["./screenshots/" + id + ".png"], publishedAt: m.publishedAt, changelog: m.changelog,
        source: { type: "bundle", url: "./" + filename, sha256: createHash("sha256").update(payload).digest("hex") },
      };
    } catch (error) {
      throw new Error(id + " · " + error.message, { cause: error });
    }
  });
  items.push(...hostEntries(base));
  items.sort((a, b) => a.id === b.id ? 0 : a.id < b.id ? -1 : 1);
  ensure(items.length <= 1000 && new Set(items.map(item => item.id)).size === items.length,
    "插件 ID 不能重复，目录最多包含 1000 项");
  const index = { schemaVersion: 1, name: "千机官方插件", items };
  const data = json(index);
  ensure(Buffer.byteLength(data) <= 3 * MiB, "索引超过 3 MiB");
  artifacts.set("index.json", data);
  return { index, artifacts };
}

export function verifyUpgrades(before, after) {
  const current = new Map(after.items.map(item => [item.id, item]));
  for (const prior of before.items) {
    const next = current.get(prior.id);
    if (!next) continue;
    const a = prior.source, b = next.source;
    const unchanged = a.type === "github"
      ? b.type === "github" && a.repository === b.repository && a.commit === b.commit && a.path === b.path
      : a.type === b.type && a.sha256 === b.sha256 && a.url === b.url;
    if (unchanged) continue;
    const old = prior.version.split(".").map(Number);
    const delta = next.version.split(".").map((x, i) => Number(x) - old[i]).find(n => n !== 0);
    ensure(delta > 0, prior.id + " · 变更了安装包，请提高版本号");
    ensure(prior.changelog !== next.changelog, prior.id + " · 请更新 changelog");
    ensure(prior.publishedAt <= next.publishedAt, prior.id + " · publishedAt 不可早于上一版");
  }
}

export function syncArtifacts(base, artifacts, write) {
  const bundles = join(base, "plugins");
  if (write) mkdirSync(bundles, { recursive: true });
  ensure(lstatSync(bundles).isDirectory(), "plugins 必须为真实目录");
  for (const name of readdirSync(bundles)) {
    ensure(artifacts.has("plugins/" + name), "请手动移除多余安装包 " + name);
  }
  for (const [name, payload] of artifacts) {
    const path = join(base, name);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    ensure(!stat || (stat.isFile() && stat.nlink === 1), "不支持链接文件 " + name);
    if (write) writeFileSync(path, payload);
    else ensure(stat && readFileSync(path).equals(Buffer.from(payload)), name + " 缺失或已过期，请运行 npm run build");
  }
}

function main([action, option, commit, ...rest]) {
  const compare = action === "check" && option === "--base" && /^[a-f0-9]{40}$/.test(commit);
  ensure(["build", "check"].includes(action) && (!option || compare) && !rest.length,
    "用法：node scripts/catalog.mjs build 或 check [--base <commit>]");
  const { index, artifacts } = buildCatalog(root);
  if (compare) {
    const old = execFileSync("git", ["show", commit + ":index.json"], { cwd: root, maxBuffer: 4 * MiB });
    verifyUpgrades(JSON.parse(old.toString("utf8")), index);
  }
  syncArtifacts(root, artifacts, action === "build");
  console.log((action === "build" ? "已生成 " : "已验证 ") + index.items.length + " 个插件及索引。");
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
