import test from "node:test";
import assert from "node:assert/strict";
import { extractAsins, pickPrimaryAsin, extractAsinsFromReport, pickPrimaryAsinFromReport } from "@/lib/skill-engine/asin-extract";

test("提取去重且保持首次出现顺序", () => {
  const text = "Easton B00IEPFDLO $24.72；Legend B08HN3XQQP $45.50；再看 B00IEPFDLO 评论987条。";
  assert.deepEqual(extractAsins(text), ["B00IEPFDLO", "B08HN3XQQP"]);
});

test("无 ASIN 时返回空数组 / null，不编造", () => {
  assert.deepEqual(extractAsins("只有价格带 $22.99–$45.50，没有具体 ASIN。"), []);
  assert.equal(pickPrimaryAsin("无数据 NEEDS_DATA"), null);
});

test("主 ASIN 取出现频次最高者", () => {
  const text = "候选 B0GV1V63LD、B01N4JZJBJ。重点分析 B01N4JZJBJ：B01N4JZJBJ 月销196，B01N4JZJBJ 评论987。";
  assert.equal(pickPrimaryAsin(text), "B01N4JZJBJ");
});

test("频次相同时取首次出现者", () => {
  assert.equal(pickPrimaryAsin("先 B00AAAAAAA 后 B00BBBBBB"), "B00AAAAAAA");
});

test("忽略非 B0 开头的 10 位串与其他噪声", () => {
  assert.deepEqual(extractAsins("订单号 A01ABCDEFG 不是ASIN；SKU XYZ123；真ASIN B09CQ7DGD8"), ["B09CQ7DGD8"]);
});

test("从报告 rows 提取 ASIN（markdown 正文只有改写描述、ASIN 只在商品明细表）", () => {
  const report = {
    markdown: "已获取5个ASIN详情，涉及4个父体；下方为商品明细。",
    rows: [
      { asin: "B09CQ7DGD8", brand: "SUNYA", price: 22.99 },
      { asin: "B0CWV1DSWM", brand: "SHENG-RUI", price: 24.99 },
      { asin: "B09CQ7DGD8", brand: "SUNYA迷彩", price: 28.99 },
    ],
  };
  assert.deepEqual(extractAsinsFromReport(report), ["B09CQ7DGD8", "B0CWV1DSWM"]);
  assert.equal(pickPrimaryAsinFromReport(report), "B09CQ7DGD8");
});

test("markdown 与 rows 的 ASIN 合并去重，保持首次出现顺序", () => {
  const report: { markdown: string; rows: Array<Record<string, string | number | null>> } = {
    markdown: "重点竞品 B00IEPFDLO 评论987条。",
    rows: [{ asin: "B08HN3XQQP", price: 45.5, note: null }, { asin: null, price: null, note: "再看 B00IEPFDLO" }],
  };
  assert.deepEqual(extractAsinsFromReport(report), ["B00IEPFDLO", "B08HN3XQQP"]);
});
