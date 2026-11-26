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

function handle(body) {
  const obj = JSON.parse(body);

  if (url.includes('/moments_v3')) {
    // 关注页：去掉标题带「为您推荐」的推广卡片
    if (Array.isArray(obj.data)) {
      obj.data = obj.data.filter((i) => !(i && i.title && i.title.includes('为您推荐')));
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
        );
      });
    }
  } else if (url.includes('/questions/')) {
    // 问题页（answers / ?include= 变体）：让客户端识别不到 ad_info / query_info
    // 原版还会过滤付费回答，这里保留付费内容，只去广告。
    delete obj.ad_info;
    delete obj.query_info;
    if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) delete obj.data.ad_info;
  } else if (url.includes('/topstory/hot-lists/total')) {
    // 热榜排行榜：去掉「品牌甄选」（带 ad 字段的条目）
    if (Array.isArray(obj.data)) {
      obj.data = obj.data.filter((i) => !Object.prototype.hasOwnProperty.call(i || {}, 'ad'));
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
  $done(out == null ? {} : { body: out });
} catch (e) {
  $done({});
}
