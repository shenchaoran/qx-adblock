/**
 * 脉脉去广告（本仓库可读版）
 *
 * 来源：fmz200/wool_scripts 的 Scripts/maimai/maimai_ads.js（@009b501a，原版可读、未混淆）
 * 与原版的差异：
 *   1. 加了异常保护：响应不是 JSON、字段缺失时原样放行。原版直接 JSON.parse，
 *      解析失败会抛异常、不调用 $done，请求一直挂到超时。
 *   2. 接口版本号不写死（原版只认 feed/v5、gossip/v3、feed/v6），脉脉升级接口版本后仍然生效。
 *
 * 只读 $request.url 和 $response.body；不读请求头，不存数据，不发网络请求。
 */
function filterAds(list) {
  return Array.isArray(list) ? list.filter((x) => !(x && x.newAdStyle)) : list;
}

function rewrite(url, body) {
  const obj = JSON.parse(body);
  if (!obj || typeof obj !== "object") return body;

  if (/\/maimai\/feed\/v\d+\/focus_feed\?/.test(url)) {
    // 关注信息流：去掉广告卡片
    if (Array.isArray(obj.feeds)) obj.feeds = filterAds(obj.feeds);
  } else if (/\/maimai\/gossip\/v\d+\/gossip_detail_comment\?/.test(url)) {
    // 职言帖子评论区：去掉广告
    if (obj.comments && Array.isArray(obj.comments.lst)) obj.comments.lst = filterAds(obj.comments.lst);
  } else if (/\/maimai\/feed\/v\d+\/feed_detail_comment\?/.test(url)) {
    // 动态评论区：去掉广告
    if (Array.isArray(obj.lst)) obj.lst = filterAds(obj.lst);
  } else if (/\/maimai\/feed\/v\d+\/detail_recommend_feeds/.test(url)) {
    // 帖子末尾「看过此贴的用户也在看」：整块去掉
    delete obj.feeds;
  } else {
    return body;
  }
  return JSON.stringify(obj);
}

let out = $response.body;
try {
  out = rewrite($request.url, $response.body);
} catch (e) {
  out = $response.body;
}
$done({ body: out });
