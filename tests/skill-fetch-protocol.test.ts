import test from "node:test";
import assert from "node:assert/strict";
import { buildFetchTask } from "@/lib/skill-engine/fetch-protocol";

test("取数任务过滤掉付费只计数/沙盒/默认关闭等报告层护栏步骤", () => {
  const steps = [
    "写清站点、价格带和成本假设",
    "用沙盒里的样本市场数据看需求，并标明不是真实行情",
    "给出做或不做的结论",
    "真实产品里的付费数据调用要先说明次数，这里只计数",
  ];
  const task = buildFetchTask(steps, {}, "产品调研");
  assert.ok(!task.includes("只计数"), "不应把『只计数』喂给取数模型");
  assert.ok(!task.includes("沙盒"), "不应把『沙盒样本』喂给取数模型");
  assert.ok(task.includes("写清站点"), "应保留真实的取数相关步骤");
  assert.ok(task.includes("先用关键词/竞品搜索工具找出"), "未给ASIN时应指引先搜竞品");
});

test("给了ASIN时取数任务要求先查该ASIN真实数据", () => {
  const task = buildFetchTask(["分析差评"], { asin: "B09CQ7DGD8" }, "评论分析");
  assert.match(task, /B09CQ7DGD8/);
  assert.match(task, /必须先用工具查询该 ASIN/);
});

test("取数任务注入正向取数指令，禁止复述冒充数据", () => {
  const task = buildFetchTask([], { brief: "三管腰挂箭袋" }, "细分市场发现");
  assert.ok(task.includes("三管腰挂箭袋"), "应带上用户补充信息");
  assert.ok(task.includes("先选一个可用工具发起真实调用"), "应要求先真实调用工具");
  assert.ok(task.includes("至少成功取数一次后"), "应强调先取数再data");
});
