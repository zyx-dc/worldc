// 封面地址工具：两个后端共用。
//
// B站 CDN 支持在原地址后加 @<宽>w.jpg 直接取缩略图，
// 原图平均 190KB，640w 只要 39KB —— 画框在屏幕上最多几百像素宽，没必要传原图。
// 120 张原图是 26MB，缩略图 4.5MB，冷启动差 4 倍以上。

export const proxyUrl = (u) => `/img?u=${encodeURIComponent(u)}`;

/** 只在 B站 CDN 上加尺寸后缀；别的图源（本地、data: ）原样返回 */
export function thumbUrl(u, width = 640) {
  if (typeof u !== 'string' || !/^https?:/i.test(u)) return u;
  if (!/hdslb\.com/i.test(u) || u.includes('@')) return u;
  return `${u}@${width}w.jpg`;
}

/**
 * 一次给出「缩略图 + 原图」两个地址。
 * 缩略图 404 时调用方可以退回原图 —— 不能因为 CDN 不认后缀就只剩占位图。
 */
export function coverSources(cover, width = 640) {
  return { url: proxyUrl(thumbUrl(cover, width)), fallback: proxyUrl(cover) };
}
