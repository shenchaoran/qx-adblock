/*
 * 哔哩哔哩去广告（可读版）
 *
 * 来源：ddgksf2013 的 bilibili.ads.js（V2.0.124，压缩但未混淆）。
 * 原版有 15 个分支，本仓库的 rewrite/Bilibili.conf 只把下面 5 类请求交给脚本，
 * 这里只保留这 5 个分支，逐条改写为可读代码，行为与原版一致（tests/bilibili.test.js 逐项对比）。
 *
 * 删掉的原版分支（本仓库的规则不会调用它们）：
 *   伪装大会员（account/myinfo、account/mine）、青少年模式状态、直播间与直播推荐、
 *   番剧 / 影视页、相关推荐、皮肤、购物信息。
 *
 * 只使用 $request.url、$response.body 和 $done：
 * 不读请求头，不读写持久化存储，不发起任何网络请求。
 * 解析失败时原样放行，不影响 App 正常使用。
 */

const url = $request.url;
const raw = $response.body;

// 开屏广告：展示时长置 0，投放时间改到远期（2040-12-27），客户端就不会展示
const FAR_FUTURE = 2240150400;

// 推荐流只保留这三种普通视频卡片（与原版一致：其他类型的卡片也会被去掉，如直播卡、番剧卡、商业卡）
const FEED_CARD_TYPES = ['small_cover_v2', 'large_cover_v1', 'large_cover_single_v9'];

// 底栏只保留这些 id：首页、动态、我的等基础入口（不同版本 id 不同，所以列了多个）；会员购等入口被去掉
const BOTTOM_TAB_IDS = new Set([177, 178, 179, 181, 102, 104, 106, 486, 488, 489]);

function isAdCard(item) {
  return Object.prototype.hasOwnProperty.call(item, 'ad_info') ||
    (typeof item.card_goto === 'string' && item.card_goto.includes('ad'));
}

function handle(body) {
  const obj = JSON.parse(body);

  // 1. 开屏广告列表
  if (/^https:\/\/app\.bilibili\.com\/x\/v2\/splash\/list/.test(url)) {
    for (const item of (obj.data && obj.data.list) || []) {
      item.duration = 0;
      item.begin_time = FAR_FUTURE;
      item.end_time = FAR_FUTURE;
    }
    for (const item of (obj.data && obj.data.show) || []) {
      item.duration = 0;
      item.stime = FAR_FUTURE;
      item.etime = FAR_FUTURE;
    }
    return obj;
  }

  // 2. 首页推荐流：去掉顶部轮播（banner_item）、广告卡片，只保留普通视频卡片
  if (/^https:\/\/app\.bilibili\.com\/x\/v2\/feed\/index\?/.test(url)) {
    obj.data.items = obj.data.items.filter((item) =>
      !Object.prototype.hasOwnProperty.call(item, 'banner_item') &&
      typeof item.card_goto === 'string' && !isAdCard(item) &&
      FEED_CARD_TYPES.includes(item.card_type));
    return obj;
  }

  // 3. 竖屏视频流（story）：去掉广告卡片
  if (/^https?:\/\/app\.bilibili\.com\/x\/v2\/feed\/index\/story\?/.test(url)) {
    obj.data.items = obj.data.items.filter((item) => !isAdCard(item));
    return obj;
  }

  // 4. 顶部频道、右上角、底栏
  if (/^https?:\/\/app\.bilibili\.com\/x\/resource\/show\/tab/.test(url)) {
    const data = obj.data || {};
    if (data.tab) {
      // 顶部频道固定为：直播、推荐、番剧、热门、影视
      const hasPgcHome = JSON.stringify(data.tab).includes('pgc/home');
      data.tab = [
        { id: 39, name: '直播', uri: 'bilibili://live/home', tab_id: '直播tab', pos: 1 },
        { id: 40, name: '推荐', uri: 'bilibili://pegasus/promo', tab_id: '推荐tab', pos: 2, default_selected: 1 },
        hasPgcHome
          ? { id: 545, name: '番剧', uri: 'bilibili://pgc/home', tab_id: 'bangumi', pos: 3 }
          : { id: 774, name: '番剧', uri: 'bilibili://following/home_activity_tab/6544', tab_id: 'bangumi', pos: 3 },
        { id: 41, name: '热门', uri: 'bilibili://pegasus/hottopic', tab_id: 'hottopic', pos: 4 },
        { id: 151, name: '影视', uri: 'bilibili://pgc/cinema-tab', tab_id: 'film', pos: 5 },
      ];
    }
    if (data.top) {
      // 右上角只留「消息」（图标来自 B 站自己的图片 CDN）
      data.top = [{
        id: 481,
        icon: 'http://i0.hdslb.com/bfs/archive/d43047538e72c9ed8fd8e4e34415fbe3a4f632cb.png',
        name: '消息',
        uri: 'bilibili://link/im_home',
        tab_id: '消息Top',
        pos: 1,
      }];
    }
    if (data.bottom) {
      data.bottom = data.bottom.filter((t) => BOTTOM_TAB_IDS.has(t.id));
    }
    return obj;
  }

  // 5. 右上角运营活动图标：清空图标；hash 改为固定值，让客户端认为活动已变化（值本身无意义，沿用原版）
  if (/^https?:\/\/app\.bilibili\.com\/x\/resource\/top\/activity/.test(url)) {
    if (obj.data) {
      obj.data.hash = 'ddgksf2013';
      obj.data.online.icon = '';
    }
    return obj;
  }

  // 6. 搜索页：去掉热搜与推广，只显示搜索历史
  if (/^https?:\/\/app\.bilibili\.com\/x\/v2\/search\/square/.test(url)) {
    obj.data = { type: 'history', title: '搜索历史', search_hotword_revision: 2 };
    return obj;
  }

  return null;
}

try {
  const out = raw ? handle(raw) : null;
  $done(out == null ? {} : { body: JSON.stringify(out) });
} catch (e) {
  $done({});
}
