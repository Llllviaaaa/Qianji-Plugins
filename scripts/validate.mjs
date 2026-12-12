import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const MiB = 1024 * 1024;
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const version = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;

export function ensure(ok, message) {
  if (!ok) throw new Error(message);
}

export function safeId(id) {
  ensure(/^[a-z][a-z0-9-]{0,79}$/.test(id) && !reserved.test(id)
    && !Object.hasOwn(Object.prototype, id), "仅接受小写字母开头的插件 ID，不能使用系统保留名");
}

function text(value, key, max = 256) {
  ensure(typeof value === "string" && value.trim() && value === value.trim() && value.length <= max
    && !/[\u0000\u202a-\u202e\u2066-\u2069]/u.test(value), "无效字段 " + key);
}

function labels(values, key) {
  ensure(Array.isArray(values) && values.length > 0 && values.length <= 32, "需要 1 至 32 项 " + key);
  for (const label of values) text(label, key, 1024);
}

export function validateManifest(data, id) {
  const { qianji: q } = data;
  ensure(data.name === id && q?.id === id, "目录名、name、qianji.id 必须一致");
  ensure(["./client.ts", "./client.tsx"].includes(q.client), "必须声明 client.ts 或 client.tsx 入口");
  ensure(Object.keys(data).every(k => ["name", "version", "author", "description", "keywords", "qianji", "market", "license", "type"].includes(k))
    && (data.type === undefined || data.type === "module")
    && Object.keys(q).every(k => ["id", "name", "description", "targets", "contributes", "client"].includes(k)),
    "仅接受客户端插件，不支持 Host、权限、脚本、依赖或未知配置");
  validateDetails(data);
}

export function validateDetails(data) {
  const { qianji: q, market: m } = data;
  text(q.name, "qianji.name");
  text(data.author, "author");
  text(data.description, "description", 4096);
  ensure(q.description === data.description, "qianji.description 与 description 必须一致");
  labels(data.keywords, "keywords");
  ensure(Array.isArray(q.targets) && q.targets.length > 0 && q.targets.length <= 2
    && new Set(q.targets).size === q.targets.length && q.targets.every(t => ["agent", "bot"].includes(t)),
    "targets 仅支持 agent 和 bot");
  ensure(m?.kind === "market" || m?.kind === "theme", "market.kind 必须是 market 或 theme");
  text(m.category, "category");
  text(m.usage, "usage", 8192);
  text(m.changelog, "changelog", 8192);
  labels(m.capabilities, "capabilities");
  for (const v of [data.version, m.minHostVersion]) {
    ensure(typeof v === "string" && version.test(v), "version 和 minHostVersion 必须是 x.y.z");
  }
  ensure(typeof m.publishedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.publishedAt)
    && Number.isFinite(Date.parse(m.publishedAt)) && new Date(m.publishedAt).toISOString().slice(0, 10) === m.publishedAt,
    "publishedAt 需要有效日期 YYYY-MM-DD");
}

export function sources(directory) {
  ensure(lstatSync(directory).isDirectory(), "扩展必须为真实目录");
  const files = {};
  let size = 0;
  const entries = readdirSync(directory).sort();
  ensure(entries.length <= 200, "插件最多 200 个文件");
  const seen = new Set();
  for (const file of entries) {
    ensure(file.toLowerCase() !== "index.ts", "index.ts 会被识别为 Host 入口，请改用其他文件名");
    ensure((file === "package.json" || /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,128}\.(?:tsx?|css)$/.test(file))
      && !reserved.test(file) && !seen.has(file.toLowerCase()), "文件名无效或不支持 " + file);
    seen.add(file.toLowerCase());
    const path = join(directory, file);
    const stat = lstatSync(path);
    ensure(stat.isFile(), "不允许子目录或符号链接 " + file);
    size += stat.size;
    ensure(size <= 8 * MiB, "插件源文件超过 8 MiB");
    const value = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)).replaceAll("\r\n", "\n");
    ensure(value.trim() && !value.includes("\0"), "源文件为空或包含二进制内容 " + file);
    files[file] = value;
  }
  ensure(files["package.json"], "缺少 package.json");
  return files;
}

export function checkScreenshot(path) {
  const stat = lstatSync(path);
  ensure(stat.isFile() && stat.size <= 3 * MiB, "每张截图必须是 3 MiB 以下的 PNG 文件");
  const png = readFileSync(path);
  ensure(png.subarray(0, 16).toString("hex") === "89504e470d0a1a0a0000000d49484452"
    && png.subarray(-12).toString("hex") === "0000000049454e44ae426082"
    && png.readUInt32BE(16) >= 320 && png.readUInt32BE(20) >= 200, "需提供至少 320×200 的 PNG 实际截图");
}
