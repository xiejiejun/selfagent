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
      const cleaned = s.replace(UNIT_RE, '').replace(CN_RE, '').replace(/半|斤/g, '').trim() || s.slice(0, 12);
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
  const entry = nutrition.byName(item.name);
  const curGrams = Number(item.grams) || 0;
  const curFactor = Number(item.factor) || 1;
  const stdGrams = curGrams ? (curGrams / curFactor) : (entry ? nutrition.gramsOfPortion(entry, 'fist') : 100);
  const grams = Math.round(stdGrams * factor);
  const label = factor === 0.5 ? '少半份' : (factor === 2 ? '多一倍' : '标准');
  const baseP = String(item.basePortion || item.portion || '1 份').replace(/\s*≈\s*\d+\s*g.*$/, '');
  const macro = entry ? nutrition.macroOf(entry, grams) : null;
  return {
    name: entry ? entry.name : item.name,
    portion: (factor === 1 ? baseP : (label + ' · ' + baseP)) + ' ≈ ' + grams + 'g',
    grams,
    kcal: macro ? macro.kcal : Math.round((Number(item.baseKcal) || Number(item.kcal) || 0) * factor),
    protein: macro ? macro.protein : 0,
    fat: macro ? macro.fat : 0,
    carbs: macro ? macro.carbs : 0,
    baseKcal: entry ? entry.kcal : (Number(item.baseKcal) || 0),
    factor,
    confidence: item.confidence
  };
}

function totalOf(items) { return (items || []).reduce((a, x) => a + (Number(x.kcal) || 0), 0); }

/* ---------------- 本地库没收录时，让 AI 按克重/份量补热量 ---------------- */

// 待 AI 估的条目：{k, name, grams, portion}
function estimateMessages(list) {
  const lines = (list || []).slice(0, 12).map((x, i) => {
    const g = Number(x.grams) || 0;
    return i + ') ' + (x.name || '') + (g ? (' ' + g + ' g') : (' ' + (x.portion || '')));
  }).join('\n');
  const prompt = [
    '你在给饮食记录补热量。按中国常见食物成分表估算，只输出 JSON 数组，不要解释、不要代码块：',
    '[{"i":0,"name":"金针菇","grams":80,"per100":32,"kcal":26,"portion":"80 g","confidence":0.85}]',
    '规则：',
    '1. 有克重就按克重算：kcal = per100 × 克数 / 100，四舍五入成整数；per100 写这种食物每 100g 的热量。',
    '2. 没有克重时按常见一份估，portion 写清份量（如"1 份(约150g)"），grams 可以留 0。',
    '3. 品种不明的菜（如"炒青菜"）按普通做法算，油多的菜适当加 30-60 kcal。',
    '4. confidence 0-1：确定给 0.85 以上，拿不准给 0.5-0.7。',
    '5. 条数必须与输入一致，i 就是下面的序号。',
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
    const kcal = Math.max(0, Math.round(Number(r.kcal) || 0));
    if (!kcal) return; // 0 kcal 视为没估出来，保持待确认
    const g = Number(r.grams) || Number(next[idx].grams) || 0;
    const per100 = Math.max(1, Math.round(Number(r.per100) || (g ? kcal * 100 / g : kcal)));
    next[idx].kcal = kcal;
    next[idx].baseKcal = per100;
    next[idx].factor = 1;
    next[idx].portion = String(r.portion || next[idx].portion || '1 份').slice(0, 14);
    next[idx].confidence = Math.min(1, Math.max(0.5, Number(r.confidence) || 0.7));
    next[idx].low = false;
    next[idx].ai = true;
    next[idx].needAi = false;
    next[idx].confText = 'AI 估算';
    next[idx].protein = Number(next[idx].protein) || 0;
    next[idx].fat = Number(next[idx].fat) || 0;
    next[idx].carbs = Number(next[idx].carbs) || 0;
  });
  return next;
}

// 拍照识别 prompt：模型只输出「是什么 + 多大一份 + 多大把握」，克数/宏量系统换算
function visionMessages(url, habitHint) {
  const prompt = [
    '你在看一张饮食照片，只做两件事：认出每种食物，并估它有多大一份。不要猜热量，也不要猜克数。',
    '只输出 JSON，不要解释、不要代码块：',
    '{"isFood":true,"meal":"午餐","items":[{"name":"鸡胸肉","portion":"一掌心","portionType":"hand","confidence":0.92,"note":""}],"note":"份量按通用参照估算"}',
    '规则：',
    '1. 逐个列出看得见的食物，主料、配菜、肉、调味料都算独立一项，最多 8 样；不要写复合名（别写「牛肉面」，拆成「面条」「牛肉」「红油辣子」）。一大盘混拼盘拿不准的在 note 里写「混盘建议拆图」。',
    '2. name 用食物通用名；带做法的菜可以写做法（如「红烧牛肉」），但肉和主食要分开列，不要并成一个菜名。',
    '3. portion 只能从这几个通用参照里选最接近的一个：一拳 / 一掌心 / 一碗 / 一碟 / 一汤匙 / 一枚鸡蛋大小；portionType 对应写 fist / hand / bowl / plate / spoon / egg。调味料（油、辣椒、芝麻、香菜、葱花）用 spoon 或 egg。',
    '4. 不要输出 kcal、克数、蛋白质等任何数值，这些由系统换算。',
    '5. confidence 是 0-1 的小数，表示「认没认对 + 份量拿不拿得准」的把握；看不清、被遮挡、混在一起就给 0.3-0.6，并在 note 里说明。',
    '6. 画面不是食物 → {"isFood":false}。',
    habitHint ? ('7. 这个用户以前修正过的份量习惯：' + habitHint + '。') : ''
  ].filter(Boolean).join('\n');
  return [{
    role: 'user',
    content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url } }]
  }];
}

// 视觉识别结果 → 条目：锚点换克数 → 食物库换宏量；置信度分三层
function visionItems(j) {
  const rows = (j && j.items) || [];
  const items = [];
  rows.slice(0, 8).forEach((it, idx) => {
    const raw = String((it && it.name) || '').slice(0, 20);
    if (!raw) return;
    const entry = nutrition.byName(raw);
    const name = entry ? entry.name : raw;
    const portionType = String((it && it.portionType) || 'fist').toLowerCase();
    const conf = it && it.confidence != null ? Math.max(0, Math.min(1, Number(it.confidence))) : 0.7;
    const grams = entry ? nutrition.gramsOfPortion(entry, portionType) : 100;
    const macro = entry ? nutrition.macroOf(entry, grams) : { grams, protein: 0, fat: 0, carbs: 0, kcal: 0 };
    const portion = String((it && it.portion) || nutrition.ANCHOR_CN[portionType] || '一份').slice(0, 14) + ' ≈ ' + macro.grams + 'g';
    items.push({
      k: 'f' + idx + '_' + name,
      name,
      portion,
      portionType,
      grams: macro.grams,
      range: conf < 0.6 ? (Math.round(macro.grams * 0.8) + '~' + Math.round(macro.grams * 1.4) + 'g') : '',
      kcal: macro.kcal,
      protein: macro.protein,
      fat: macro.fat,
      carbs: macro.carbs,
      baseKcal: entry ? entry.kcal : 0,
      basePortion: portion,
      factor: 1,
      confidence: conf,
      low: conf < 0.6 || !entry,
      est: entry && conf >= 0.6 && conf < 0.85,
      needAi: !entry,
      note: String((it && it.note) || '').slice(0, 40),
      chips: false
    });
  });
  return items;
}

// 给已解析的文字条目补克数/宏量（按 name 查库，没克数就按 kcal 反推）
// 入库后 kcal/宏量统一走 nutrition 口径，文字、拍照、编辑三处一致
function enrichItems(items) {
  return (items || []).map(x => {
    if (!x || !x.name) return x;
    const next = Object.assign({}, x);
    const entry = nutrition.byName(next.name);
    if (!entry) { next.needAi = true; return next; }
    let grams = Number(next.grams) || 0;
    const kcal = Number(next.kcal) || 0;
    if (!grams && entry.kcal && kcal) grams = Math.round(kcal / entry.kcal * 100);
    if (!grams) grams = 100;
    const macro = nutrition.macroOf(entry, grams);
    next.name = entry.name;
    next.grams = macro.grams;
    next.kcal = macro.kcal;
    next.protein = macro.protein;
    next.fat = macro.fat;
    next.carbs = macro.carbs;
    next.baseKcal = entry.kcal;
    next.needAi = false;
    if (next.confidence != null && Number(next.confidence) < 0.6) {
      next.range = Math.round(macro.grams * 0.8) + '~' + Math.round(macro.grams * 1.4) + 'g';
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
  remember, habitHint, recordCalibration, mealLogs, kcalOfDay, trend, round
};
