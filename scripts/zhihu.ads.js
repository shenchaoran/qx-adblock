/*
 * 知乎去广告（可读版）
 *
 * 来源：从 ddgksf2013 的 zhihu.ads.js（V1.0.75，商业混淆器加密）解码后，
 * 只保留「去广告 / 去推广」分支，并改写为可读代码。
 *
 * 删掉的原版功能：伪装盐选会员（people/self、my_card、vip_tab）、伪造盐值分数、
 * 注入作者 Telegram 链接、按关键词过滤推荐内容、改写消息已读状态、视频 ID 修补。
 *
 * 只使用 $request.url、$response.body 和 $done：
 * 不读请求头，不读写持久化存储，不发起任何网络请求。
 * 解析失败时原样放行，不影响 App 正常使用。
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

function isAdItem(item) {
  if (!item || typeof item !== 'object') return false;
  return (
    Object.prototype.hasOwnProperty.call(item, 'ad') ||
    item.promotion_extra != null ||
    item.type === 'feed_advert' ||
    (item.extra && (item.extra.type === 'pin' || item.extra.type === 'Training')) ||
    hasSalesLabel(item, 0)
  );
}

function handle(body) {
  // 开屏广告：展示时长和等待超时都置 0。
  // 注意：替换结果里没有反斜杠，这与上游 zhihu.ads.js 和 zhihu_openads.js 的输出逐字节一致。
  // 响应里这两个字段位于嵌套的 JSON 字符串中（写作 \"key\":N），去掉反斜杠后外层 JSON 不再合法，
  // 客户端解析失败，就不会展示开屏广告。我没有真实响应可验证哪种写法更好，所以保持与上游一致。
  // 如果开屏广告又出现了，抓一份 launch_v2 的响应来调整这里。
  if (/commercial_api\/(.*launch_v2|real_time_launch)/.test(url)) {
    return body
      .replace(/img_play_duration\\":\d+/g, 'img_play_duration":0')
      .replace(/launch_timeout\\":\d+/g, 'launch_timeout":0');
  }

  // 问题回答列表：让客户端识别不到 ad_info 字段；若有 data 数组，顺手去掉带货卡
  if (/questions\/\d+\/feeds/.test(url)) {
    const cleaned = body.replace(/ad_info"/g, 'ad_info_removed"');
    try {
      const obj = JSON.parse(cleaned);
      if (Array.isArray(obj.data)) {
        obj.data = obj.data.filter((item) => !hasSalesLabel(item, 0));
        return JSON.stringify(obj);
      }
    } catch (e) { /* 结构变了就只保留原来的替换 */ }
    return cleaned;
  }

  const obj = JSON.parse(body);

  if (/topstory\/recommend/.test(url) && Array.isArray(obj.data)) {
    // 推荐信息流
    obj.data = obj.data.filter((item) => !isAdItem(item));
    obj.data.forEach((item, i) => { item.offset = i + 1; });
  } else if (/topstory\/hot-lists/.test(url) && obj.data && Array.isArray(obj.data.data)) {
    // 热榜：去掉带推广标记的条目，以及「大家都在看」里标「合作推广」的条目
    obj.data.data = obj.data.data.filter((item) => {
      if (isAdItem(item)) return false;
      const text = item && item.target && item.target.metrics_area && item.target.metrics_area.text;
      return !(typeof text === 'string' && text.includes('合作推广'));
    });
  } else if (/next-data/.test(url) && obj.data && Array.isArray(obj.data.data)) {
    // 回答页信息流：只保留普通内容，并清空内容里的商品卡片
    obj.data.data = obj.data.data.filter(
      (item) => item.resource_type === 'normal' && !hasSalesLabel(item, 0)
    );
    obj.data.data.forEach((item) => {
      if (item.data && item.data.link_cards) item.data.link_cards = [];
    });
  } else if (/next-render/.test(url) && Array.isArray(obj.data)) {
    // 回答页翻页：只保留回答，并去掉回答上挂的广告
    obj.data = obj.data.filter((item) => item.type === 'answer' && !hasSalesLabel(item, 0));
    obj.data.forEach((item) => {
      if (item.ad_info && item.ad_info.data) delete item.ad_info;
    });
  } else if (/search\/preset_words/.test(url) && obj.preset_words) {
    // 搜索框推广词：把展示时间改到很远的将来，使其不显示
    ['words', 'force_words'].forEach((key) => {
      (obj.preset_words[key] || []).forEach((w) => {
        w.begin_ts = 3000000000;
        w.end_ts = 3000003600;
      });
    });
  } else if (/notifications\/v3\//.test(url) && Array.isArray(obj.data)) {
    // 消息页：去掉「活动助手」推广消息
    obj.data = obj.data.filter((item) => item.detail_title !== '活动助手');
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
