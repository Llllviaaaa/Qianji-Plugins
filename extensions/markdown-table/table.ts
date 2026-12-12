export type Delimiter = "auto" | "," | "\t";

function detect(text: string) {
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "\t") return "\t";
    if (c === "\n") break;
  }
  return ",";
}

function parse(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= text.length; i++) {
    // 额外的分隔符用于收好最后一行，即使最后一格为空。
    const c = text[i] ?? "\n";
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === delimiter || c === "\n") {
      row.push(cell);
      cell = "";
      closed = false;
      if (row.length > 64) throw new Error("一次最多转换 64 列。");
      if (c !== "\n") continue;
      if (row.length > 1 || row[0].trim()) {
        if (rows.length && rows[0].length !== row.length) {
          throw new Error(`第 ${rows.length + 1} 条记录有 ${row.length} 列，第一条有 ${rows[0].length} 列。请检查分隔符和引号。`);
        }
        rows.push(row);
        if (rows.length > 2000 || rows.length * row.length > 20000) {
          throw new Error("一次最多转换 2,000 行、20,000 个单元格，请分段粘贴。");
        }
      }
      row = [];
    } else if (closed) {
      if (c !== " ") throw new Error(`第 ${rows.length + 1} 条记录的结束引号后应为分隔符或换行。`);
    } else if (c === '"' && cell === "") quoted = true;
    else cell += c;
  }
  if (quoted) throw new Error(`第 ${rows.length + 1} 条记录的引号未闭合。`);
  if (!rows.length || rows[0].length < 2) throw new Error("没有识别出多列，请粘贴带制表符或逗号的数据。");
  return rows;
}

// 转义行内格式与 HTML，只有真实的单元格内换行会变成 <br>。
function escapeCell(value: string) {
  return value.trim().replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/[\\|*_~`[\]]/g, "\\$&").replaceAll("\n", "<br>");
}

export function convert(text: string, mode: Delimiter = "auto", hasHeader = true) {
  if (text.length > 200_000) throw new Error("一次最多转换 20 万字符，请分段粘贴。");
  const flat = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/^\n+/, "");
  const delimiter = mode === "auto" ? detect(flat) : mode;
  const rows = parse(flat, delimiter);
  const headers = hasHeader ? rows[0] : rows[0].map((_, i) => "列 " + (i + 1));
  const data = hasHeader ? rows.slice(1) : rows;
  const line = (cells: string[]) => "| " + cells.map(escapeCell).join(" | ") + " |";
  const markdown = [line(headers), line(headers.map(() => "---")), ...data.map(line)].join("\n");
  return { headers, data, delimiter, markdown };
}
