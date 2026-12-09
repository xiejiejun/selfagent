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
const imgprep = require('./imgprep');

const LABEL = { brand: '品牌参考', local: '计算值', param: '参数估算', llm: '估算' };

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

  // 2) 包含：只认「用户说的是这道菜的简称」，不是「菜名里恰好含这个词」
  //    「板烧」→ 板烧鸡腿堡（前缀），「鸡腿堡」→ 麦辣鸡腿堡（后缀中心词）
  //    但「鸡腿」不能被任何「*鸡腿堡*」命中——那是普通食材，归食物库
  const hits = [];
  brandData.DISHES.forEach(d => {
    const keys = [d.name].concat(d.aliases || []);
    const hit = keys.some(k => {
      const kk = alias.normalize(k);
      if (!kk || !n) return false;
      if (kk === n) return true;                                   // 整串相等
      if (kk.indexOf(n) === 0) {                                   // 菜名以查询词开头（简称/前缀）
        // 但「烤鸡腿」不能命中「烤鸡腿堡」：查询词只覆盖到主料、后面紧跟一层外壳（堡/卷/饼/饭），
        // 说明用户说的是主料本身，不是那道夹了碳水的成品
        const rest = kk.slice(n.length);
        const wrap = ['堡', '汉堡', '卷', '饼', '饭', '面', '桶', '套餐', '盒'];
        if (!wrap.some(w => rest.indexOf(w) === 0)) return true;
      }
      if (n.length >= 3 && kk.length > n.length && kk.lastIndexOf(n) === kk.length - n.length) return true; // 查询词是菜名结尾（鸡腿堡）
      if (n.length > kk.length && n.indexOf(kk) >= 0) return true;  // 用户输入更长，含完整菜名
      return false;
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
  // 名字写明高脂部位（牛腩/五花/肘子），库里却只配到同族瘦肉（脂肪 <12g/100g）→
  // 不拿瘦的压肥的，交给第 2.5 层按脂肪等级算
  if (ref.from !== 'cache' && nutrition.fatOfName(raw) === 'high' && Number(ref.f) < 12) return null;
  // 带做法的菜（「红烧牛肉」）不拿主料基准压——refOf 已经排除了这种情况
  const entry = nutrition.byName(ref.name);
  let grams = gramsFor(input, entry, ref);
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

/**
 * 一份到底多少克：显式克数 > 容器比（占盘面积 × 盘型）> 件数（14 个）> 锚点
 * 容器比来自 VLM 的 container + containerRatio，比 6 档锚点细一档。
 */
function gramsFor(input, entry, ref) {
  const g0 = Math.round(Number(input && input.grams) || 0);
  if (g0 > 0) return Math.min(2000, Math.max(1, g0));
  const cg = nutrition.containerGrams(input && input.container, input && input.containerRatio);
  if (cg > 0) return cg;
  if (!entry) return Math.round(Number(ref && ref.grams) || 100);
  const pt = inferPortion(input && input.portion, input && input.portionType);
  return nutrition.portionGrams(entry, input && input.portion, pt);
}

/* ---------------- 第 2.5 层：类别 × 脂肪等级 × 烹饪 参数表 ---------------- */

const FAT_CN = { low: '低脂', mid: '中脂', high: '高脂' };

function fromParam(input) {
  if (!flags.on('paramLib')) return null;
  const name = String((input && input.name) || '').trim();
  if (!name) return null;
  const klass = nutrition.classify(name, input);
  // 只有「成品菜」兜底、又没有任何份量线索时，留给第 4 层（模型能给更贴这张图的数）
  const weak = klass.category === 'dish' && !String((input && input.category) || '');
  if (weak && !input.grams && !input.containerRatio) return null;

  const p = nutrition.paramOf(klass.category, klass.fatLevel, klass.cookMethod);
  if (!p || !(p.kcal > 0)) return null;
  const grams = gramsFor(input, { cat: klass.category, name }, null);
  if (!(grams > 0)) return null;

  const item = baseItem(name, input);
  item.grams = grams;
  item.basePortion = String((input && input.portion) || nutrition.CONTAINER_CN[input.container] || '');
  item.portion = (item.basePortion ? item.basePortion + ' ≈ ' : '') + grams + 'g';
  const k = grams / 100;
  item.kcal = Math.round(p.kcal * k);
  item.protein = r1(p.protein * k);
  item.fat = r1(p.fat * k);
  item.carb = r1(p.carbs * k);
  item.carbs = item.carb;
  item.macroOk = true;
  item.source = 'param';
  item.label = LABEL.param;
  item.labelKey = 'param';
  item.needConfirm = true;
  item.klass = { category: p.category, fatLevel: p.fatLevel, cookMethod: p.cookMethod, cookFactor: p.cf };
  item.note = '按「' + (nutrition.CAT[p.category] || '菜') + ' · ' + (FAT_CN[p.fatLevel] || '') + ' · ' +
    (nutrition.COOK_CN[p.cookMethod] || '') + '」估算，改克数更准';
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

// 预检结果缓存：通了记 30 分钟（同一网络没必要每次拍照都测）；
// 没通只记 45 秒——用户换个 Wi-Fi 或关掉代理后应该很快能自己恢复，不能被旧结论摁住。
let _probeCache = { at: 0, ok: false, why: '' };
const PROBE_TTL_OK = 30 * 60 * 1000;
const PROBE_TTL_BAD = 45 * 1000;

async function probeClient() {
  const now = Date.now();
  if (_probeCache.at) {
    const ttl = _probeCache.ok ? PROBE_TTL_OK : PROBE_TTL_BAD;
    if (now - _probeCache.at < ttl) return _probeCache;
  }
  const p = await ai.probe(3000);
  _probeCache = { at: now, ok: !!p.ok, why: p.why || '' };
  return _probeCache;
}

// 测试用：清掉预检缓存
function resetProbe() { _probeCache = { at: 0, ok: false, why: '' }; }

// 直连返回的文本可能带 ```json 包裹或前后废话，按「第一个 { 到最后一个 }」硬切
function extractJson(text) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { return null; }
}

// 客户端直连视觉：省掉「上传云存储 → 云函数下载」两跳，超时 12 秒。
// 只在用户配了自定义 API 时启用；失败（模型不支持图/格式异常）再退回云函数。
const LOCAL_VISION_PROMPT = [
  '你在看一张饮食照片。只做一件事：把画面里看得见的每一样食物描述成可查营养表的结构化字段。',
  '只输出 JSON，不要解释、不要代码块：',
  '{"isFood":true,"items":[{"name":"牛腩","alternatives":["炖牛肉"],"category":"protein","fatLevel":"high","cookMethod":"braise","container":"plate","containerRatio":0.5,"portionHint":"约半盘","confidence":0.85}],"note":""}',
  '规则：',
  '1. 主料、配菜、肉、调味料各算一项，最多 6 样；不要写复合名（别写「牛肉面」，拆成「面条」「牛肉」「红油辣子」）。',
  '2. name 用通用名，不超过 10 个字，不带括号备注；alternatives 给 0-3 个同义叫法，每个不超过 8 个字。',
  '3. category 取 protein/staple/veg/fruit/dairy/fat/snack/dish/drink 之一。',
  '4. fatLevel 取 low/mid/high：五花牛腩培根炸物 high，鸡胸鱼肉豆腐 low。',
  '5. cookMethod 取 raw/steam/boil/stirfry/braise/fried/grill/mix。',
  '6. container 取 plate/bowl/box/cup/hand/spoon；containerRatio 是食物占容器可见面积比，0-1，估不准给 0。',
  '7. portionHint 只写参照物（一掌心/一拳/一碗/一碟/一个），不知道就留空。',
  '8. confidence 0-1：看清给 0.85 以上，拿不准 0.5-0.75。',
  '9. 【绝对禁止】不要输出热量、卡路里、蛋白质、脂肪、碳水、克数，营养由客户端另算。',
  '10. 画面不是食物 → {"isFood":false,"items":[]}。'
].join('\n');

function readBase64(path) {
  return new Promise((resolve, reject) => {
    try {
      wx.getFileSystemManager().readFile({
        filePath: path,
        encoding: 'base64',
        success: r => resolve(r && r.data ? r.data : ''),
        fail: e => reject(new Error((e && e.errMsg) || '读取失败'))
      });
    } catch (e) { reject(e); }
  });
}

// 直连只用 12 秒：给模型一个够用的窗口，失败就让云函数兜底，两条加起来也不到 30 秒。
// 图片先缩到 768：base64 体积再减一半，上传/首字节等待都短，识别质量对这种「数菜」够用。
const LOCAL_VISION_MAX_SIDE = 768;
const LOCAL_VISION_TIMEOUT = 12000;

function callVisionLocal(path) {
  if (!ai.usingCustom()) return Promise.resolve({ ok: false, code: 'nocfg', error: '未配置直连' });
  return imgprep.shrink(path, { maxSide: LOCAL_VISION_MAX_SIDE, quality: 45 })
    .then(small => readBase64(small || path)).then(b64 => {
      if (!b64) return { ok: false, code: 'read', error: '图片读取失败' };
      return ai.ask({
        messages: [{
          role: 'user',
          content: [
            { type: 'text', text: LOCAL_VISION_PROMPT },
            { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + b64 } }
          ]
        }],
        max_tokens: 420,
        temperature: 0.1,
        timeout: LOCAL_VISION_TIMEOUT
      });
    }).then(res => {
    if (!res || !res.ok) return { ok: false, code: 'fail', error: (res && res.error) || '直连识别失败' };
    const j = extractJson(res.text || '');
    if (!j) return { ok: false, code: 'format', error: '直连返回格式异常' };
    if (j.isFood === false) return { ok: false, code: 'notfood', error: '没认出食物' };
    return { ok: true, items: j.items || [], via: 'client' };
  }).catch(e => ({ ok: false, code: 'fail', error: (e && e.message) || '直连失败' }));
}

// 云端/直连返回的行统一裁剪成白名单字段（直连不经过云函数的 sanitizeList）
function mapVisionRows(arr) {
  return (arr || []).filter(x => x && x.name).slice(0, 6).map(x => ({
    name: String(x.name).replace(/\s+/g, '').slice(0, 20),
    confidence: x.confidence == null ? 0.7 : Number(x.confidence),
    portionType: String(x.portionType || ''),
    portion: String(x.portionHint || x.portion || '').slice(0, 12),
    alternatives: (Array.isArray(x.alternatives) ? x.alternatives : [])
      .filter(a => a && String(a) !== String(x.name)).slice(0, 3)
      .map(a => String(a).replace(/\s+/g, '').slice(0, 10)),
    category: String(x.category || '').toLowerCase(),
    fatLevel: String(x.fatLevel || '').toLowerCase(),
    cookMethod: String(x.cookMethod || '').toLowerCase(),
    container: String(x.container || '').toLowerCase(),
    containerRatio: Math.max(0, Math.min(1, Number(x.containerRatio) || 0))
  })).filter(x => !(x.confidence < 0.6));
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

// 第 4 层返回两种格式：新格式给 per100（每 100g），旧格式给这份总量。
// 这里统一折成「这一份的 p/f/c/kcal」，并校验 per100 的自洽性。
function normalizeRow(r, src) {
  if (!r) return { row: null, bad: '' };
  if (!r.per100) return { row: Object.assign({}, r), bad: '' };
  const g = Number(r.grams) || Number(src && src.grams) || 0;
  const q = r.per100 || {};
  const p = Number(q.protein) || 0;
  const f = Number(q.fat) || 0;
  const c = Number(q.carbs != null ? q.carbs : q.carb) || 0;
  const k = Number(q.kcal) || 0;
  if (!(g > 0)) return { row: null, bad: '没给克数' };
  if (!(k > 0)) return { row: null, bad: '没给每100g热量' };
  if (k > 900) return { row: null, bad: '每100g 热量超 900' };
  if (p + f + c > 100.5) return { row: null, bad: '每100g 宏量合计超过 100' };
  const dev = Math.abs((4 * p + 9 * f + 4 * c) - k) / k;
  if (dev > 0.15) return { row: null, bad: '每100g 4P+9F+4C 与热量差 ' + Math.round(dev * 100) + '%' };
  const kk = g / 100;
  const row = {
    name: r.name || '',
    grams: Math.round(g),
    kcal: Math.round(k * kk),
    protein: p * kk,
    fat: f * kk,
    carbs: c * kk,
    portion: r.portion || '',
    confidence: r.confidence,
    per100: { protein: p, fat: f, carbs: c, kcal: k },
    range: r.range || null,
    basis: String(r.basis || '').slice(0, 20)
  };
  return { row, bad: '' };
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
 * @param {{image?:string, hash?:string, onPartial?:function}} [opts] 传 image 时先走 VLM 检出；
 *        onPartial(head) 在本地三层跑完后先回调一版（未命中项为 loading 占位）
 * @returns {Promise<Array>} 统一结构
 */
async function resolveItems(items, opts = {}) {
  const input = (items || []).filter(x => x && String(x.name || '').trim());
  let list = input.map(x => Object.assign({}, x));

  // 第 3 层前置：有照片且本地没给食材 → 先检出名字
  let visionNote = '';
  let visionFailed = '';
  if ((!list.length) && opts && opts.image) {
    if (flags.on('visionDetect')) {
      let r = null;
      // 配了自定义 API 就走客户端直连：少两跳（上传云存储、云函数下载），超时可给到 45 秒。
      // 没配、模型不支持图片、返回格式异常，再退回云函数（云端 key + 云端缓存）。
      // 先花 3 秒确认「手机能不能连上这个域名」：连不上就别再拿 12 秒去试，
      // 直接让云函数（云端出口、免域名白名单）接活。
      if (ai.usingCustom()) {
        const p = await probeClient();
        if (p.ok) {
          r = await callVisionLocal(opts.image);
          if (r.via === 'client') visionNote = '客户端直连识别';
        } else {
          visionFailed = '你的 AI 域名连不上（手机网络到它连接超时）';
        }
      }
      if (!r || !r.ok) {
        let fileID = '';
        try { fileID = await uploadImage(opts.image); } catch (e) { visionFailed = '上传失败'; }
        if (fileID) {
          const c = await callVision(fileID);
          dropFile(fileID);   // 识别完立刻删，别让图片在云存储里越堆越多
          if (c && (c.ok || !r || r.via !== 'client')) r = c;
        }
      }
      if (r && r.ok) {
        list = mapVisionRows(r.items);
        if (r.cached) visionNote = '同一张照片用过缓存';
      } else if (r) {
        visionFailed = r.code === 'quota' ? '今天的识别次数用完了'
          : r.code === 'notfood' ? '没认出食物'
          : (r.error || '识别失败');
      }
    } else {
      visionFailed = '视觉识别已关闭';
    }
  }

  const out = [];
  const pending = [];   // 前三层没解决的，进第 4 层

  // 名字 + 模型给的备选名（牛腩 / 炖牛肉 / 牛肉块）：查库依次试，命中就停
  const nameList = (src) => uniq(
    [String((src && src.name) || '').trim()]
      .concat(((src && src.alternatives) || []).map(x => String(x || '').trim()))
      .filter(Boolean)
  ).slice(0, 4);

  list.forEach(src => {
    const names = nameList(src);
    // 这一项用户是不是自己说了克数/容器：说了就不拿历史习惯去覆盖他
    const explicit = Number(src.grams) > 0 || Number(src.containerRatio) > 0;
    const push = (it) => { if (it) it._explicit = explicit; out.push(it); };
    // 第 1 层：品牌
    let b = null;
    let brandHit = '';
    for (let i = 0; i < names.length; i++) {
      const r = matchBrand(names[i]);
      if (r) { b = r; brandHit = names[i]; break; }
    }
    if (b && b.dish) {
      const it = fromBrand(b.dish, Object.assign({}, src, { name: brandHit || src.name }));
      if (it.macroOk) { it.matchedAs = brandHit; it._explicit = explicit; out.push(it); return; }
      // 品牌命中但缺宏量 → 记下仅热量，继续降级
      pending.push({ src, partial: it });
      return;
    }
    if (b && b.candidates && b.candidates.length > 1 && flags.on('needConfirm')) {
      const cand = pushCandidateItem(src, b.candidates); cand._explicit = explicit; out.push(cand);
      return;
    }
    // 第 2 层：本地食材库
    for (let i = 0; i < names.length; i++) {
      const l = fromLocal(Object.assign({}, src, { name: names[i] }));
      if (l) { l.matchedAs = names[i]; l._explicit = explicit; out.push(l); return; }
    }
    // 第 2.5 层：参数表（类别 × 脂肪 × 烹饪），覆盖「库里没有但能归类」的主力长尾
    const p = fromParam(src);
    if (p) { p._explicit = explicit; out.push(p); return; }
    pending.push({ src, partial: null });
  });

  // 骨架先行：本地三层已定的项先给出去（毫秒级），没定的项给占位行，
  // 第 4 层回来后再整批替换。页面拿 onPartial 就能先出首屏。
  if (typeof opts.onPartial === 'function') {
    try {
      const head = out.slice();
      pending.forEach(p => {
        head.push({
          name: p.partial && p.partial.name ? p.partial.name : String(p.src.name || ''),
          kcal: 0, protein: null, fat: null, carb: null, carbs: null, macroOk: false,
          grams: 0, basePortion: String(p.src.portion || ''),
          source: 'pending', label: 'AI 估算中', labelKey: 'pending',
          loading: true, needConfirm: false, confidence: 0,
          alternatives: (p.src.alternatives || []).slice(0, 3)
        });
      });
      opts.onPartial(head);
    } catch (e) {}
  }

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
    // 模型只回 per100 时必须先有克数：显式克数 > 容器比 > 100g 默认
    const sg = Object.assign({}, src);
    if (!(Number(sg.grams) > 0)) sg.grams = gramsFor(src, null, null);
    const rawRow = rows ? rows.filter(r => Number(r && r.i) === i)[0] : null;
    const norm = normalizeRow(rawRow, sg);
    const row = norm.row;
    const item = baseItem(src.name, src);
    item.grams = Math.round(Number(sg.grams) || 0);
    item.basePortion = String(src.portion || '');

    // 品牌项已经有官方热量，就不许用模型估的热量盖掉它（只可能缺宏量）
    const brandOnly = !!(p.partial && p.partial.partialBrand);
    const check = (row && !brandOnly) ? reconcileRow(row) : { ok: false, why: (norm.bad || (rawRow ? '品牌热量优先' : 'AI 没返回这一项')) };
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
      item.range = row.range || null;
      item.basis = row.basis || '';
      item.note = check.fixed ? '热量按宏量折算（模型给的数对不上），份量可自己改' : 'AI 估算，仅供参考';
      // 估算通过就沉淀进缓存：下次同名直接出数，不用再问模型
      if (row.per100 && row.per100.kcal > 0) {
        food.cachePut(src.name, { protein: row.per100.protein, fat: row.per100.fat, carbs: row.per100.carbs, kcal: row.per100.kcal });
      }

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
        : (norm.bad ? ('这一项没算出来（' + norm.bad + '），填克数就行')
          : ('AI 没给出可用估算' + (llmErr ? '（' + llmErr + '）' : '') + '，填克数就行'));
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

  // 出口统一收口：① 记下「一份」的锚点克数（份量选择器按它分三档）
  //               ② 用户对这项有 ≥3 次历史克数、这次又没给克数/容器线索 → 换成他的习惯值
  out.forEach(it => {
    const explicit = !!it._explicit;
    delete it._explicit;
    const anchor = Math.round(Number(it.grams) || 0);
    it.anchorG = anchor;
    if (!(anchor > 0) || it.loading) return;
    if (explicit) return;
    const habit = food.gramHabit(it.name) || food.gramHabit(it.matchedAs || '');
    if (!(habit > 0) || Math.abs(habit - anchor) < 8) return;
    const m = food.macroAt(it.name, habit, it);
    it.grams = habit;
    it.kcal = m.kcal;
    it.protein = m.protein; it.fat = m.fat; it.carb = m.carbs; it.carbs = m.carbs;
    it.macroOk = true;
    it.portion = (String(it.basePortion || '').replace(/\s*≈.*$/, '') || '1 份') + ' ≈ ' + habit + 'g';
    it.habitG = true;
    it.note = '';   // 行内已有「习惯」标 + 三档，别再重复一句话
  });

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
  validateRow, matchBrand, LABEL, __resetProbe: resetProbe
};
