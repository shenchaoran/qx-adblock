/*
 * 知乎去广告·补充（可读版）
 *
 * 来源：fmz200/wool_scripts 的 Scripts/zhihu/zhihu.js（可读未混淆），
 * 只保留「知乎补充」规则集路由到这里的分支。主脚本 zhihu.ads.js 负责开屏、
 * 推荐流、热榜、搜索、消息页等；这里只补主规则没有的广告位。
 *
 * 与原版的差异：
 *   1. 带异常保护：解析失败或字段缺失时原样放行，不影响 App 正常使用
 *      （原版引用未定义变量会抛异常、请求挂起）。
 *   2. 不做付费内容过滤：原版会把列表里的付费回答（盐选）也删掉，
 *      这里只删广告字段。想连付费内容一起过滤的话自己加回来。
 *
 * 只使用 $request.url、$response.body 和 $done：
 * 不读请求头，不读写持久化存储，不发起任何网络请求。
 */

const url = $request.url;
const raw = $response.body;

// 带货 / 商品卡识别（两个知乎脚本共用同一份逻辑，改动时请同步 custom/zhihu.ads.js 与 custom/zhihu.fmz.js）。
// 目标是 feeds 卡片上的销量、进店、下单角标：「100+购买」「1.2万人进店」「已售 100+」「立即购买」等，
// 前面的数字是动态的。识别方式：
//   1. 只检查短字符串（≤24 字：角标、脚注、按钮），不碰正文长文本；
//   2. 先去掉 HTML 标签、零宽字符、空白，并把全角数字和「＋」转成半角；
//   3. 整串必须「像一个角标」：数字紧接动词，前后只允许很短的修饰，避免误删标题；
//   4. 角标被拆成「数字」「文案」多个字段时，把同一容器里的几个短字段拼起来再判断；
//   5. 字符串里嵌套的 JSON（长串、以 { 或 [ 开头）会解析后继续检查。
const SALES_NUM = '\\d[\\d,.]*\\+?[万千亿wWkK]?\\+?';
const SALES_VERB = '(?:购买|已购|购|下单|付款|抢购|加购|进店|入店|逛店)';
const SALES_TAIL = '(?:了|过)?[>›»→]?';
const SALES_LABEL = new RegExp(
  '^[^。！？]{0,6}?' + SALES_NUM + '(?:人|位|次|个)?(?:已|正在|都在)?' + SALES_VERB + SALES_TAIL + '$' +
  '|^[^。！？]{0,4}(?:已售|销量|月销|售出|已拍|已抢)[:：]?\\d[\\d,.]*[+万千亿wWkK]*(?:件|单|份|个)?$' +
  '|^(?:立即|马上|去|点击|前往)(?:购买|抢购|下单|进店)[>›»→]?$' +
  '|^(?:进店|入店).{0,4}$'
);
// 没匹配上、但看起来像销量角标的短串，只写进 QX 日志，方便排查漏网的写法
const SALES_NEAR = /购买|已购|下单|进店|入店|已售|销量|月销/;
const SALES_HITS = [];
const SALES_MISS = [];

function normLabel(s) {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/＋/g, '+')
    .replace(/\s+/g, '');
}

function isSalesText(s) {
  const t = normLabel(s);
  if (SALES_LABEL.test(t)) {
    if (SALES_HITS.length < 8 && SALES_HITS.indexOf(t) < 0) SALES_HITS.push(t);
    return true;
  }
  if (SALES_NEAR.test(t) && SALES_MISS.length < 8 && SALES_MISS.indexOf(t) < 0) SALES_MISS.push(t);
  return false;
}

// 收集容器里的叶子短字段（字符串和数字），超过 4 个、任何一个超过 12 字、嵌套过深都放弃
function collectLeaves(v, depth, out) {
  if (typeof v === 'string') {
    if (v.length > 12) return false;
    out.push(v);
    return out.length <= 4;
  }
  if (typeof v === 'number') {
    out.push(String(v));
    return out.length <= 4;
  }
  if (!v || typeof v !== 'object' || depth > 4) return v == null || typeof v === 'boolean';
  for (const k in v) {
    if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
    if (!collectLeaves(v[k], depth + 1, out)) return false;
  }
  return true;
}

function hasSalesLabel(value, depth) {
  if (typeof value === 'string') {
    if (value.length <= 24) return isSalesText(value);
    if (value.length <= 50000 && depth <= 24 && /^\s*[\[{]/.test(value)) {
      try { return hasSalesLabel(JSON.parse(value), depth + 1); } catch (e) { return false; }
    }
    return false;
  }
  if (!value || typeof value !== 'object' || depth > 24) return false;
  const leaves = [];
  if (depth > 0 && collectLeaves(value, 0, leaves) && leaves.length >= 2 && isSalesText(leaves.join(''))) return true;
  for (const k in value) {
    if (!Object.prototype.hasOwnProperty.call(value, k)) continue;
    if (hasSalesLabel(value[k], depth + 1)) return true;
  }
  return false;
}

function logSales() {
  if (SALES_HITS.length || SALES_MISS.length) {
    console.log('[知乎带货卡] 命中: ' + JSON.stringify(SALES_HITS) + ' 疑似漏网: ' + JSON.stringify(SALES_MISS) + ' url=' + url);
  }
}

function handle(body) {
  const obj = JSON.parse(body);

  if (url.includes('/moments_v3')) {
    // 关注页：去掉标题带「为您推荐」的推广卡片
    if (Array.isArray(obj.data)) {
      obj.data = obj.data.filter(
        (i) => !(i && i.title && i.title.includes('为您推荐')) && !hasSalesLabel(i, 0)
      );
    }
  } else if (url.includes('/next-bff')) {
    // 回答页信息流（BFF 接口）：去掉广告卡片和推荐引导
    if (Array.isArray(obj.data)) {
      obj.data = obj.data.filter((i) => {
        const o = (i && i.origin_data) || {};
        return !(
          (o.type && o.type.includes('ad')) ||
          (o.resource_type && o.resource_type.includes('ad')) ||
          (o.next_guide && o.next_guide.title && o.next_guide.title.includes('推荐'))
        ) && !hasSalesLabel(i, 0);
      });
    }
  } else if (url.includes('/questions/')) {
    // 问题页（answers / ?include= 变体）：让客户端识别不到 ad_info / query_info
    // 原版还会过滤付费回答，这里保留付费内容，只去广告。
    delete obj.ad_info;
    delete obj.query_info;
    if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) delete obj.data.ad_info;
    if (Array.isArray(obj.data)) obj.data = obj.data.filter((i) => !hasSalesLabel(i, 0));
  } else if (url.includes('/topstory/hot-lists/total')) {
    // 热榜排行榜：去掉「品牌甄选」（带 ad 字段的条目）
    if (Array.isArray(obj.data)) {
      obj.data = obj.data.filter(
        (i) => !Object.prototype.hasOwnProperty.call(i || {}, 'ad') && !hasSalesLabel(i, 0)
      );
    }
  } else if (url.includes('/feed/render/tab/config')) {
    // 首页二级标签：只留推荐类标签（去掉直播等运营标签）
    if (Array.isArray(obj.selected_sections)) {
      obj.selected_sections = obj.selected_sections.filter(
        (i) => i && ['recommend', 'section'].includes(i.tab_type)
      );
    }
  } else {
    return null;
  }
  return JSON.stringify(obj);
}

try {
  const out = raw ? handle(raw) : null;
  logSales();
  $done(out == null ? {} : { body: out });
} catch (e) {
  $done({});
}
