#!/usr/bin/env node
/*
 * 脉脉去广告离线测试（不需要手机）。
 *
 *   node tests/maimai.test.js
 *
 *   1. 规则匹配：rewrite/Maimai.conf 里广告接口会被拦截或交给脚本；登录、消息、个人资料等接口不会被碰。
 *   2. 脚本行为：同一份构造数据分别喂给上游原版和自写可读版，输出必须一致。
 *   3. 容错：响应体异常时可读版原样放行（原版会抛异常、不调用 $done）。
 *
 * 局限：数据按脚本读取的字段构造，不是脉脉真实响应。能证明与原版等价、逻辑正确，不能证明脉脉接口至今未变。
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
const conf = read('rewrite/Maimai.conf');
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
  ['开屏 / 职位页横幅',      'https://open.taou.com/maimai/adshow?a=1',                                   /^reject/],
  ['开屏（HTTP3 域名）',      'https://h3.open.taou.com/maimai/adshow?a=1',                                /^reject/],
  ['赠送礼物横幅',            'https://open.taou.com/maimai/pay/v5/check_gift?a=1',                        /^reject/],
  ['帖子文末推广卡片',        'https://open.taou.com/maimai/go_gossip_darwin/external/v2/query_flow_cards?a=1', /^reject/],
  ['看过此贴的用户也在看',    'https://open.taou.com/maimai/feed/v6/detail_recommend_feeds?a=1',           /^script/],
  ['关注信息流',              'https://open.taou.com/maimai/feed/v5/focus_feed?a=1',                       /^script/],
  ['职言评论区',              'https://open.taou.com/maimai/gossip/v3/gossip_detail_comment?a=1',          /^script/],
  ['动态评论区',              'https://open.taou.com/maimai/feed/v6/feed_detail_comment?a=1',              /^script/],
]) {
  const r = firstHit(u);
  check(`处理  ${name}`, !!r && act.test(r.action) && (!r.script || r.script === 'maimai.ads.js') && hostOk(u),
        r ? `-> ${r.action}${r.script ? ' ' + r.script : ''}` : '-> 未命中');
}
for (const [name, u] of [
  ['登录',         'https://open.taou.com/maimai/user/v3/login?a=1'],
  ['个人资料',     'https://open.taou.com/maimai/user/v3/profile?u=1'],
  ['私信列表',     'https://open.taou.com/maimai/msg/v5/dialogs?a=1'],
  ['职言帖子正文', 'https://open.taou.com/maimai/gossip/v3/gossip_detail?gid=1'],
  ['动态正文',     'https://open.taou.com/maimai/feed/v6/feed_detail?fid=1'],
  ['职位详情',     'https://open.taou.com/maimai/job/v3/detail?jid=1'],
]) {
  const r = firstHit(u);
  check(`不碰  ${name}`, !r, r ? `-> 被 ${r.action} 命中` : '');
}

// ---------------------------------------------------------------- 2. 与原版对比
const orig = read('upstream/gh/fmz200/wool_scripts/Scripts/maimai/maimai_ads.js');
const mine = read('custom/maimai.ads.js');
function run(src, url, body) {
  let out = null;
  const ctx = { $request: { url }, $response: { body }, $done: (o) => { out = o; }, JSON, Array, Object };
  try { vm.runInNewContext(src, ctx, { timeout: 2000 }); } catch (e) { return { threw: e.message }; }
  return out;
}
const J = JSON.stringify;
const ad = { id: 'ad', newAdStyle: { x: 1 } };
console.log('\n[2] 与上游原版对比（构造数据）');
for (const [name, u, body] of [
  ['关注信息流',       'https://open.taou.com/maimai/feed/v5/focus_feed?a=1',              J({ feeds: [{ id: 1 }, ad, { id: 2, newAdStyle: null }], more: 1 })],
  ['关注信息流无字段', 'https://open.taou.com/maimai/feed/v5/focus_feed?a=1',              J({ other: 1 })],
  ['职言评论区',       'https://open.taou.com/maimai/gossip/v3/gossip_detail_comment?a=1', J({ comments: { lst: [ad, { id: 3 }], total: 2 } })],
  ['动态评论区',       'https://open.taou.com/maimai/feed/v6/feed_detail_comment?a=1',     J({ lst: [{ id: 4 }, ad, ad] })],
  ['也在看',           'https://open.taou.com/maimai/feed/v6/detail_recommend_feeds?a=1',  J({ feeds: [{ id: 5 }], title: 'x' })],
  ['其他接口原样',     'https://open.taou.com/maimai/feed/v6/other?a=1',                   J({ feeds: [ad] })],
]) {
  const a = run(orig, u, body), b = run(mine, u, body);
  const same = a && b && !a.threw && JSON.stringify(JSON.parse(a.body)) === JSON.stringify(JSON.parse(b.body));
  check(name, same, same ? '' : `原版=${J(a)} 可读版=${J(b)}`);
}

console.log('\n[3] 有意的差异与容错');
{
  // 接口版本升级：原版只认 v5，可读版版本无关
  const u = 'https://open.taou.com/maimai/feed/v7/focus_feed?a=1';
  const b = run(mine, u, J({ feeds: [ad, { id: 1 }] }));
  check('版本升级（v7）仍去广告', b && J(JSON.parse(b.body).feeds) === J([{ id: 1 }]));
}
for (const [name, body] of [['非 JSON', '<html>502</html>'], ['空响应', ''], ['null', 'null']]) {
  const u = 'https://open.taou.com/maimai/feed/v5/focus_feed?a=1';
  const b = run(mine, u, body);
  check(`容错  ${name}：原样放行`, b && !b.threw && b.body === body);
}
{
  const a = run(orig, 'https://open.taou.com/maimai/feed/v5/focus_feed?a=1', '<html>');
  check('对照：原版遇到非 JSON 会抛异常（不调用 $done）', a && a.threw !== undefined, a && a.threw ? `(${a.threw.slice(0, 40)})` : '');
}
{
  const apis = [...new Set(mine.match(/\$[a-zA-Z]+(?:\.[a-zA-Z]+)?/g))].sort();
  check('可读版只用 $request.url / $response.body / $done', J(apis) === J(['$done', '$request.url', '$response.body']), J(apis));
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
