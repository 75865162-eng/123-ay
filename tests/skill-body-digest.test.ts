import test from "node:test";
import assert from "node:assert/strict";
import { extractSkillExecutionSections } from "@/lib/skill-body-digest";
import rawSkills from "@/data/lili/skill-bodies.json";

const bodies = rawSkills as Record<string, string>;

test("按标题提取执行段：保留粒粒步骤/工具/护栏，丢弃通用英文模板", () => {
  const markdown = [
    "---\nname: demo\n---",
    "# Demo",
    "## Capabilities",
    "- generic capability that should not reach the model ".repeat(50),
    "## Usage Examples",
    "example ".repeat(200),
    "## Workflow",
    "step ".repeat(300),
    "## 粒粒操作要点",
    "只做本店分析。",
    "## 步骤",
    "1. 先查店铺\n2. 再给结论",
    "## 粒粒 MCP 工具",
    "- `market_find_products`",
    "## 护栏",
    "只读，不写入。",
    "## Steps (EN)",
    "english steps that must be dropped ".repeat(100),
  ].join("\n\n");
  const out = extractSkillExecutionSections(markdown);
  assert.ok(out.keptSections >= 4, `expected >=4 execution sections, got ${out.keptSections}`);
  assert.ok(out.text.includes("只做本店分析"));
  assert.ok(out.text.includes("1. 先查店铺"));
  assert.ok(out.text.includes("market_find_products"));
  assert.ok(out.text.includes("只读，不写入"));
  assert.ok(!out.text.includes("generic capability"), "must drop Capabilities template");
  assert.ok(!out.text.includes("english steps"), "must drop Steps (EN) template");
  assert.ok(out.text.length < markdown.length / 3, "must be substantially smaller");
});

test("真实 SKILL.md：niche-finder 体积显著下降且保留工具与护栏", () => {
  const markdown = bodies["amazon-niche-finder"];
  assert.ok(markdown, "fixture must exist");
  const out = extractSkillExecutionSections(markdown);
  assert.ok(out.keptSections >= 4);
  assert.ok(out.text.includes("粒粒 MCP 工具"));
  assert.ok(out.text.includes("market_find_products"));
  assert.ok(!out.text.includes("## Capabilities"), "English capability template dropped");
  assert.ok(!out.text.includes("## Output Format"), "English output-format template dropped");
  assert.ok(out.text.length < markdown.length / 2, `expected <50% of ${markdown.length}, got ${out.text.length}`);
});

test("广告类 SKILL.md 的中文执行段（这个技能做什么/相关工具）同样保留", () => {
  const markdown = bodies["acos-spike-triage"];
  assert.ok(markdown, "fixture must exist");
  const out = extractSkillExecutionSections(markdown);
  assert.ok(out.text.includes("这个技能做什么"));
  assert.ok(out.text.includes("相关工具"));
  assert.ok(out.text.includes("护栏"));
  assert.ok(out.text.length < markdown.length / 2);
});

test("无执行段命中时回退原文并按预算截断", () => {
  const markdown = "## Capabilities\n" + "x".repeat(1000);
  const out = extractSkillExecutionSections(markdown, 100);
  assert.equal(out.keptSections, 0);
  assert.ok(out.truncated);
  assert.ok(out.text.includes("预算截断"));
  assert.ok(out.text.length <= 120);
});

test("保留 frontmatter 供版本/名称参考", () => {
  const markdown = "---\nname: demo\ndescription: test\n---\n## 步骤\n1. do it";
  const out = extractSkillExecutionSections(markdown);
  assert.ok(out.text.startsWith("---"), "frontmatter should be preserved");
  assert.ok(out.text.includes("name: demo"));
});
