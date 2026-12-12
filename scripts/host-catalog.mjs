import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ensure, safeId, validateDetails, checkScreenshot, MiB } from "./validate.mjs";

const repository = "Llllviaaaa/Qianji-Plugins";
const allowedFiles = /^(?:package\.json|README\.md|NOTICE\.md|LICENSE|[a-z][a-z0-9-]*\.tsx?)$/;
const fields = ["name", "version", "type", "description", "author", "keywords", "license", "qianji", "market"];
const hostFields = ["id", "name", "description", "host", "client", "targets", "inject", "provides", "defaultConfig", "configSchema"];

export function checkHostManifest(data, id) {
  const q = data.qianji;
  ensure(data.name === id && q?.id === id && q.host === "./index.ts" && data.type === "module",
    "Host 的目录名、包名和 ID 必须一致，入口固定为 ./index.ts");
  ensure(Object.keys(data).every(key => fields.includes(key)) && Object.keys(q).every(key => hostFields.includes(key)),
    "Host 插件不接受脚本、外部依赖、权限字段或未知配置");
  ensure(q.client === undefined || q.client === "./client.tsx", "无效的 Host 插件界面入口");
  ensure(data.market?.kind === "market", "主题不允许使用 Host 入口");
  validateDetails(data);
}

// Compare every Git blob, including its name and mode. The installer's Git
// checkout copies the entire directory, so unlisted entries must fail too.
export function verifySource(base, id, commit) {
  safeId(id);
  ensure(typeof commit === "string" && /^[a-f0-9]{40}$/.test(commit), "需要完整的源码提交哈希");
  const path = "host-extensions/" + id;
  const dir = join(base, path);
  ensure(lstatSync(dir).isDirectory(), "Host 插件必须为真实目录");
  const listed = execFileSync("git", ["--no-replace-objects", "ls-tree", "-z", commit + ":" + path],
    { cwd: base, encoding: "utf8", maxBuffer: MiB }).split("\0").filter(Boolean);
  const names = readdirSync(dir).sort();
  ensure(names.length === listed.length && names.length <= 200, "源码与固定提交文件数量不同或超过上限");
  const tree = new Set(listed);
  let size = 0;
  const files = new Map();
  for (const name of names) {
    ensure(allowedFiles.test(name) && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(name), "不支持的文件名 " + name);
    const file = join(dir, name);
    const stat = lstatSync(file);
    size += stat.size;
    ensure(stat.isFile() && stat.nlink === 1 && size <= 8 * MiB, "不支持链接、子目录或超出大小上限的文件");
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(file)).replaceAll("\r\n", "\n");
    ensure(content.trim() && !content.includes("\0"), "无效源码 " + name);
    const hash = createHash("sha1").update("blob " + Buffer.byteLength(content) + "\0").update(content).digest("hex");
    ensure(tree.has("100644 blob " + hash + "\t" + name), name + " 与固定提交不符或不是普通文件");
    files.set(name, content);
  }
  ensure(files.has("package.json") && files.has("index.ts") && files.has("README.md"), "缺少 Host 入口、清单或说明");
  const data = JSON.parse(files.get("package.json"));
  checkHostManifest(data, id);
  ensure(Boolean(data.qianji.client) === files.has("client.tsx") && !files.has("client.ts"), "界面入口必须显式声明");
  return data;
}

export function hostEntries(base) {
  const releases = join(base, "host-releases.json");
  const host = join(base, "host-extensions");
  const pins = lstatSync(releases, { throwIfNoEntry: false });
  if (!pins && !lstatSync(host, { throwIfNoEntry: false })) return [];
  ensure(pins?.isFile() && lstatSync(host).isDirectory(), "缺少 Host 版本表或源码目录");
  const refs = JSON.parse(readFileSync(releases, "utf8"));
  const ids = readdirSync(host).sort();
  ensure(refs && typeof refs === "object" && !Array.isArray(refs) &&
    Object.keys(refs).length === ids.length && ids.every(id => Object.hasOwn(refs, id)), "每个 Host 目录必须对应一个固定版本");
  return ids.map(id => {
    const commit = refs[id];
    const data = verifySource(base, id, commit);
    const { version, description, author, keywords, qianji: q, market: m } = data;
    checkScreenshot(join(base, "screenshots", id + ".png"));
    const path = "host-extensions/" + id;
    return {
      id, name: q.name, version, description, author, category: m.category,
      keywords, capabilities: m.capabilities, targets: q.targets, minHostVersion: m.minHostVersion,
      sourceUrl: "https://github.com/" + repository + "/tree/" + commit + "/" + path,
      kind: m.kind, usage: m.usage, screenshots: ["./screenshots/" + id + ".png"],
      publishedAt: m.publishedAt, changelog: m.changelog,
      source: { type: "github", repository, commit, path },
    };
  });
}
