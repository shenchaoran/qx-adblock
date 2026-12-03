#!/usr/bin/env node
/*
 * 知乎去广告·补充（fmz200 脚本可读版）离线测试。
 *
 *   node tests/zhihu-fmz.test.js
 *
 *   1. 规则匹配：rewrite/ZhihuExtra.conf 里的规则与主源（rewrite/Zhihu.conf）不重叠，
 *      只补主源没有的广告位；登录、私信、会员等接口不受影响。
 *   2. 脚本行为：同一份构造数据分别喂给上游原版和自写可读版，输出必须一致
 *      （questions 分支有意保留付费内容，单独验证差异）。
 *   3. 容错：响应体异常时自写可读版原样放行（原版会抛异常、不调用 $done，请求挂起）。
 *
 * 局限：数据按脚本读取的字段构造，不是知乎真实响应。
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
const conf = read('rewrite/ZhihuExtra.conf');
const main = read('rewrite/Zhihu.conf');
const hostnames = conf.match(/^hostname = (.*)$/m)[1].split(',').map((s) => s.trim());
const toRules = (text) => text.split('\n')
  .filter((l) => l.includes(' url ') && !l.startsWith('#'))
  .map((l) => {
    const i = l.indexOf(' url ');
    const rest = l.slice(i + 5).trim().split(/\s+/);
    return { re: new RegExp(l.slice(0, i).trim()), action: rest[0], script: (rest[1] || '').split('/').pop().split('?')[0] };
  });
const rules = toRules(conf);
const mainRules = toRules(main);
const firstHit = (rs, u) => rs.find((r) => r.re.test(u));
const hostOk = (u) => hostnames.includes(new URL(u).hostname);

console.log(`\n[1] 规则匹配（共 ${rules.length} 条规则，MitM 域名：${hostnames.join(', ')}）`);
for (const [name, u, act, script] of [
  ['关注页为您推荐',     'https://api.zhihu.com/moments_v3?limit=10',                    /^script/, 'zhihu.fmz.js'],
  ['回答页信息流 BFF',   'https://api.zhihu.com/next-bff?offset=5',                      /^script/, 'zhihu.fmz.js'],
  ['热榜排行榜（无 v2）','https://api.zhihu.com/topstory/hot-lists/total',                /^script/, 'zhihu.fmz.js'],
  ['首页二级标签',       'https://api.zhihu.com/feed/render/tab/config?x=1',              /^script/, 'zhihu.fmz.js'],
  ['问题页 include',     'https://api.zhihu.com/questions/123456?include=answers',        /^script/, 'zhihu.fmz.js'],
  ['问题页回答列表',     'https://api.zhihu.com/questions/123456/answers?limit=5',        /^script/, 'zhihu.fmz.js'],
  ['评论区顶部广告',     'https://api.zhihu.com/comment_v5/answers/123/list-headers',     /^reject-dict$/],
  ['相关推荐（回答页）', 'https://api.zhihu.com/prague/related_suggestion_native/feed?x=1', /^reject-dict$/],
  ['会员页弹窗',         'https://api.zhihu.com/bazaar/float_window',                     /^reject-dict$/],
  ['会员页运营弹窗',     'https://api.zhihu.com/market/popovers_v2',                      /^reject-dict$/],
  ['搜索页相关搜索',     'https://www.zhihu.com/api/v4/search/related_queries/article/123', /^reject-dict$/],
  ['网页推荐位广告',     'https://api.zhihu.com/distribute/rhea/qa_ad_card/h5/recommendation?x=1', /^reject-dict$/],
  ['网页热门推荐',       'https://www.zhihu.com/api/v4/hot_recommendation',               /^reject$/],
  ['网页 MCN 链接卡',    'https://www.zhihu.com/api/v4/mcn/v2/linkcards?x=1',             /^reject$/],
  ['网页相关阅读',       'https://www.zhihu.com/api/v4/questions/123/related-readings',   /^reject$/],
  ['专栏底部推荐',       'https://zhuanlan.zhihu.com/api/articles/123/recommendation',    /^reject$/],
]) {
  const r = firstHit(rules, u);
  check(`拦截  ${name}`, !!r && act.test(r.action) && (!script || r.script === script) && hostOk(u),
        r ? `-> ${r.action}${r.script ? ' ' + r.script : ''}` : '-> 未命中');
}

// 与主源不重叠：主源规则先生效的 URL，本文件不应抢
for (const [name, u, mainAct] of [
  ['推荐信息流（主源脚本）',   'https://api.zhihu.com/topstory/recommend?x=1',  'zhihu.ads.js'],
  ['热榜 v2（主源脚本）',      'https://api.zhihu.com/v2/topstory/hot-lists/total', 'zhihu.ads.js'],
  ['问题回答列表（主源脚本）', 'https://api.zhihu.com/questions/123456/feeds',   'zhihu.ads.js'],
  ['回答页信息流（主源脚本）', 'https://api.zhihu.com/next-data?id=1',           'zhihu.ads.js'],
  ['搜索框推广词（主源脚本）', 'https://api.zhihu.com/search/preset_words?x=1',  'zhihu.ads.js'],
]) {
  const m = firstHit(mainRules, u);
  const e = firstHit(rules, u);
  check(`主源优先  ${name}`, !!m && m.script === mainAct,
        `主源 -> ${m ? m.script : '未命中'}；补充 -> ${e ? (e.script || e.action) : '未命中'}`);
}

// 不该被碰的接口
for (const [name, u] of [
  ['登录',           'https://api.zhihu.com/sign_in'],
  ['个人信息',       'https://api.zhihu.com/people/self'],
  ['私信',           'https://api.zhihu.com/im/conversations'],
  ['发表评论',       'https://api.zhihu.com/comment_v5/answers/123/root_comment'],
  ['盐选会员页',     'https://api.zhihu.com/bazaar/vip_tab/modules'],
  ['我的页会员卡片', 'https://api.zhihu.com/unlimited/go/my_card'],
  ['猜你想搜',       'https://api.zhihu.com/search/recommend_query/v2'],
  ['ab 实验配置',    'https://api.zhihu.com/ab/api/v1/products/zhihu/platforms/ios/config'],
  ['图片',           'https://pic1.zhimg.com/v2-abc_r.jpg'],
]) {
  const r = firstHit(rules, u);
  check(`不碰  ${name}`, !r, r ? `-> 被 ${r.action} 命中: ${r.re}` : '');
}

// ---------------------------------------------------------------- 2. 脚本行为对比
function run(file, url, body) {
  let out;
  const ctx = {
    $request: { url, headers: {} }, $response: { body }, $done: (o) => { out = o; },
    console: { log() {} }, JSON, Object, Array, parseInt, String, Number, RegExp, Math, Date,
  };
  vm.runInNewContext(file, ctx, { timeout: 5000 });
  return out && typeof out.body === 'string' ? out.body : body;
}
const original = read('upstream/gh/fmz200/wool_scripts/Scripts/zhihu/zhihu.js');
const mine     = read('custom/zhihu.fmz.js');
const norm = (s) => { try { return JSON.stringify(JSON.parse(s)); } catch { return s; } };
const J = JSON.stringify;

console.log('\n[2] 脚本行为：自写版 vs 上游原版（相同输入，比较输出）');
for (const [name, url, body] of [
  ['关注页：去掉为您推荐', 'https://api.zhihu.com/moments_v3?limit=10', J({ data: [
    { id: 1, title: '正常动态' }, { id: 2, title: '为您推荐' }, { id: 3, title: '为您推荐好物' }] })],
  ['回答页 BFF：去掉广告卡片', 'https://api.zhihu.com/next-bff?offset=5', J({ data: [
    { origin_data: { type: 'answer', id: 1 } },
    { origin_data: { type: 'ad', id: 2 } },
    { origin_data: { resource_type: 'adx_ad', id: 3 } },
    { origin_data: { type: 'answer', next_guide: { title: '精选推荐' } } },
    { origin_data: null, id: 5 }] })],
  ['热榜排行榜：去掉品牌甄选', 'https://api.zhihu.com/topstory/hot-lists/total', J({ data: [
    { id: 1 }, { id: 2, ad: { x: 1 } }, { ad: null, id: 3 }] })],
  ['首页二级标签：只留推荐类', 'https://api.zhihu.com/feed/render/tab/config?x=1', J({
    selected_sections: [
      { tab_type: 'recommend' }, { tab_type: 'live' }, { tab_type: 'section' }, { tab_type: 'edu' }, null] })],
  ['问题页：删广告字段', 'https://api.zhihu.com/questions/123456?include=answers', J({
    ad_info: { x: 1 }, query_info: { y: 1 }, data: { ad_info: { z: 1 }, answers: [1, 2] } })],
]) {
  const a = norm(run(original, url, body)), b = norm(run(mine, url, body));
  check(`一致  ${name}`, a === b, a === b ? '' : `\n        原版: ${a}\n        自写: ${b}`);
}

// 有意差异：付费内容（盐选回答）不过滤，只去广告字段
{
  const url = 'https://api.zhihu.com/questions/123456/answers?limit=5';
  const body = J({ data: [{ id: 1, target: { answer_type: 'paid' } }, { id: 2, target: { answer_type: 'general' } }] });
  const a = norm(run(original, url, body)), b = norm(run(mine, url, body));
  check('差异  付费回答保留（原版会删除）', a !== b && JSON.parse(b).data.length === 2 && JSON.parse(a).data.length === 1,
        `原版剩 ${JSON.parse(a).data.length} 条，自写剩 ${JSON.parse(b).data.length} 条`);
}

// ---------------------------------------------------------------- 2b. 带货 / 商品卡
// 与主脚本同一套销量短标签识别：见 custom/zhihu.fmz.js 的 hasSalesLabel。
console.log('\n[2b] 带货卡：短标签命中即整条删除（原版会保留）');
for (const [name, u, body, key] of [
  ['关注页',       'https://api.zhihu.com/moments_v3?limit=10',
   J({ data: [{ id: 1, title: '正常动态' }, { id: 2, tag: '100+购买' }] }), (o) => o.data.length],
  ['回答页 BFF',   'https://api.zhihu.com/next-bff?offset=5',
   J({ data: [{ origin_data: { type: 'answer' } }, { origin_data: { type: 'answer' }, tag: '100+人已购买' }] }), (o) => o.data.length],
  ['热榜排行榜',   'https://api.zhihu.com/topstory/hot-lists/total',
   J({ data: [{ id: 1 }, { id: 2, common_card: { footline: { elements: [{ text: { panel_text: '100+购买' } }] } } }] }), (o) => o.data.length],
  ['问题页回答列表', 'https://api.zhihu.com/questions/123456/answers?limit=5',
   J({ data: [{ id: 1 }, { id: 2, sold: '已售 100+' }] }), (o) => o.data.length],
  ['关注页 100+进店', 'https://api.zhihu.com/moments_v3?limit=10',
   J({ data: [{ id: 1 }, { id: 2, tag: '100+进店' }] }), (o) => o.data.length],
  ['BFF 1万人进店',  'https://api.zhihu.com/next-bff?offset=5',
   J({ data: [{ origin_data: { type: 'answer' } }, { origin_data: { type: 'answer' }, tag: '1万人进店' }] }), (o) => o.data.length],
  ['热榜 立即进店',  'https://api.zhihu.com/topstory/hot-lists/total',
   J({ data: [{ id: 1 }, { id: 2, button: { text: '立即进店' } }] }), (o) => o.data.length],
  ['问题页 1000+人已进店', 'https://api.zhihu.com/questions/123456/answers?limit=5',
   J({ data: [{ id: 1 }, { id: 2, tag: '1000+人已进店' }] }), (o) => o.data.length],
  ['问题页 进店逛逛', 'https://api.zhihu.com/questions/123456/answers?limit=5',
   J({ data: [{ id: 1 }, { id: 2, tag: '进店逛逛' }] }), (o) => o.data.length],
]) {
  const a = norm(run(original, u, body)), b = norm(run(mine, u, body));
  check(`删除  ${name}`, key(JSON.parse(a)) === 2 && key(JSON.parse(b)) === 1,
        `原版 ${key(JSON.parse(a))} 条 -> 自写 ${key(JSON.parse(b))} 条`);
}
{
  const u = 'https://api.zhihu.com/moments_v3?limit=10';
  const body = J({ data: [{ id: 1, content: '这是一段很长的正常动态，聊聊大家 100+购买 之后的真实使用体验与售后问题' }] });
  check('保留  长文本里提到「100+购买」', JSON.parse(norm(run(mine, u, body))).data.length === 1);
  const body2 = J({ data: [{ id: 1, content: '这是一段很长的正常动态，聊聊大家 100+进店 之后的真实体验与售后问题' }] });
  check('保留  长文本里提到「100+进店」', JSON.parse(norm(run(mine, u, body2))).data.length === 1);
  const body3 = J({ data: [{ id: 1, title: '别进店，先看看评价' }] });
  check('保留  短文本「别进店」', JSON.parse(norm(run(mine, u, body3))).data.length === 1);
}

// ---------------------------------------------------------------- 3. 容错（原版挂起、自写版放行）
console.log('\n[3] 容错');
for (const [name, url, body] of [
  ['响应体不是 JSON', 'https://api.zhihu.com/moments_v3?x=1', '<html>502</html>'],
  ['BFF data 不是数组', 'https://api.zhihu.com/next-bff?x=1', '{"data":null}'],
  ['未知接口', 'https://api.zhihu.com/whatever', '{"a":1}'],
  ['响应体为空', 'https://api.zhihu.com/moments_v3', ''],
]) {
  let out, err = null;
  try { out = run(mine, url, body); } catch (e) { err = e; }
  check(`放行  ${name}`, !err && out === body, err ? String(err) : '');
}
// 缺 data 字段：自写版不崩，广告字段照删；原版会抛异常（不调用 $done，请求挂起）
{
  let out, err = null;
  try { out = run(mine, 'https://api.zhihu.com/questions/1?include=answers', '{"ad_info":{}}'); } catch (e) { err = e; }
  check('不崩  问题页缺 data 字段（广告字段照删）', !err && out === '{}', err ? String(err) : `-> ${out}`);
  try { run(original, 'https://api.zhihu.com/questions/1?include=answers', '{"ad_info":{}}'); err = null; } catch (e) { err = e; }
  check('原版  问题页缺 data 时抛异常（这正是要替换它的原因）', !!err, err ? '' : '（原版未抛异常，逻辑可能已更新，请复查）');
}

console.log(`\n结果：${pass} 项通过，${fail} 项失败`);
process.exit(fail ? 1 : 0);
