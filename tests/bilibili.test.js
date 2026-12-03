#!/usr/bin/env node
/*
 * 哔哩哔哩去广告离线测试（不需要手机）。
 *
 *   node tests/bilibili.test.js
 *
 *   1. 规则匹配：rewrite/Bilibili.conf 里哪些 URL 会交给脚本、哪些不会（会员伪装接口必须不碰）。
 *   2. 脚本行为：同一份构造数据分别喂给上游原版和自写可读版，输出必须一致。
 *   3. 容错：响应体异常时原样放行。
 *
 * 局限：数据按脚本读取的字段构造，不是 B 站真实响应。能证明与原版等价、逻辑正确，不能证明 B 站接口至今未变。
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};

// ---------------------------------------------------------------- 1. 规则匹配
const conf = read('rewrite/Bilibili.conf');
const hostnames = conf.match(/^hostname = (.*)$/m)[1].split(',').map((s) => s.trim());
const rules = conf.split('\n').filter((l) => l.includes(' url ') && !l.startsWith('#')).map((l) => {
  const i = l.indexOf(' url ');
  const rest = l.slice(i + 5).trim().split(/\s+/);
  return { re: new RegExp(l.slice(0, i).trim()), action: rest[0], script: (rest[1] || '').split('/').pop().split('?')[0] };
});
const firstHit = (u) => rules.find((r) => r.re.test(u));
const hostOk = (u) => hostnames.includes(new URL(u).hostname);

console.log(`\n[1] 规则匹配（${rules.length} 条规则，MitM 域名：${hostnames.join(', ')}）`);
for (const [name, u, act] of [
  ['开屏广告（拦截）',    'https://app.bilibili.com/x/v2/splash/show?x=1',           /^reject/],
  ['开屏广告列表',        'https://app.bilibili.com/x/v2/splash/list?x=1',           /^script/],
  ['首页推荐流',          'https://app.bilibili.com/x/v2/feed/index?idx=0',          /^script/],
  ['竖屏视频流 story',    'https://app.bilibili.com/x/v2/feed/index/story?aid=1',    /^script/],
  ['顶部频道 / 底栏',     'https://app.bilibili.com/x/resource/show/tab/v2?x=1',     /^script/],
  ['右上角活动',          'https://app.bilibili.com/x/resource/top/activity?x=1',    /^script/],
  ['搜索页热搜',          'https://app.bilibili.com/x/v2/search/square?x=1',         /^script/],
]) {
  const r = firstHit(u);
  check(`处理  ${name}`, !!r && act.test(r.action) && (!r.script || r.script === 'bilibili.ads.js') && hostOk(u),
        r ? `-> ${r.action}${r.script ? ' ' + r.script : ''}` : '-> 未命中');
}
for (const [name, u] of [
  ['个人信息（原版会伪装大会员）', 'https://app.bilibili.com/x/v2/account/myinfo?x=1'],
  ['我的页面（原版会伪装大会员）', 'https://app.bilibili.com/x/v2/account/mine?x=1'],
  ['登录',                         'https://passport.bilibili.com/x/passport-login/oauth2/login'],
  ['视频播放地址',                 'https://app.bilibili.com/x/v2/view?aid=1'],
  ['播放流',                       'https://api.bilibili.com/x/player/playurl?cid=1'],
  ['评论',                         'https://api.bilibili.com/x/v2/reply/main?oid=1'],
  ['私信',                         'https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions'],
]) {
  const r = firstHit(u);
  check(`不碰  ${name}`, !r, r ? `-> 被 ${r.action} 命中` : '');
}

// ---------------------------------------------------------------- 2. 与原版对比
function run(src, u, body) {
  let out;
  const ctx = { $request: { url: u, headers: {} }, $response: { body }, $done: (o) => { if (out === undefined) out = o; },
                console: { log() {} }, JSON, Object, Array, Set, String, Number, RegExp, Math };
  vm.runInNewContext(src, ctx, { timeout: 5000 });
  return out && typeof out.body === 'string' ? out.body : body;   // $done({}) = 不修改
}
const original = read('upstream/site/scripts/bilibili.ads.js');
const mine = read('custom/bilibili.ads.js');
const norm = (s) => { try { return JSON.stringify(JSON.parse(s)); } catch { return s; } };
const J = JSON.stringify;

console.log('\n[2] 脚本行为：自写版 vs 上游原版（相同输入，比较输出）');
const CASES = [
  ['开屏列表：时长归零、投放时间改到远期', 'https://app.bilibili.com/x/v2/splash/list?x=1',
   J({ code: 0, data: { list: [{ id: 1, duration: 3, begin_time: 1, end_time: 2 }], show: [{ id: 1, duration: 3, stime: 1, etime: 2 }], keep: 1 } })],
  ['开屏列表：没有 show 字段', 'https://app.bilibili.com/x/v2/splash/list?x=1',
   J({ data: { list: [{ id: 2, duration: 5 }] } })],
  ['推荐流：去轮播、去广告、只留普通视频卡', 'https://app.bilibili.com/x/v2/feed/index?idx=0', J({ data: { items: [
     { banner_item: [1], card_type: 'banner_v8', card_goto: 'banner' },
     { card_type: 'small_cover_v2', card_goto: 'av', id: 1 },
     { card_type: 'small_cover_v2', card_goto: 'ad_web_s', id: 2 },
     { card_type: 'cm_v2', card_goto: 'ad_av', ad_info: { x: 1 }, id: 3 },
     { card_type: 'large_cover_v1', card_goto: 'av', id: 4 },
     { card_type: 'large_cover_single_v9', card_goto: 'av', id: 5 },
     { card_type: 'small_cover_v9', card_goto: 'live', id: 6 },
     { card_type: 'small_cover_v2', id: 7 },
     { card_type: 'small_cover_v2', card_goto: 'av', ad_info: {}, id: 8 }] } })],
  ['竖屏视频流：去广告', 'https://app.bilibili.com/x/v2/feed/index/story?aid=1', J({ data: { items: [
     { card_goto: 'vertical_av', id: 1 }, { card_goto: 'vertical_ad_av', id: 2 }, { card_goto: 'vertical_av', ad_info: {}, id: 3 }] } })],
  ['顶底栏：未开番剧主页', 'https://app.bilibili.com/x/resource/show/tab/v2?x=1', J({ data: {
     tab: [{ id: 1, uri: 'bilibili://x' }], top: [{ id: 9 }, { id: 10 }],
     bottom: [{ id: 177 }, { id: 178 }, { id: 999, name: '会员购' }, { id: 181 }] } })],
  ['顶底栏：已有番剧主页 pgc/home', 'https://app.bilibili.com/x/resource/show/tab/v2?x=1', J({ data: {
     tab: [{ id: 1, uri: 'bilibili://pgc/home' }], bottom: [{ id: 486 }, { id: 5 }] } })],
  ['顶底栏：没有 tab / top', 'https://app.bilibili.com/x/resource/show/tab/v2?x=1', J({ data: { bottom: [{ id: 102 }, { id: 3 }] } })],
  ['右上角活动', 'https://app.bilibili.com/x/resource/top/activity?x=1', J({ data: { hash: 'abc', online: { icon: 'https://x/y.png', name: 'n' } } })],
  ['搜索页', 'https://app.bilibili.com/x/v2/search/square?x=1', J({ data: { trending: { list: [1, 2] }, history: [] } })],
  ['未知接口：不修改', 'https://app.bilibili.com/x/v2/other', J({ a: 1 })],
];
for (const [name, u, body] of CASES) {
  const a = norm(run(original, u, body)), b = norm(run(mine, u, body));
  check(`一致  ${name}`, a === b, a === b ? '' : `\n        原版: ${a}\n        自写: ${b}`);
}

console.log('\n    已知且有意的差异（这些接口本仓库的规则不会交给脚本，自写版直接不处理）：');
for (const [name, u, body] of [
  ['伪装大会员（myinfo）', 'https://app.bilibili.com/x/v2/account/myinfo?x=1', J({ data: { vip: { status: 0 } } })],
  ['伪装大会员（我的页面）', 'https://app.bilibili.com/x/v2/account/mine?x=1', J({ data: { sections_v2: [], vip: { status: 0 } } })],
  ['青少年模式状态', 'https://app.bilibili.com/x/v1/account/teenagers/status?x=1', J({ data: { teenagers_status: 1 } })],
]) {
  const a = norm(run(original, u, body)), b = norm(run(mine, u, body));
  const ok = a !== b && b === norm(body);
  check(`差异  ${name}：原版会改，自写版原样放行`, ok);
}

// ---------------------------------------------------------------- 3. 容错
console.log('\n[3] 容错');
for (const [name, u, body] of [
  ['响应体不是 JSON',   'https://app.bilibili.com/x/v2/feed/index?idx=0', '<html>502</html>'],
  ['响应体为空',        'https://app.bilibili.com/x/v2/feed/index?idx=0', ''],
  ['缺少 data',         'https://app.bilibili.com/x/v2/feed/index?idx=0', '{"code":0}'],
  ['活动缺少 online',   'https://app.bilibili.com/x/resource/top/activity?x=1', '{"data":{"hash":"a"}}'],
]) {
  let out, err = null;
  try { out = run(mine, u, body); } catch (e) { err = e; }
  check(`放行  ${name}`, !err && out === body, err ? String(err) : '');
}

console.log(`\n结果：${pass} 项通过，${fail} 项失败`);
process.exit(fail ? 1 : 0);
