// 功能开关：每层能力都能单独关掉，回退到旧流程。
// 默认全开；关闭后代码路径必须完全回到老逻辑，不能留半截依赖。
const KEY = 'selfagent_flags_v1';

const DEFAULTS = {
  brandLib: true,       // 第 1 层：连锁品牌成品菜静态库
  localLib: true,       // 第 2 层：自有基础食材库
  visionDetect: true,   // 第 3 层：VLM 视觉检出（只出名字）
  llmFallback: true,    // 第 4 层：LLM 兜底估算
  needConfirm: true,    // 歧义候选弹层 / 估算二次确认
  visionCache: true,    // 图片识别结果缓存
  visionQuota: true     // 拍照识别每日限流
};

function read() {
  try {
    const v = wx.getStorageSync(KEY);
    return v && typeof v === 'object' ? v : {};
  } catch (e) { return {}; }
}

function all() {
  const store = read();
  const out = {};
  Object.keys(DEFAULTS).forEach(k => { out[k] = store[k] == null ? DEFAULTS[k] : !!store[k]; });
  return out;
}

// 单个开关；未设置时取默认值（全开）
function on(name) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULTS, name)) return true;
  const store = read();
  return store[name] == null ? DEFAULTS[name] : !!store[name];
}

function set(name, value) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULTS, name)) return all();
  try {
    const store = read();
    store[name] = !!value;
    wx.setStorageSync(KEY, store);
  } catch (e) {}
  return all();
}

function setAll(obj) {
  try {
    const store = read();
    Object.keys(obj || {}).forEach(k => {
      if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) store[k] = !!obj[k];
    });
    wx.setStorageSync(KEY, store);
  } catch (e) {}
  return all();
}

// 一键回退：全部关掉，只留本地库
function safeMode() {
  return setAll({ brandLib: false, visionDetect: false, llmFallback: false });
}

function reset() {
  try { wx.removeStorageSync(KEY); } catch (e) {}
  return all();
}

module.exports = { DEFAULTS, on, all, set, setAll, safeMode, reset };
