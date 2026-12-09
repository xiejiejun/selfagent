// 饮食估算：本地常见食物份量表 + 拍照识别 prompt + 文字解析 + 周趋势。
// 定位是「趋势记录」：份量按常见餐具估，误差 ±20-40% 属正常，不做精确计量。
const engine = require('./engine/index');
const nutrition = require('./nutrition');

// [名称, 标准份量文案, 该份量热量 kcal, 单位族（碗/盘/份/个/杯/根/片/把/瓶/勺/块/100g）]
const LIB = [
  ['米饭', '1 碗', 230, '碗'],
  ['炒饭', '1 盘', 450, '盘'],
  ['面条', '1 碗', 350, '碗'],
  ['米线', '1 碗', 350, '碗'],
  ['馄饨', '1 碗', 250, '碗'],
  ['水饺', '10 个', 300, '个'],
  ['粥', '1 碗', 120, '碗'],
  ['馒头', '1 个', 220, '个'],
  ['包子', '1 个', 200, '个'],
  ['油条', '1 根', 250, '根'],
  ['全麦面包', '1 片', 90, '片'],
  ['吐司', '1 片', 110, '片'],
  ['燕麦', '1 碗', 200, '碗'],
  ['玉米', '1 根', 110, '根'],
  ['红薯', '1 个', 130, '个'],
  ['土豆', '1 个', 130, '个'],
  ['鸡蛋', '1 个', 70, '个'],
  ['煎蛋', '1 个', 100, '个'],
  ['牛奶', '1 杯', 150, '杯'],
  ['豆浆', '1 杯', 120, '杯'],
  ['酸奶', '1 杯', 120, '杯'],
  ['拿铁', '1 杯', 190, '杯'],
  ['咖啡', '1 杯', 5, '杯'],
  ['可乐', '1 杯', 140, '杯'],
  ['奶茶', '1 杯', 350, '杯'],
  ['啤酒', '1 瓶', 150, '瓶'],
  ['运动饮料', '1 瓶', 120, '瓶'],
  ['蛋白粉', '1 勺', 110, '勺'],
  ['鸡胸肉', '100 g', 165, '100g'],
  ['鸡腿', '1 个', 220, '个'],
  ['牛肉', '100 g', 250, '100g'],
  ['虾', '100 g', 100, '100g'],
  ['清蒸鱼', '1 份', 180, '份'],
  ['红烧肉', '半盘', 300, '盘'],
  ['红烧鸡块', '半盘', 310, '盘'],
  ['番茄炒蛋', '1 份', 180, '份'],
  ['麻婆豆腐', '1 份', 200, '份'],
  ['豆腐', '1 块', 80, '块'],
  ['炒青菜', '1 份', 60, '份'],
  ['青菜', '1 份', 60, '份'],
  ['白菜', '1 份', 40, '份'],
  ['西兰花', '1 份', 50, '份'],
  ['沙拉', '1 份', 150, '份'],
  ['苹果', '1 个', 90, '个'],
  ['香蕉', '1 根', 105, '根'],
  ['橙子', '1 个', 60, '个'],
  ['坚果', '1 把', 180, '把'],
  ['汉堡', '1 个', 500, '个'],
  ['薯条', '1 份', 300, '份'],
  // 常见蔬菜/菌菇：统一 100g 基准，写「金针菇 80g」直接算得出，不靠 AI
  ['金针菇', '100 g', 32, '100g'],
  ['香菇', '100 g', 26, '100g'],
  ['平菇', '100 g', 24, '100g'],
  ['杏鲍菇', '100 g', 35, '100g'],
  ['菠菜', '100 g', 28, '100g'],
  ['生菜', '100 g', 15, '100g'],
  ['黄瓜', '100 g', 16, '100g'],
  ['番茄', '100 g', 20, '100g'],
  ['胡萝卜', '100 g', 39, '100g'],
  ['洋葱', '100 g', 40, '100g'],
  ['莲藕', '100 g', 73, '100g'],
  ['南瓜', '100 g', 23, '100g'],
  ['豆芽', '100 g', 18, '100g'],
  ['茄子', '100 g', 25, '100g'],
  ['青椒', '100 g', 22, '100g'],
  ['冬瓜', '100 g', 12, '100g'],
  ['豆角', '100 g', 31, '100g'],
  ['花菜', '100 g', 26, '100g'],
  ['芹菜', '100 g', 17, '100g'],
  ['芦笋', '100 g', 22, '100g'],
  ['海带', '100 g', 13, '100g']
];

// 每 100g 热量（熟重/可食部，取常见成分表近似值）：让「米饭 150g」这种也能按克算
const DENS = {
  '米饭': 116, '炒饭': 180, '面条': 138, '米线': 138, '粥': 46, '馒头': 223,
  '包子': 220, '水饺': 240, '馄饨': 200, '油条': 388, '全麦面包': 246, '吐司': 290,
  '燕麦': 71, '玉米': 106, '红薯': 86, '土豆': 77, '鸡蛋': 144, '煎蛋': 196,
  '牛奶': 60, '豆浆': 31, '酸奶': 72, '拿铁': 45, '咖啡': 2, '可乐': 43,
  '奶茶': 70, '啤酒': 43, '运动饮料': 25, '蛋白粉': 400,
  '鸡胸肉': 165, '鸡腿': 181, '牛肉': 250, '虾': 100, '清蒸鱼': 105,
  '红烧肉': 478, '红烧鸡块': 200, '番茄炒蛋': 86, '麻婆豆腐': 130,
  '豆腐': 76, '炒青菜': 50, '青菜': 20, '白菜': 17, '西兰花': 34, '沙拉': 80,
  '苹果': 52, '香蕉': 89, '橙子': 47, '坚果': 600, '汉堡': 250, '薯条': 312
};

const NUM = { '半': 0.5, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '0.5': 0.5, '1.5': 1.5 };
const UNIT_RE = /(碗|盘|份|个|杯|根|片|把|瓶|勺|块|克|g|G|毫升|ml|ML|kg|斤)/;
const CN_RE = /(半|一|二|两|三|四|五|六|七|八|九|十|\d+(?:\.\d+)?)/;

function round(n) { return Math.max(0, Math.round(Number(n) || 0)); }

// 最长名称优先，避免「鸡胸肉」被「鸡」抢走
const SORTED = LIB.slice().sort((a, b) => b[0].length - a[0].length);

function byName(raw) {
  const n = String(raw || '').replace(/\s/g, '');
  if (!n) return null;
  let best = null;
  SORTED.forEach(r => {
    if (n.indexOf(r[0]) >= 0 && (!best || r[0].length > best[0].length)) best = r;
  });
  if (best) return best;
  // 「鸡胸」「牛腱」「白米饭」这类：去掉修饰词再找一次
  for (let i = 0; i < SORTED.length; i++) {
    const r = SORTED[i];
    if (r[0].slice(0, 1) && n.indexOf(r[0].slice(0, 2)) === 0) return r;
  }
  return null;
}

// base[1] 里的标准份量本身可能带数字（1 碗 / 半盘 / 10 个 / 100 g），先算出来再折算
function baseQty(base) {
  const s = String(base[1] || '');
  if (/半/.test(s)) return 0.5;
  const m = s.match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 1;
}

// 每 100g 热量：100g 族直接由基准反推，其余查 DENS
function per100Of(base) {
  if (!base) return 0;
  if (base[3] === '100g') {
    const q = baseQty(base) || 100;
    return Number(base[2]) * 100 / q;
  }
  return Number(DENS[base[0]]) || 0;
}

// 从「金针菇 80g / 半斤菠菜 / 0.5kg 鸡胸」里取克数；取不到返回 0
function gramsOf(rest) {
  const s = String(rest || '');
  let m = s.match(/\d+(?:\.\d+)?\s*(?:g|G|克|公克)/);
  if (m) return Number(m[0].match(/\d+(?:\.\d+)?/)[0]);
  m = s.match(/(半|一|二|两|三|四|五|六|七|八|九|十|\d+(?:\.\d+)?)\s*斤/);
  if (m) { const q = NUM[m[1]] != null ? NUM[m[1]] : (Number(m[1]) || 1); return Math.round(q * 500); }
  m = s.match(/\d+(?:\.\d+)?\s*(?:kg|KG|千克|公斤)/);
  if (m) return Math.round(Number(m[0].match(/\d+(?:\.\d+)?/)[0]) * 1000);
  return 0;
}

// 文字 → 条目：支持「米饭一碗，鸡胸肉100g，两个鸡蛋」这种随手写
function parseText(text) {
  // 先把「名称 空格 克数」粘回去（金针菇 80g / 米饭 一碗），否则空格会把一条食物拆成两条
  const norm = String(text || '')
    .replace(/(\d+(?:\.\d+)?)\s*(g|G|克|公克|斤|kg|KG|千克|公斤|ml|ML|毫升)/g, '$1$2')
    .replace(/([^\s\d，,、;；。\n])\s+(\d)/g, '$1$2')
    .replace(/([\u4e00-\u9fa5])\s+(半|一|二|两|三|四|五|六|七|八|九|十)/g, '$1$2');
  const segs = norm.split(/[，,、;；。\n\s]+/).map(x => x.trim()).filter(Boolean);
  const items = [];
  segs.forEach(seg => {
    const s = seg.replace(/^(今天|昨天|早上|中午|晚上|午餐|晚餐|早餐|加餐|吃了|我吃了|大概|大约|约)+/g, '').trim();
    const base = byName(s);
    // 名称先摘掉，剩下的才是数量+单位，避免「鸡块」里的「块」被当成单位
    const rest = base ? s.split(base[0]).join('') : s;
    const qm = rest.match(CN_RE);
    const qty = qm ? (NUM[qm[1]] || Number(qm[1]) || 1) : (/半/.test(rest) ? 0.5 : 1);
    let unit = '';
    const um = rest.match(UNIT_RE);
    if (um) unit = um[1];
    if (unit === '克' || unit === 'G') unit = 'g';
    // 用户给了克重：优先按克算（100g 基准直接折算，其余查密度表），两者都没有才交给 AI
    const grams = gramsOf(rest);
    if (!base) {
      if (/^\d+\s*(kcal|千卡|大卡)/i.test(s)) return;
      // 只摘「数字 + 单位」，不能见「克」就删——「巧克力」会被做成「巧力」
      // 只摘「数字 + 单位」和份量词，绝不单独删「克」——「巧克力」会被做成「巧力」
      const cleaned = s
        .replace(/\d+(?:\.\d+)?\s*(?:g|G|克|公克|kg|KG|千克|公斤|ml|ML|毫升|斤)/g, '')
        .replace(/(碗|盘|份|个|杯|根|片|把|瓶|勺|块|毫升|ml|ML)/g, '')
        .replace(new RegExp(CN_RE.source, 'g'), '')
        .replace(/半/g, '').trim() || s.slice(0, 12);
      items.push({
        name: cleaned.slice(0, 12),
        portion: grams ? (grams + ' g') : '',
        kcal: 0, baseKcal: 0, factor: 1,
        grams: grams || 0,
        guess: true, needAi: true, confidence: 0.3
      });
      return;
    }
    // 「金针菇」这种没写份量的 100g 基准条目：按标准份量（100g）算，不要当成 1g
    if (base[3] === '100g' && !grams && !/\d/.test(rest) && !/(半|一|二|两|三|四|五|六|七|八|九|十)/.test(rest)) {
      items.push({ name: base[0], portion: base[1], kcal: base[2], baseKcal: base[2], factor: 1, confidence: 1 });
      return;
    }
    // 名称后面还挂着菜名（青椒炒肉、鸡蛋灌饼）：本地表只匹配到主料，会严重低估 → 整条交给 AI
    const leftover = s.split(base[0]).join('')
      .replace(/[\d.]+/g, '')
      .replace(/(半|一|二|两|三|四|五|六|七|八|九|十|斤|克|公克|kg|KG|千克|公斤|毫升|ml|ML|碗|盘|份|个|杯|根|片|把|瓶|勺|块|g|G)/g, '')
      .replace(/\s/g, '');
    if (leftover.length >= 2) {
      const full = s.replace(/[\d.]+\s*(?:g|G|克|斤|kg|KG|毫升|ml|ML)/g, '').trim().slice(0, 12);
      items.push({
        name: full || base[0],
        portion: grams ? (grams + ' g') : base[1],
        kcal: 0, baseKcal: 0, factor: 1,
        grams: grams || 0,
        guess: true, needAi: true, confidence: 0.3
      });
      return;
    }
    const per100 = per100Of(base);
    if (grams && per100) {
      items.push({
        name: base[0],
        portion: grams + ' g',
        kcal: round(per100 * grams / 100),
        baseKcal: round(per100),
        factor: grams / 100,
        grams,
        byWeight: true,
        confidence: 1
      });
      return;
    }
    if (grams && !per100) {
      // 有克重但本地没有这种食物的密度 → 交给 AI 按克重算
      items.push({
        name: base[0],
        portion: grams + ' g',
        kcal: 0, baseKcal: 0, factor: 1,
        grams,
        byWeight: true,
        guess: true, needAi: true, confidence: 0.3
      });
      return;
    }
    const std = baseQty(base);
    let factor = qty / std;
    let portion = (base[3] === '100g')
      ? (Math.round(qty * 100) + ' g')
      : ((qty === 1 ? base[1] : qty + ' ' + (unit || base[3])));
    if (base[3] === '100g') {
      // 克数按 100g 基准折算；写成「100g」也可
      if (/g|克/i.test(unit)) unit = 'g';
      const g = (unit === 'g' || unit === '') ? qty : qty * 100;
      factor = g / 100;
      portion = Math.round(g) + ' g';
    } else if (unit && unit !== base[3] && base[3] !== '100g') {
      // 单位不同（如「米饭 1 份」）也按份计，避免算不出
      factor = qty;
    }
    items.push({
      name: base[0],
      portion: /半/.test(base[1]) && factor === 1 ? base[1] : portion,
      kcal: round(base[2] * (factor === 1 && /半/.test(base[1]) ? 1 : factor)),
      baseKcal: base[2],
      factor: factor === 1 && /半/.test(base[1]) ? 1 : factor,
      confidence: 1
    });
  });
  return items;
}

// 份量 chips：少半份 / 标准 / 多一倍（按克数缩放，同步重算宏量）
function rescale(item, factor) {
  const curGrams = Number(item.grams) || 0;
  const curFactor = Number(item.factor) || 1;
  const stdGrams = curGrams ? (curGrams / curFactor) : 100;
  const grams = Math.round(stdGrams * factor);
  const label = factor === 0.5 ? '半份' : (factor === 1.5 ? '加量' : (factor === 2 ? '多一倍' : '标准'));
  const baseP = String(item.basePortion || item.portion || '1 份').replace(/\s*≈\s*\d+\s*g.*$/, '');
  const m = macroAt(item.name, grams, item);
  return {
    name: item.name,
    portion: (factor === 1 ? baseP : (label + ' · ' + baseP)) + ' ≈ ' + grams + 'g',
    grams,
    kcal: m.kcal,
    protein: m.protein,
    fat: m.fat,
    carbs: m.carbs,
    baseKcal: Math.round(Number(item.baseKcal) || (grams ? m.kcal * 100 / grams : 0)),
    macroOk: true,
    factor,
    confidence: item.confidence
  };
}

/* ---------------- 营养一致性：模型出数 → 三道校验 → 缓存回写 ----------------
   模型一次给出 {name, portion, grams, kcal, protein, fat, carbs, confidence}；
   本地库/缓存只做两件事：同名同值（一致性）+ 校验基准（防幻觉），不再当白名单。
------------------------------------------------------------------------- */

const CACHE_KEY = 'selfagent_food_cache_v1';
const CACHE_MAX = 400;

function normName(s) {
  return String(s || '').replace(/\s+/g, '').replace(/[（）()【】\[\]]/g, '').toLowerCase();
}
function r1(n) { return Math.round((Number(n) || 0) * 10) / 10; }

function cacheAll() {
  try { return wx.getStorageSync(CACHE_KEY) || {}; } catch (e) { return {}; }
}

// 缓存按「每 100g」存：同一种食物这次 80g、下次 200g，基准值只有一个
function cachePut(name, per100) {
  const k = normName(name);
  if (!k || !per100 || !(per100.kcal > 0)) return;
  try {
    const all = cacheAll();
    all[k] = {
      n: String(name).slice(0, 20),
      kcal: Math.round(per100.kcal),
      p: r1(per100.protein),
      f: r1(per100.fat),
      c: r1(per100.carbs),
      hits: ((all[k] && all[k].hits) || 0) + 1,
      at: Date.now()
    };
    const keys = Object.keys(all);
    if (keys.length > CACHE_MAX) {
      keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0))
        .slice(0, keys.length - CACHE_MAX).forEach(x => { delete all[x]; });
    }
    wx.setStorageSync(CACHE_KEY, all);
  } catch (e) {}
}

// 基准值：本地库（精确命中）> 自动缓存。
// 「红烧牛肉」这类带做法的菜不拿主料「牛肉」的基准去压，交给模型并按原名缓存。
function refOf(name) {
  const raw = String(name || '').trim();
  if (!raw) return null;
  const entry = nutrition.byName(raw);
  if (entry) {
    const n = normName(raw), e = normName(entry.name);
    const dish = n !== e && n.indexOf(e) >= 0 && (n.length - e.length) >= 2;
    if (!dish) return { name: entry.name, kcal: entry.kcal, p: entry.p, f: entry.f, c: entry.c, from: 'db' };
  }
  const c = cacheAll()[normName(raw)];
  if (c && c.kcal > 0) return { name: c.n || raw, kcal: c.kcal, p: c.p, f: c.f, c: c.c, from: 'cache' };
  return null;
}

// 第一、二道：能量守恒 + 物理约束
function checkNutrition(x) {
  const g = Number(x.grams) || 0;
  const k = Number(x.kcal) || 0;
  const p = Number(x.protein) || 0;
  const f = Number(x.fat) || 0;
  const c = Number(x.carbs) || 0;
  if (!(g > 0)) return { ok: false, why: '没给克数' };
  if (!(k > 0)) return { ok: false, why: '没给热量' };
  if (p < 0 || f < 0 || c < 0) return { ok: false, why: '宏量出现负数' };
  const per100 = k * 100 / g;
  if (per100 > 900) return { ok: false, why: '每100g ' + Math.round(per100) + ' kcal，超出 0-900' };
  if (p + f + c > g + 0.5) return { ok: false, why: '蛋白+脂肪+碳水 ' + r1(p + f + c) + 'g 超过总克数 ' + Math.round(g) + 'g' };
  const calc = 4 * p + 9 * f + 4 * c;
  const dev = Math.abs(calc - k) / k;
  if (dev > 0.15) return { ok: false, why: '4P+9F+4C=' + Math.round(calc) + ' 与 ' + Math.round(k) + ' kcal 差 ' + Math.round(dev * 100) + '%' };
  return { ok: true, per100 };
}

function macroFromRef(ref, grams) {
  const g = Math.max(1, Math.round(Number(grams) || 0));
  return {
    grams: g,
    kcal: Math.round(ref.kcal * g / 100),
    protein: r1(ref.p * g / 100),
    fat: r1(ref.f * g / 100),
    carbs: r1(ref.c * g / 100)
  };
}

// 无基准时按条目自身每 100g 值缩放（用于改克数 / 改份量）
function macroAt(name, grams, fallback) {
  const g = Math.max(1, Math.round(Number(grams) || 0));
  const ref = refOf(name);
  if (ref) return macroFromRef(ref, g);
  const oldG = Number(fallback && fallback.grams) || 0;
  const oldK = Number(fallback && fallback.kcal) || 0;
  if (oldG > 0 && oldK > 0) {
    const ratio = g / oldG;
    return {
      grams: g,
      kcal: Math.round(oldK * ratio),
      protein: r1((Number(fallback.protein) || 0) * ratio),
      fat: r1((Number(fallback.fat) || 0) * ratio),
      carbs: r1((Number(fallback.carbs) || 0) * ratio)
    };
  }
  return { grams: g, kcal: 0, protein: 0, fat: 0, carbs: 0 };
}

// 一条模型结果 → 条目：校验 → 定基准 → 算这一份的宏量
function resolveItem(row, idx, opts) {
  const raw = String((row && row.name) || '').slice(0, 20).trim();
  if (!raw) return null;
  const conf = (row && row.confidence != null) ? Math.max(0, Math.min(1, Number(row.confidence))) : 0.7;
  const ref = refOf(raw);
  const name = (ref && ref.from === 'db') ? ref.name : raw;
  const portionType = String((row && row.portionType) || '').toLowerCase();
  let grams = Math.round(Number(row && row.grams) || 0);
  if (!(grams > 0)) {
    const entry = nutrition.byName(raw);
    grams = entry ? nutrition.gramsOfPortion(entry, portionType || 'fist') : 100;
  }
  grams = Math.min(2000, Math.max(1, grams));
  const model = {
    grams,
    kcal: Math.round(Number(row && row.kcal) || 0),
    protein: r1(row && row.protein),
    fat: r1(row && row.fat),
    carbs: r1(row && row.carbs)
  };
  // 模型漏给三大宏量（全 0/缺省）但本地库/缓存命中时，直接用基准补全，不标「待确认」。
  // 否则「白煮蛋 75g」这种明明库里能算，却因为模型只回了 kcal 而整个不显示碳蛋脂。
  if (ref && !(model.protein > 0 || model.fat > 0 || model.carbs > 0)) {
    const mm = macroFromRef(ref, grams);
    model.protein = mm.protein; model.fat = mm.fat; model.carbs = mm.carbs;
    model.kcal = mm.kcal;
  }
  const check = checkNutrition(model);
  const item = {
    k: ((opts && opts.prefix) || 'f') + idx + '_' + name,
    name,
    grams,
    basePortion: String((row && row.portion) || '').slice(0, 14),
    portionType,
    confidence: conf,
    note: String((row && row.note) || '').slice(0, 40),
    chips: false,
    macroOk: true,
    needFix: false
  };
  // 三道里前两道没过 → 待确认：热量照示但标黄，宏量不展示，等模型重算一次
  if (!check.ok) {
    item.low = true;
    item.est = false;
    item.macroOk = false;
    item.needFix = true;
    item.fix = Object.assign({ idx: idx, why: check.why, name: raw }, model);
    item.kcal = model.kcal;
    item.protein = 0; item.fat = 0; item.carbs = 0;
    item.baseKcal = 0;
    item.factor = 1;
    item.portion = (item.basePortion ? item.basePortion + ' ≈ ' : '') + grams + 'g';
    item.range = '';
    item.confText = '待确认';
    return item;
  }
  const p100 = {
    kcal: model.kcal * 100 / grams,
    protein: model.protein * 100 / grams,
    fat: model.fat * 100 / grams,
    carbs: model.carbs * 100 / grams
  };
  let per100 = p100;
  let dev = 0;
  if (ref) {
    // 第三道：与库/缓存比，偏差 >40% 标「估算」，数值以库为准
    dev = Math.abs(p100.kcal - ref.kcal) / Math.max(1, ref.kcal);
    per100 = { kcal: ref.kcal, protein: ref.p, fat: ref.f, carbs: ref.c };
  } else {
    cachePut(raw, p100); // 新食物：校验通过即回写缓存，下次同名秒出
  }
  item.kcal = Math.round(per100.kcal * grams / 100);
  item.protein = r1(per100.protein * grams / 100);
  item.fat = r1(per100.fat * grams / 100);
  item.carbs = r1(per100.carbs * grams / 100);
  item.baseKcal = Math.round(per100.kcal);
  item.factor = 1;
  item.low = conf < 0.6;
  item.est = !item.low && (conf < 0.85 || dev > 0.4);
  item.range = item.low ? (Math.round(grams * 0.8) + '~' + Math.round(grams * 1.4) + 'g') : '';
  item.portion = (item.basePortion || '1 份') + ' ≈ ' + grams + 'g';
  item.ref = ref ? ref.from : '';
  item.devPct = Math.round(dev * 100);
  item.confText = '';
  return item;
}

function totalOf(items) { return (items || []).reduce((a, x) => a + (Number(x.kcal) || 0), 0); }

/* ---------------- 本地库没收录时，让 AI 按克重/份量补全量营养 ---------------- */

// 待 AI 估的条目：{k, name, grams, portion}
function estimateMessages(list) {
  const lines = (list || []).slice(0, 12).map((x, i) => {
    const g = Number(x.grams) || 0;
    return i + ') ' + (x.name || '') + (g ? (' ' + g + ' g') : (' ' + (x.portion || '')));
  }).join('\n');
  const prompt = [
    '你在给饮食记录补营养。只输出 JSON 数组，不要解释、不要代码块：',
    '[{"i":0,"name":"牛腩","grams":180,"portion":"约半盘","per100":{"protein":17,"fat":20,"carbs":2,"kcal":250},"range":{"low":220,"high":290},"basis":"牛腩偏肥、红烧做法","confidence":0.75}]',
    '规则：',
    '1. grams 是这一份可食部分的克数；有克重就按克重，没克重按常见一份估（如"1 份(约150g)"）。',
    '2. per100 是每 100g 的蛋白/脂肪/碳水克数（不是这一份总量）与每 100g 热量 kcal。',
    '3. 必须自洽：4×蛋白 + 9×脂肪 + 4×碳水 与 per100.kcal 偏差 ≤10%；每 100g 宏量合计 ≤100；per100.kcal 在 0-900。',
    '4. range 是这一份总热量的低值/高值（±15% 左右），别和 per100 混着写。',
    '5. basis 一句话说明依据，12 字内，不要写数字。',
    '6. 品种不明的菜按普通做法算，油多的菜算上烹调用油。',
    '7. confidence 0-1：确定给 0.85 以上，拿不准给 0.5-0.7。',
    '8. 条数必须与输入一致，i 就是下面的序号。',
    '待估的食物：',
    lines
  ].join('\n');
  return [{ role: 'user', content: prompt }];
}

// 把 AI 返回的行合并进 items（按 list 的 k 定位，未返回的保持原样）
function applyEstimate(items, list, rows) {
  const next = (items || []).map(x => Object.assign({}, x));
  const at = {};
  next.forEach((x, i) => { at[x.k] = i; });
  (rows || []).forEach(r => {
    const li = Number(r && r.i);
    const src = (list || [])[li];
    if (!src || at[src.k] == null) return;
    const idx = at[src.k];
    const old = next[idx];
    const grams = Number(r.grams) || Number(old.grams) || 0;
    let row;
    if (r.per100) {
      // 新格式：每 100g 值 × 克数，热量由宏量现算保证自洽
      const kk = grams > 0 ? grams / 100 : 0;
      const q = r.per100 || {};
      row = {
        name: r.name || old.name,
        portion: r.portion || old.basePortion || old.portion,
        grams,
        kcal: Math.round((Number(q.kcal) || 0) * kk),
        protein: r1((Number(q.protein) || 0) * kk),
        fat: r1((Number(q.fat) || 0) * kk),
        carbs: r1((Number(q.carbs) || 0) * kk),
        confidence: Math.max(0.5, Number(r.confidence) || 0.7)
      };
    } else {
      row = {
        name: r.name || old.name,
        portion: r.portion || old.basePortion || old.portion,
        grams,
        kcal: r.kcal,
        protein: r.protein,
        fat: r.fat,
        carbs: r.carbs,
        confidence: Math.max(0.5, Number(r.confidence) || 0.7)
      };
    }
    const got = resolveItem(row, 0);
    if (!got) return;
    got.k = old.k;
    got.chips = old.chips || false;
    if (old.factor && old.factor !== 1 && got.macroOk) got.factor = old.factor;
    next[idx] = got;
  });
  return next;
}

// 拍照识别 prompt：模型一次给全量（名+份量+克数+热量+三大宏量+置信度），本地只做校验
function visionMessages(url, habitHint) {
  const prompt = [
    '你在看一张饮食照片。对每种看得见的食物，一次给出：是什么、多大一份、多少克、多少热量、三大宏量。',
    '只输出 JSON，不要解释、不要代码块：',
    '{"isFood":true,"meal":"午餐","items":[{"name":"鸡胸肉","portion":"一掌心","grams":100,"kcal":165,"protein":31,"fat":3.6,"carbs":0,"confidence":0.9,"note":""}],"note":""}',
    '规则：',
    '1. 逐个列出看得见的食物，主料、配菜、肉、调味料都算独立一项，最多 8 样；不要写复合名（别写「牛肉面」，拆成「面条」「牛肉」「红油辣子」）。一大盘混拼盘拿不准的在 note 里写「混盘建议拆图」。',
    '2. name 用食物通用名；带做法的菜可以写做法（如「红烧牛肉」），但肉和主食要分开列，不要并成一个菜名。',
    '3. grams 是这一份的可食部分克数，按参照估：一拳≈150g、一掌心≈100g、一碗≈200g、一碟≈150g、一汤匙≈10g、一枚鸡蛋≈50g；portion 写你用的参照，portionType 对应写 fist/hand/bowl/plate/spoon/egg。',
    '4. kcal 是这一份的总热量，protein/fat/carbs 是这一份的克数（不是每100g）。',
    '5. 必须自洽：4×蛋白 + 9×脂肪 + 4×碳水 ≈ kcal，偏差不超过 15%；蛋白+脂肪+碳水 不能超过 grams；每100g 热量在 0-900 kcal。',
    '6. 按中国常见食物成分表和常见做法估，油多的菜算上烹调用油；数值宁可保守，不要为了凑数改宏量。',
    '7. confidence 是 0-1：认对且份量清楚给 0.85 以上，拿不准给 0.5-0.7，看不清给 0.3-0.5 并在 note 说明。',
    '8. 画面不是食物 → {"isFood":false}。',
    habitHint ? ('9. 这个用户以前修正过的份量习惯：' + habitHint + '。') : ''
  ].filter(Boolean).join('\n');
  return [{
    role: 'user',
    content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url } }]
  }];
}

function visionItems(j) {
  const rows = (j && j.items) || [];
  const items = [];
  rows.slice(0, 8).forEach((it, idx) => {
    const got = resolveItem(it, idx);
    if (got) items.push(got);
  });
  return items;
}

// 校验没过的项：让模型自我修正一次
function fixMessages(items) {
  const bad = (items || []).filter(x => x.needFix && x.fix);
  const lines = bad.map((x, i) => (i + 1) + ') ' + x.fix.name + '，' + x.fix.grams + 'g，kcal ' + x.fix.kcal +
    '，蛋白 ' + x.fix.protein + 'g，脂肪 ' + x.fix.fat + 'g，碳水 ' + x.fix.carbs + 'g —— ' + x.fix.why).join('\n');
  const prompt = [
    '你刚才这几项营养数据自相矛盾，请重算。只输出 JSON 数组，不要解释、不要代码块：',
    '[{"i":0,"name":"鸡胸肉","grams":100,"kcal":165,"protein":31,"fat":3.6,"carbs":0,"confidence":0.8}]',
    '要求：i 用下面的序号；kcal 是这一份总热量，蛋白/脂肪/碳水是这一份的克数；必须满足 4×蛋白+9×脂肪+4×碳水 与 kcal 偏差 ≤15%，蛋白+脂肪+碳水 ≤ grams，每100g 热量 0-900 kcal。',
    '只改数值，名字和克数尽量沿用；实在拿不准就把 confidence 给 0.5 以下。',
    '不通过的项：',
    lines
  ].join('\n');
  return [{ role: 'user', content: prompt }];
}

function applyFix(items, rows) {
  const next = (items || []).map(x => Object.assign({}, x));
  const badIdx = [];
  next.forEach((x, i) => { if (x && x.needFix) badIdx.push(i); });
  (rows || []).forEach(r => {
    const bi = Number(r && r.i);
    const idx = badIdx[bi];
    if (idx == null) return;
    const old = next[idx];
    const got = resolveItem({
      name: r.name || old.name,
      portion: old.basePortion || old.portion,
      grams: Number(r.grams) || old.grams,
      kcal: r.kcal,
      protein: r.protein,
      fat: r.fat,
      carbs: r.carbs,
      confidence: Number(r.confidence) || 0.7
    }, 0);
    if (!got) return;
    got.k = old.k;
    got.chips = old.chips || false;
    next[idx] = got;
  });
  return next;
}

// 给已解析的文字条目补克数/宏量（库或缓存命中；都没有再交给 AI）
function enrichItems(items) {
  return (items || []).map(x => {
    if (!x || !x.name) return x;
    const next = Object.assign({}, x);
    const ref = refOf(next.name);
    if (!ref) { next.needAi = true; return next; }
    let grams = Number(next.grams) || 0;
    if (!grams && next.kcal && ref.kcal) grams = Math.round(next.kcal / ref.kcal * 100);
    if (!grams) {
      const e = nutrition.byName(next.name);
      grams = e ? nutrition.gramsOfPortion(e, 'fist') : 100;
    }
    const m = macroFromRef(ref, grams);
    if (ref.from === 'db') next.name = ref.name;
    next.grams = m.grams;
    next.kcal = m.kcal;
    next.protein = m.protein;
    next.fat = m.fat;
    next.carbs = m.carbs;
    next.baseKcal = Math.round(ref.kcal);
    next.macroOk = true;
    next.needAi = false;
    next.ref = ref.from;
    if (next.confidence != null && Number(next.confidence) < 0.6) {
      next.range = Math.round(m.grams * 0.8) + '~' + Math.round(m.grams * 1.4) + 'g';
    }
    return next;
  });
}

function macroTotal(items) {
  return (items || []).reduce((a, x) => ({
    kcal: a.kcal + (Number(x.kcal) || 0),
    protein: Math.round((a.protein + (Number(x.protein) || 0)) * 10) / 10,
    fat: Math.round((a.fat + (Number(x.fat) || 0)) * 10) / 10,
    carbs: Math.round((a.carbs + (Number(x.carbs) || 0)) * 10) / 10
  }), { kcal: 0, protein: 0, fat: 0, carbs: 0 });
}

// 修正样本：用户每次改份量都记一条，做下次 prompt 的 few-shot
const HABIT_KEY = 'selfagent_meal_habit_v1';
function remember(name, portion) {
  try {
    const all = wx.getStorageSync(HABIT_KEY) || {};
    const k = String(name || '').trim();
    if (!k) return;
    all[k] = { portion: String(portion || ''), at: Date.now() };
    const keys = Object.keys(all);
    if (keys.length > 30) keys.sort((a, b) => all[a].at - all[b].at).slice(0, keys.length - 30).forEach(kk => { delete all[kk]; });
    wx.setStorageSync(HABIT_KEY, all);
  } catch (e) {}
}

// 个性化份量：按「用户-食物」记最近几次的克数，够 3 次就用中位数当默认
// 只记克数，不记份量文案——文案没法算数
const GRAM_KEY = 'selfagent_meal_gram_v1';
function rememberGrams(name, grams) {
  try {
    const k = normName(name);
    const g = Math.round(Number(grams) || 0);
    if (!k || !(g > 0) || g > 3000) return;
    const all = wx.getStorageSync(GRAM_KEY) || {};
    const rec = all[k] || { name: String(name || ''), g: [] };
    rec.g.push(g);
    if (rec.g.length > 8) rec.g = rec.g.slice(-8);
    rec.at = Date.now();
    all[k] = rec;
    const keys = Object.keys(all);
    if (keys.length > 150) {
      keys.sort((a, b) => (all[a].at || 0) - (all[b].at || 0))
        .slice(0, keys.length - 150).forEach(kk => { delete all[kk]; });
    }
    wx.setStorageSync(GRAM_KEY, all);
  } catch (e) {}
}

function gramHabit(name) {
  try {
    const rec = (wx.getStorageSync(GRAM_KEY) || {})[normName(name)];
    if (!rec || !rec.g || rec.g.length < 3) return 0;
    const s = rec.g.slice().sort((a, b) => a - b);
    const mid = (s.length % 2)
      ? s[(s.length - 1) / 2]
      : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
    return mid > 0 ? mid : 0;
  } catch (e) { return 0; }
}

function habitHint() {
  try {
    const all = wx.getStorageSync(HABIT_KEY) || {};
    return Object.keys(all).slice(-8).map(k => k + '→' + all[k].portion).join('，');
  } catch (e) { return ''; }
}

// 校准样本：每次「改份量/改克数/换食物名」都是一次标注，存 (照片hash, 模型输出, 用户修正)。
// 阶段一只落库 + 供统计常见纠正项，不做训练。
const CALIB_KEY = 'selfagent_meal_calib_v1';
function recordCalibration(sample) {
  try {
    const all = wx.getStorageSync(CALIB_KEY) || [];
    all.push(Object.assign({ at: Date.now() }, sample || {}));
    if (all.length > 200) all.splice(0, all.length - 200);
    wx.setStorageSync(CALIB_KEY, all);
  } catch (e) {}
}

// 校准统计（阶段一：只看不改）。按月汇总「预测克数 vs 用户最终克数」的偏差，
// 高频偏大/偏小才值得动 COUNT/ANCHOR，不自动改任何东西。
function calibStats(month) {
  let all = [];
  try { all = wx.getStorageSync(CALIB_KEY) || []; } catch (e) { all = []; }
  const want = String(month || '');
  const per = {};
  let samples = 0;
  all.forEach(s => {
    const d = new Date(Number(s && s.at) || 0);
    const ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    if (want && ym !== want) return;
    samples++;
    const fin = (s.final && s.final.items) || [];
    const model = (s.model && s.model.items) || [];
    fin.forEach(f => {
      const mm = model.filter(x => x && x.name === f.name)[0];
      const key = normName(f.name);
      if (!per[key]) per[key] = { name: f.name, n: 0, up: 0, down: 0, sum: 0, cnt: 0 };
      const p = per[key];
      p.n++;
      const from = Number(mm && mm.grams) || 0;
      const to = Number(f.grams) || 0;
      if (from > 0 && to > 0) {
        const pct = (to - from) / from;
        p.sum += pct; p.cnt++;
        if (pct > 0.15) p.up++;
        else if (pct < -0.15) p.down++;
      }
    });
  });
  const rows = Object.keys(per).map(k => {
    const p = per[k];
    return { name: p.name, n: p.n, up: p.up, down: p.down, errPct: p.cnt ? Math.round(p.sum / p.cnt * 100) : 0 };
  }).sort((a, b) => Math.abs(b.errPct) - Math.abs(a.errPct));
  return { month: want, samples, rows };
}

/* ---------------- 汇总 / 趋势 ---------------- */
function mealLogs(logs, date) {
  return (logs || []).filter(l => l && l.kind === 'meal' && (!date || l.date === date));
}

function kcalOfDay(logs, date) {
  return mealLogs(logs, date).reduce((a, l) => a + (Number((l.meta || {}).totalKcal) || 0), 0);
}

// 近 N 天热量：每天一根条，另给训练日 / 休息日均值
function trend(logs, days, train) {
  const n = Math.max(1, Number(days) || 7);
  const today = new Date();
  const bars = [];
  let sum = 0, cnt = 0, trainSum = 0, trainN = 0, restSum = 0, restN = 0;
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
    const dk = engine.dayKey(d);
    const kcal = kcalOfDay(logs, dk);
    const hasTrain = !!(train && (train.records || []).some(r => r && r.date === dk));
    if (kcal > 0) {
      sum += kcal; cnt++;
      if (hasTrain) { trainSum += kcal; trainN++; } else { restSum += kcal; restN++; }
    }
    bars.push({ dk, label: dk.slice(5).replace('-', '/'), kcal, train: hasTrain });
  }
  const max = bars.reduce((a, x) => Math.max(a, x.kcal), 0) || 1;
  bars.forEach(b => { b.h = Math.round(b.kcal / max * 100); });
  const avg = cnt ? Math.round(sum / cnt) : 0;
  const trAvg = trainN ? Math.round(trainSum / trainN) : 0;
  const rsAvg = restN ? Math.round(restSum / restN) : 0;
  let text = '';
  if (!cnt) text = '这几天还没记饮食';
  else if (trAvg && rsAvg) text = '训练日平均 ' + trAvg + ' kcal，休息日 ' + rsAvg + ' kcal';
  else if (trAvg) text = '训练日平均 ' + trAvg + ' kcal';
  else text = '记录日均 ' + avg + ' kcal';
  return { bars, max, avg, trainAvg: trAvg, restAvg: rsAvg, dayCount: cnt, text };
}

module.exports = {
  LIB, byName, parseText, rescale, totalOf, visionMessages, visionItems, enrichItems, macroTotal,
  estimateMessages, applyEstimate, per100Of, gramsOf,
  checkNutrition, refOf, macroAt, macroFromRef, cachePut, fixMessages, applyFix,
  remember, habitHint, rememberGrams, gramHabit, recordCalibration, calibStats, mealLogs, kcalOfDay, trend, round
};
