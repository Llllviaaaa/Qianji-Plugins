import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../extensions/markdown-table/table.ts";

test("从 Excel 复制 TSV 时保留前导零、逗号、空列和重复记录", () => {
  const text = "\uFEFF编号\t书目\t备注\r\n001\tA,B\t\r\n001\tA,B\t\r\n";
  const result = convert(text);
  assert.equal(result.delimiter, "\t");
  assert.deepEqual(result.data, [["001", "A,B", ""], ["001", "A,B", ""]]);
  assert.equal(result.markdown, "| 编号 | 书目 | 备注 |\n| --- | --- | --- |\n| 001 | A,B |  |\n| 001 | A,B |  |");
});

test("CSV 可包含成对引号、字段内换行与制表符", () => {
  const result = convert('"标\t题",说明\n"笔记,甲","第一行\r\n第二行""引用"""');
  assert.equal(result.delimiter, ",");
  assert.deepEqual(result.headers, ["标\t题", "说明"]);
  assert.equal(result.data[0][1], '第一行\n第二行"引用"');
  assert.match(result.markdown, /第一行<br>第二行"引用"/);
});

test("用户选择分隔符和无表头时保留第一行", () => {
  const result = convert("A\tB,C\nD,E", ",", false);
  assert.deepEqual(result.headers, ["列 1", "列 2"]);
  assert.deepEqual(result.data, [["A\tB", "C"], ["D", "E"]]);
});

test("竖线、反斜线、HTML 与行内格式在 Markdown 中按正文输出", () => {
  const result = convert("路径,内容\nA\\B|C,<p>**x** & [a](b)");
  assert.equal(result.markdown.split("\n")[2], "| A\\\\B\\|C | &lt;p&gt;\\*\\*x\\*\\* &amp; \\[a\\](b) |");
});

test("未闭合引号、列数不一致和单列输入均给出可操作提示", () => {
  for (const [source, error] of [
    ['a,b\n"c,d', /第 2 条记录的引号未闭合/],
    ['a,b\n"c"x,d', /结束引号后/],
    ["a,b\nc,d,e", /第 2 条记录有 3 列/],
    ["只有一列", /没有识别出多列/],
  ]) assert.throws(() => convert(source), error);
});

test("限制超大输入和列数，完整输出包含超过 100 行的内容", () => {
  assert.throws(() => convert("x".repeat(200001)), /20 万/);
  assert.throws(() => convert(",".repeat(64)), /64 列/);
  assert.throws(() => convert("a,b\n".repeat(2001)), /2,000 行/);
  assert.throws(() => convert(("c,".repeat(20) + "c\n").repeat(1000)), /20,000 个单元格/);
  const long = convert("a,b\n".repeat(200));
  assert.equal(long.markdown.split("\n").length, 201);
});
