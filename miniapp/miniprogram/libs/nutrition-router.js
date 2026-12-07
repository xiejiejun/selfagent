// 营养分层路由：唯一入口 resolveItems。
//
// 顺序：品牌成品菜（离线静态库）→ 自有食材库 → VLM 视觉检出（只出名字）→ LLM 兜底估算。
// 铁律：
//   1. 缺失的宏量绝不补 0，也不猜；查不到就不显示宏量行。
//   2. VLM 只允许给「名字 + 置信度」，热量/宏量一律来自前三层或第 4 层的校验后估算。
//   3. 歧义候选不自动选，返回 needConfirm 让 UI 弹选择。
//   4. 每层都能被 flags 单独关掉；关掉即回退到老流程。
const alias = require('./alias');
const nutrition = require('./nutrition');
const brandData = require('./data/brand-dishes');
const flags = require('./flags');
const food = require('./food');
const ai = require('./ai');

const LABEL = { brand: '品牌参考', local: '计算值', llm: '估算' };

// 品牌索引：名称 + 别名 + 「品牌+名称」
const INDEX = [];
(function buildIndex() {
  const push = (key, dish) => {
    const k = alias.normalize(key);
    if (k && k.length >= 2) INDEX.push({ k, dish });
  };
  (brandData.DISHES || []).forEach(d => {
    push(d.name, d);
    (d.aliases || []).forEach(a => push(a, d));
    push(d.brand + d.name, d);
  });
})();

function r1(n) { return Math.round((Number(n) || 0) * 10) / 10; }
function num(v) { return v == null || v === '' ? null : Number(v); }
function hasNum(v) { return v != null && v !== '' && isFinite(Number(v)) && Number(v) >= 0; }
function hasAllMacro(d) { return hasNum(d.protein) && hasNum(d.fat) && hasNum(d.carb); }

function uniq(list) {
  const seen = {};
  const out = [];
  list.forEach(x => { if (!seen[x]) { seen[x] = 1; out.push(x); } });
  return out;
}

/* ---------------- 第 1 层：品牌成品菜 ---------------- */

// 返回 { dish } | { candidates: [dish...] } | null
function matchBrand(raw) {
  if (!flags.on('brandLib')) return null;
  const n0 = alias.brandKey(raw);
  const n = alias.withRuntime(n0);
  if (!n || n.length < 2) return null;

  // 1) 精确（名称或别名整串相等）
  const exact = uniq(INDEX.filter(x => x.k === n).map(x => x.dish.name));
  if (exact.length === 1) {
    return { dish: brandData.DISHES.filter(d => d.name === exact[0])[0] };
  }
  if (exact.length > 1) {
    return { candidates: brandData.DISHES.filter(d => exact.indexOf(d.name) >= 0) };
  }

  // 2) 包含：只认唯一候选，多个候选一律交给 UI 选
  const hits = [];
  brandData.DISHES.forEach(d => {
    const keys = [d.name].concat(d.aliases || []);
    const hit = keys.some(k => {
      const kk = alias.normalize(k);
      return kk && (kk.indexOf(n) >= 0 || n.indexOf(kk) >= 0);
    });
    if (hit) hits.push(d);
  });
  if (hits.length === 1) return { dish: hits[0] };
  if (hits.length > 1) return { candidates: hits.slice(0, 6) };
  return null;
}

function fromBrand(d, input) {
  const factor = Number(input && input.factor) || 1;
  const servingG = Number(d.servingG) || 0;
  let grams = Math.round(Number(input && input.grams) || 0);
  if (!(grams > 0) && servingG > 0) grams = Math.round(servingG * factor);
  const ratio = servingG > 0 ? (grams > 0 ? grams / servingG : factor) : factor;
  const item = baseItem(d.name, input);
  item.grams = grams;
  item.portion = grams > 0 ? (d.serving + ' ≈ ' + grams + 'g') : d.serving;
  item.basePortion = d.serving;
  item.factor = factor;
  item.servingG = servingG;
  item.kcal = Math.round(Number(d.kcal) * ratio);
  if (hasAllMacro(d)) {
    item.protein = r1(Number(d.protein) * ratio);
    item.fat = r1(Number(d.fat) * ratio);
    item.carb = r1(Number(d.carb) * ratio);
    item.carbs = item.carb;
    item.macroOk = true;
    item.source = 'brand';
    item.label = LABEL.brand;
    item.labelKey = 'brand';
    item.needConfirm = false;
    item.brand = d.brand;
  } else {
    // 缺宏量：第 1 层不可用，交给后续层；这里只留一份「仅热量」备用
    item.macroOk = false;
    item.partialBrand = { brand: d.brand, kcal: item.kcal, grams, portion: item.portion, missing: missingOf(d) };
    item.source = '';
    item.label = '';
    item.labelKey = '';
    item.needConfirm = true;
  }
  return item;
}

function missingOf(d) {
  const miss = [];
  if (!hasNum(d.protein)) miss.push('蛋白');
  if (!hasNum(d.fat)) miss.push('脂肪');
  if (!hasNum(d.carb)) miss.push('碳水');
  return miss;
}

/* ---------------- 第 2 层：自有食材库 ---------------- */

// 从「一碗 / 一碟 / 一掌心 / 一个」里推断锚点类型，推断不出才用默认
function inferPortion(portion, current) {
  if (current) return current;
  const s = String(portion || '');
  if (/碗/.test(s)) return 'bowl';
  if (/盘|碟/.test(s)) return 'plate';
  if (/拳/.test(s)) return 'fist';
  if (/掌/.test(s)) return 'hand';
  if (/勺|汤匙|匙/.test(s)) return 'spoon';
  if (/个|枚|只/.test(s)) return 'egg';
  return 'fist';
}

function fromLocal(input) {
  if (!flags.on('localLib')) return null;
  const raw = String(input && input.name || '').trim();
  if (!raw) return null;
  const key = alias.withRuntime(alias.foodKey(raw));
  const ref = food.refOf(key);
  if (!ref) return null;
  // 带做法的菜（「红烧牛肉」）不拿主料基准压——refOf 已经排除了这种情况
  let grams = Math.round(Number(input && input.grams) || 0);
  if (!(grams > 0)) {
    const entry = nutrition.byName(ref.name);
    const pt = inferPortion(input && input.portion, input && input.portionType);
    // 「14 个锅贴」这类带件数的份量按单件克重 × 件数，不再一律按一个锚点算
    grams = entry ? nutrition.portionGrams(entry, input && input.portion, pt) : Math.round(Number(ref.grams) || 100);
  }
  grams = Math.min(2000, Math.max(1, grams));
  const k = grams / 100;
  const item = baseItem(ref.name, input);
  item.grams = grams;
  item.basePortion = String((input && input.portion) || '');
  item.portion = (item.basePortion ? item.basePortion + ' ≈ ' : '') + grams + 'g';
  item.factor = 1;
  item.kcal = Math.round(Number(ref.kcal) * k);
  item.protein = r1(Number(ref.p) * k);
  item.fat = r1(Number(ref.f) * k);
  item.carb = r1(Number(ref.c) * k);
  item.carbs = item.carb;
  item.macroOk = true;
  item.source = 'local';
  // 本地库命中 = 计算值；命中模型缓存 = 之前是估的，仍标估算
  const cached = ref.from === 'cache';
  item.label = cached ? LABEL.llm : LABEL.local;
  item.labelKey = cached ? 'estimate' : 'local';
  item.needConfirm = cached;
  item.ref = ref.from;
  if (cached) item.note = '沿用之前估算的同名食物';
  return item;
}

function baseItem(name, input) {
  const conf = (input && input.confidence != null) ? Math.max(0, Math.min(1, Number(input.confidence))) : 0.9;
  const item = {
    k: (input && input.k) || '',
    name: String(name || '').slice(0, 20),
    grams: 0,
    kcal: 0,
    protein: null,
    fat: null,
    carb: null,
    carbs: null,
    portion: '',
    basePortion: '',
    factor: 1,
    confidence: conf,
    source: '',
    label: '',
    labelKey: '',
    macroOk: false,
    needConfirm: false,
    note: '',
    candidates: null
  };
  return item;
}

/* ---------------- 第 3 层：VLM 视觉检出（只出名字） ---------------- */

function uploadImage(filePath) {
  return new Promise((resolve, reject) => {
    if (!wx.cloud || !wx.cloud.uploadFile) { reject(new Error('云开发未初始化')); return; }
    const ext = (String(filePath).match(/\.(\w+)$/) || [])[1] || 'jpg';
    const cloudPath = 'vision/' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    wx.cloud.uploadFile({
      cloudPath,
      filePath,
      success: r => resolve(r.fileID),
      fail: e => reject(new Error((e && e.errMsg) || '上传失败'))
    });
  });
}

// 返回 { ok, items:[{name, confidence, portionHint}], cached, error, code }
// 云存储清理：失败也不影响主流程
function dropFile(fileID) {
  try {
    if (wx.cloud && wx.cloud.deleteFile) {
      wx.cloud.deleteFile({ fileList: [fileID] }).catch(() => {});
    }
  } catch (e) {}
}

function callVision(fileID) {
  if (!wx.cloud || !wx.cloud.callFunction) {
    return Promise.resolve({ ok: false, code: 'nocloud', error: '云开发未初始化' });
  }
  return wx.cloud.callFunction({
    name: 'visionDetect',
    data: { fileID, cache: flags.on('visionCache'), quota: flags.on('visionQuota') }
  })
    .then(r => {
      const out = (r && r.result) || {};
      if (!out.ok) return { ok: false, code: out.code || 'fail', error: out.error || '识别失败' };
      return { ok: true, items: out.items || [], cached: !!out.cached };
    })
    .catch(e => ({ ok: false, code: 'fail', error: (e && e.errMsg) || '识别失败' }));
}

/* ---------------- 第 4 层：LLM 兜底估算 ---------------- */

// 三道校验：能量守恒 / 物理约束 / 与库值偏差
function validateRow(row) {
  const g = Number(row.grams) || 0;
  const k = Number(row.kcal) || 0;
  const p = Number(row.protein) || 0;
  const f = Number(row.fat) || 0;
  const c = Number(row.carbs != null ? row.carbs : row.carb) || 0;
  if (!(g > 0)) return { ok: false, why: '没给克数' };
  if (!(k > 0)) return { ok: false, why: '没给热量' };
  if (p < 0 || f < 0 || c < 0) return { ok: false, why: '宏量为负' };
  const per100 = k * 100 / g;
  if (per100 > 900) return { ok: false, why: '每100g ' + Math.round(per100) + ' kcal 超 900' };
  if (p + f + c > g + 0.5) return { ok: false, why: '宏量合计超过克数' };
  const calc = 4 * p + 9 * f + 4 * c;
  const dev = Math.abs(calc - k) / k;
  if (dev > 0.25) return { ok: false, why: '4P+9F+4C 与热量差 ' + Math.round(dev * 100) + '%', soft: dev <= 0.6 };
  return { ok: true, per100 };
}

// 只差热量对不上（宏量本身正常）：按 4P+9F+4C 反算热量，别把整条丢掉
function reconcileRow(row) {
  const chk = validateRow(row);
  if (chk.ok) return chk;
  if (!chk.soft) return chk;
  const g = Number(row.grams) || 0;
  const p = Number(row.protein) || 0;
  const f = Number(row.fat) || 0;
  const c = Number(row.carbs != null ? row.carbs : row.carb) || 0;
  const kc = Math.round(4 * p + 9 * f + 4 * c);
  if (!(kc > 0) || !(g > 0)) return chk;
  if (kc * 100 / g > 900) return chk;
  return { ok: true, per100: kc * 100 / g, kcal: kc, fixed: true };
}

function extractArr(text) {
  const s = String(text || '');
  const a = s.indexOf('[');
  const b = s.lastIndexOf(']');
  if (a < 0 || b <= a) return null;
  try { const v = JSON.parse(s.slice(a, b + 1)); return Array.isArray(v) ? v : null; } catch (e) { return null; }
}

function askEstimate(list) {
  const need = list.map((x, i) => ({ i, name: x.name, grams: x.grams || 0, portion: x.portion || '' }));
  const once = (strict) => {
    const msgs = food.estimateMessages(need);
    if (strict) {
      // 上一次没解析出数组：把要求再压一遍，温度归零，别让它写解释
      msgs[0].content += '\\n再强调一次：只输出 JSON 数组本身，不要任何前后文字、不要代码块。';
    }
    return ai.ask({ messages: msgs, max_tokens: 900, temperature: strict ? 0 : 0.1 })
      .then(res => {
        if (!res || !res.ok) return { rows: null, error: (res && res.error) || 'AI 无响应' };
        const rows = extractArr(res.text);
        return rows ? { rows, error: '' } : { rows: null, error: 'AI 返回的不是 JSON 数组' };
      })
      .catch(err => ({ rows: null, error: String((err && err.msg) || err || '请求失败') }));
  };
  return once(false).then(r => (r.rows ? r : once(true)));
}

/* ---------------- 主流程 ---------------- */

function pushCandidateItem(input, candidates) {
  const item = baseItem(input && input.name, input);
  item.needConfirm = true;
  item.candidates = candidates.map(d => ({
    brand: d.brand,
    name: d.name,
    serving: d.serving,
    kcal: d.kcal,
    protein: d.protein,
    fat: d.fat,
    carb: d.carb
  }));
  item.note = '有两家以上候选，请选择';
  return item;
}

/**
 * 四层依次命中。
 * @param {Array<{name, grams?, portion?, confidence?, k?}>} items 待解析的食材（可为空）
 * @param {{image?:string, hash?:string}} [opts] 传 image 时先走 VLM 检出
 * @returns {Promise<Array>} 统一结构
 */
async function resolveItems(items, opts) {
  const input = (items || []).filter(x => x && String(x.name || '').trim());
  let list = input.map(x => Object.assign({}, x));

  // 第 3 层前置：有照片且本地没给食材 → 先检出名字
  let visionNote = '';
  let visionFailed = '';
  if ((!list.length) && opts && opts.image) {
    if (flags.on('visionDetect')) {
      let fileID = '';
      try { fileID = await uploadImage(opts.image); } catch (e) { visionFailed = '上传失败'; }
      if (fileID) {
        const r = await callVision(fileID);
        dropFile(fileID);   // 识别完立刻删，别让图片在云存储里越堆越多
        if (r.ok) {
          const rows = (r.items || [])
            .filter(x => x && x.name)
            .map(x => ({
              name: String(x.name).slice(0, 20),
              confidence: x.confidence == null ? 0.7 : Number(x.confidence),
              portionType: x.portionType || '',
              portion: x.portionHint || ''
            }))
            .filter(x => !(x.confidence < 0.6)); // 低置信直接丢弃
          list = rows;
          if (r.cached) visionNote = '同一张照片用过缓存';
        } else {
          visionFailed = r.code === 'quota' ? '今天的识别次数用完了' : (r.error || '识别失败');
        }
      }
    } else {
      visionFailed = '视觉识别已关闭';
    }
  }

  const out = [];
  const pending = [];   // 前三层没解决的，进第 4 层

  list.forEach(src => {
    // 第 1 层
    const b = matchBrand(src.name);
    if (b && b.dish) {
      const it = fromBrand(b.dish, src);
      if (it.macroOk) { out.push(it); return; }
      // 品牌命中但缺宏量 → 记下仅热量，继续降级
      pending.push({ src, partial: it });
      return;
    }
    if (b && b.candidates && b.candidates.length > 1 && flags.on('needConfirm')) {
      out.push(pushCandidateItem(src, b.candidates));
      return;
    }
    // 第 2 层
    const l = fromLocal(src);
    if (l) { out.push(l); return; }
    pending.push({ src, partial: null });
  });

  // 第 4 层：LLM 兜底（前两层都没命中的）
  let rows = null;
  let llmErr = '';
  if (pending.length && flags.on('llmFallback')) {
    const r = await askEstimate(pending.map(p => p.src));
    rows = r.rows;
    llmErr = r.error || '';
  } else if (pending.length) {
    llmErr = 'AI 估算已关闭';
  }

  pending.forEach((p, i) => {
    const src = p.src;
    const row = rows ? rows.filter(r => Number(r && r.i) === i)[0] : null;
    const item = baseItem(src.name, src);
    item.grams = Math.round(Number(src.grams) || 0);
    item.basePortion = String(src.portion || '');

    // 品牌项已经有官方热量，就不许用模型估的热量盖掉它（只可能缺宏量）
    const brandOnly = !!(p.partial && p.partial.partialBrand);
    const check = (row && !brandOnly) ? reconcileRow(row) : { ok: false, why: '品牌热量优先' };
    if (row && check.ok) {
      const g = Math.round(Number(row.grams) || 0);
      item.grams = g;
      item.kcal = check.fixed ? check.kcal : Math.round(Number(row.kcal));
      item.protein = r1(row.protein);
      item.fat = r1(row.fat);
      item.carb = r1(row.carbs != null ? row.carbs : row.carb);
      item.carbs = item.carb;
      item.macroOk = true;
      item.source = 'llm';
      item.label = LABEL.llm;
      item.labelKey = 'estimate';
      item.needConfirm = true;
      item.portion = (String(row.portion || src.portion || '1 份')) + (g ? ' ≈ ' + g + 'g' : '');
      item.confidence = Math.max(0.4, Math.min(0.85, Number(row.confidence) || 0.6));
      item.note = check.fixed ? '热量按宏量折算（模型给的数对不上），份量可自己改' : 'AI 估算，仅供参考';

      // 与本地库同名值偏差 >40% → 以库为准并明确标注
      const ref = food.refOf(item.name);
      if (ref && ref.kcal > 0) {
        const dev = Math.abs(Number(item.kcal) - ref.kcal * g / 100) / Math.max(1, ref.kcal * g / 100);
        if (dev > 0.4) {
          const base = food.macroFromRef(ref, g);
          item.kcal = base.kcal; item.protein = base.protein; item.fat = base.fat;
          item.carb = base.carbs; item.carbs = base.carbs;
          item.note = '与本地基准偏差过大，已改用基准值';
        }
      }
    } else {
      // 数值不可信：只留名字，不编数字
      item.kcal = 0;
      item.protein = null; item.fat = null; item.carb = null; item.carbs = null;
      item.macroOk = false;
      item.source = 'llm';
      item.label = LABEL.llm;
      item.labelKey = 'estimate';
      item.needConfirm = true;
      item.confidence = Math.max(0.3, Math.min(0.7, Number(item.confidence) || 0.4));
      item.portion = String(src.portion || '');
      item.note = row
        ? ('数值不可用（' + check.why + '），填个克数就出来了')
        : ('AI 没给出可用估算' + (llmErr ? '（' + llmErr + '）' : '') + '，填克数就行');
    }

    // 品牌「仅热量」兜底：LLM 也没成，但有品牌 kcal，就用品牌热量，缺的宏量留空
    if (!item.macroOk && p.partial && p.partial.partialBrand && Number(p.partial.partialBrand.kcal) > 0) {
      const pb = p.partial.partialBrand;
      item.name = p.partial.name;
      item.grams = pb.grams;
      item.kcal = pb.kcal;
      item.portion = pb.portion;
      item.protein = null; item.fat = null; item.carb = null; item.carbs = null;
      item.macroOk = false;
      item.source = 'brand';
      item.label = LABEL.brand;
      item.labelKey = 'brand';
      item.brand = pb.brand;
      item.needConfirm = true;
      item.note = '品牌未公开' + pb.missing.join('/') + '，只给热量';
    }
    out.push(item);
  });

  // 视觉检出但置信 0.6-0.85：标待确认
  out.forEach(it => {
    if (it.confidence >= 0.6 && it.confidence < 0.85 && !it.needConfirm) it.needConfirm = true;
  });

  if (visionNote) out.forEach(it => { if (!it.note) it.note = visionNote; });

  // 返回数组本体（按规范），错误信息挂在数组上，页面用 .error / .empty 读
  const res = out;
  res.error = out.length ? '' : (visionFailed || '');
  res.empty = !out.length;
  return res;
}

/* ---------------- 本地重算（改克数/改份数，不发请求） ---------------- */

function recalc(item, grams) {
  const g = Math.max(0, Math.round(Number(grams) || 0));
  const next = Object.assign({}, item);
  if (!g) return next;
  if (item.source === 'brand' && Number(item.servingG) > 0) {
    const ratio = g / Number(item.servingG);
    const d = brandData.DISHES.filter(x => x.name === item.name)[0];
    if (d && hasAllMacro(d)) {
      next.grams = g;
      next.kcal = Math.round(Number(d.kcal) * ratio);
      next.protein = r1(Number(d.protein) * ratio);
      next.fat = r1(Number(d.fat) * ratio);
      next.carb = r1(Number(d.carb) * ratio);
      next.carbs = next.carb;
      next.macroOk = true;
      next.portion = d.serving + ' ≈ ' + g + 'g';
      return next;
    }
  }
  // 本地基准或仅有每份值：按每 100g 基准缩放；没有基准就按原值等比缩放
  const ref = food.refOf(item.name);
  if (ref) {
    const m = food.macroFromRef(ref, g);
    next.grams = g; next.kcal = m.kcal;
    next.protein = m.protein; next.fat = m.fat;
    next.carb = m.carbs; next.carbs = m.carbs;
    next.macroOk = true;
    next.portion = g + 'g';
    return next;
  }
  const oldG = Number(item.grams) || 0;
  const ratio = oldG > 0 ? g / oldG : 1;
  next.grams = g;
  next.kcal = Math.round((Number(item.kcal) || 0) * ratio);
  if (item.macroOk) {
    next.protein = r1((Number(item.protein) || 0) * ratio);
    next.fat = r1((Number(item.fat) || 0) * ratio);
    next.carb = r1((Number(item.carb != null ? item.carb : item.carbs) || 0) * ratio);
    next.carbs = next.carb;
  }
  next.portion = g + 'g';
  return next;
}

// 选择候选（needConfirm 弹层点选后调用，纯本地）
function pickCandidate(item, idx) {
  const c = (item && item.candidates || [])[idx];
  if (!c) return item;
  const d = brandData.DISHES.filter(x => x.name === c.name && x.brand === c.brand)[0];
  if (!d) return item;
  return fromBrand(d, { k: item.k, name: d.name, confidence: 0.95 });
}

module.exports = {
  resolveItems, recalc, pickCandidate,
  validateRow, matchBrand, LABEL
};
