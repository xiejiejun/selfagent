// 送视觉模型前的统一图片预处理：长边 ≤1024、JPEG 质量 50。
//
// 为什么必须有这一步：相册原图常见 3000–4000 长边（几 MB），不缩尺寸时
// 上传云存储要好几秒、视觉模型的图 token 也是 1280 图的 4 倍，整条识别链
// 很容易撞上云函数 18 秒的视觉超时。相机源图片较小，但同一张照片走相册
// 进来就是原图——所以压缩放在入口，而不是指望用户在系统里先裁一遍。
//
// 三级回退：带尺寸压缩 → 只压质量 → 原图直传（宁可慢也不让识别变死路）。

const MAX_SIDE = 1024;
const QUALITY = 50;

function targetSize(w, h, maxSide) {
  w = Number(w) || 0;
  h = Number(h) || 0;
  if (!(w > 0) || !(h > 0)) return null;
  const cap = Number(maxSide) > 0 ? Number(maxSide) : MAX_SIDE;
  const long = Math.max(w, h);
  if (long <= cap) return null;               // 已经够小，只做质量压缩
  const r = cap / long;
  return { w: Math.round(w * r), h: Math.round(h * r) };
}

function compressOnce(path, size, quality) {
  return new Promise((resolve, reject) => {
    const opts = { src: path, quality: Number(quality) > 0 ? Number(quality) : QUALITY };
    if (size && size.w && size.h) {
      opts.compressedWidth = size.w;
      opts.compressedHeight = size.h;
    }
    opts.success = r => resolve(r && r.tempFilePath ? r.tempFilePath : path);
    opts.fail = e => reject((e && e.errMsg) || 'compress fail');
    wx.compressImage(opts);
  });
}

/**
 * 预处理一张待识别的图。
 * @param {string} path 本地临时路径
 * @returns {Promise<string>} 可送识别的路径（失败时返回原路径，永不 reject）
 */
function shrink(path, opt) {
  const o = opt || {};
  const cap = Number(o.maxSide) > 0 ? Number(o.maxSide) : MAX_SIDE;
  const q = Number(o.quality) > 0 ? Number(o.quality) : QUALITY;
  return new Promise(resolve => {
    if (!path) { resolve(''); return; }
    const fallback = () => {
      compressOnce(path, null, q).then(p => resolve(p)).catch(() => resolve(path));
    };
    wx.getImageInfo({
      src: path,
      success: info => {
        const w = Number(info && info.width) || 0;
        const h = Number(info && info.height) || 0;
        const size = targetSize(w, h, cap);
        compressOnce(path, size, q)
          .then(p => {
            try {
              console.log('[vision] 预处理 ' + w + '×' + h + ' → ' +
                (size ? size.w + '×' + size.h : '原尺寸') + ' q' + q);
            } catch (e) {}
            resolve(p);
          })
          .catch(() => fallback());
      },
      fail: () => fallback()
    });
  });
}

module.exports = { shrink, targetSize, MAX_SIDE, QUALITY };
