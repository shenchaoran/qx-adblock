#!/usr/bin/env node
/*
 * 带货角标识别测试（两个知乎脚本共用同一份匹配逻辑）。
 *
 *   node tests/sales-label.test.js
 *
 * 覆盖：
 *   1. 命中：「100+购买」「1.2万人进店」「3w+人购买」等动态数字写法、HTML / 全角 / 零宽字符、
 *      角标被拆成「数字」「文案」多个字段、字符串里嵌套的 JSON、较深的嵌套。
 *   2. 不误杀：短标题、正文、普通数字字段、被拆字段拼起来像但不是角标的组合。
 *   3. 两份脚本里的匹配代码必须逐字一致（防止只改一边）。
 *   4. 命中与疑似漏网会写进 QX 日志（console.log），方便排查。
 *
 * 局限：数据按脚本读取的字段构造，不是知乎真实响应。
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const MAIN = read('custom/zhihu.ads.js');
const EXTRA = read('custom/zhihu.fmz.js');
const J = JSON.stringify;

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
}

function run(file, url, body) {
  let out; const logs = [];
  const ctx = {
    $request: { url, headers: {} }, $response: { body }, $done: (o) => { out = o; },
    console: { log: (...a) => logs.push(a.join(' ')) }, JSON, Object, Array, parseInt, String, Number, RegExp, Math, Date,
  };
  vm.runInNewContext(file, ctx, { timeout: 5000 });
  return { body: out && typeof out.body === 'string' ? out.body : body, logs };
}

// 每个脚本各选一个信息流接口：主脚本用推荐流，补充脚本用关注页
const TARGETS = [
  ['主脚本·推荐流', MAIN,  'https://api.zhihu.com/topstory/recommend?x=1'],
  ['补充脚本·关注页', EXTRA, 'https://api.zhihu.com/moments_v3?limit=10'],
];
const keep = { id: 1, type: 'feed', title: '正常内容' };
function survivors(file, url, item) {
  const r = run(file, url, J({ data: [keep, Object.assign({ id: 2 }, item)] }));
  return JSON.parse(r.body).data.length;
}

const HIT = [
  // 数字动态：整数 / 小数 / 万 / 千 / w / k / 千分位
  ['100+购买',          { tag: '100+购买' }],
  ['100+进店',          { tag: '100+进店' }],
  ['7进店',             { tag: '7进店' }],
  ['1.2万人购买',       { tag: '1.2万人购买' }],
  ['3w+人进店',         { tag: '3w+人进店' }],
  ['2k人已购买',        { tag: '2k人已购买' }],
  ['1,000+人购买',      { tag: '1,000+人购买' }],
  ['2.3万人已进店',     { tag: '2.3万人已进店' }],
  ['已有100人购买',     { tag: '已有100人购买' }],
  ['100人购买了',       { tag: '100人购买了' }],
  ['100+购买 ›',        { tag: '100+购买 ›' }],
  // 格式噪声
  ['空格 100 + 购买',   { tag: '100 + 购买' }],
  ['全角 １００＋购买', { tag: '１００＋购买' }],
  ['HTML <em>100+</em>购买', { tag: '<em>100+</em>购买' }],
  ['零宽字符',          { tag: '100+\u200b购买' }],
  // 销量 / 按钮
  ['已售 100+',         { tag: '已售 100+' }],
  ['已售1.2万',         { tag: '已售1.2万' }],
  ['月销 3000',         { tag: '月销 3000' }],
  ['立即购买',          { button: { text: '立即购买' } }],
  ['去进店',            { button: { text: '去进店' } }],
  ['进店逛逛',          { button: { text: '进店逛逛' } }],
  // 拆成多个字段
  ['拆分：数字+文案（对象）',      { tag: { count: '100+', text: '购买' } }],
  ['拆分：数字+文案（数字类型）',  { tag: { count: 100, suffix: '+进店' } }],
  ['拆分：footline 两个元素',      { common_card: { footline: { elements: [{ text: { panel_text: '100+' } }, { text: { panel_text: '进店' } }] } } }],
  // 嵌套 JSON 字符串（长串，直接按字符串长度会被跳过）
  ['嵌套 JSON 串',      { extra: J({ pad: 'x'.repeat(60), label: { text: '100+购买' } }) }],
  // 较深
  ['深层嵌套 14 层',    (() => { let o = { t: '100+进店' }; for (let i = 0; i < 14; i++) o = { n: o }; return o; })()],
];
for (const [tname, file, url] of TARGETS) {
  console.log(`\n[1] 命中：${tname}`);
  for (const [name, item] of HIT) {
    const n = survivors(file, url, item);
    check(`删除  ${name}`, n === 1, n === 1 ? '' : `仍有 ${n} 条`);
  }
}

const KEEP = [
  ['正文长文本含「100+购买」', { content: '这是一段很长的正常回答，聊聊大家 100+购买 之后的使用体验与售后问题' }],
  ['短标题「2024年购买指南」', { title: '2024年购买指南' }],
  ['短标题「618购买指南」',   { title: '618购买指南' }],
  ['短标题「100人购买后评价」', { title: '100人购买后真实评价' }],
  ['标题「别进店，先看看评价」', { title: '别进店，先看看评价' }],
  ['标题「进店前必看的避坑清单」', { title: '进店前必看的避坑清单' }],
  ['纯数字字段',             { voteup_count: 100, comment_count: 20 }],
  ['数字+无关短文本',        { count: 100, label: '购买须知' }],
  ['id + 类型',              { id: 123, type: 'answer' }],
  ['点赞 + 评论',            { a: '1.2万赞同', b: '300评论' }],
];
for (const [tname, file, url] of TARGETS) {
  console.log(`\n[2] 不误杀：${tname}`);
  for (const [name, item] of KEEP) {
    const n = survivors(file, url, item);
    check(`保留  ${name}`, n === 2, n === 2 ? '' : '被误删');
  }
}

// 3. 两份脚本匹配代码一致
console.log('\n[3] 两份脚本的匹配代码一致');
const BLOCK = /\/\/ 带货 \/ 商品卡识别[\s\S]*?function logSales\(\) \{[\s\S]*?\n\}\n/;
const a = MAIN.match(BLOCK), b = EXTRA.match(BLOCK);
check('两个脚本都含匹配代码块', !!a && !!b);
check('匹配代码块逐字一致', !!a && !!b && a[0] === b[0]);

// 4. 日志
console.log('\n[4] QX 日志（命中与疑似漏网）');
for (const [tname, file, url] of TARGETS) {
  const r = run(file, url, J({ data: [keep, { id: 2, tag: '100+购买' }, { id: 3, tag: '限时下单立减' }] }));
  const log = r.logs.join('\n');
  check(`${tname}：日志含命中角标`, /命中.*100\+购买/.test(log));
  check(`${tname}：日志含疑似漏网`, /疑似漏网.*限时下单立减/.test(log));
  const clean = run(file, url, J({ data: [keep] }));
  check(`${tname}：无相关字符串时不写日志`, clean.logs.length === 0);
}

console.log(`\n结果：${pass} 项通过，${fail} 项失败`);
process.exit(fail ? 1 : 0);
