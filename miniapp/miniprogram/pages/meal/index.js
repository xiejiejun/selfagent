const food = require('../../libs/food');
const imgprep = require('../../libs/imgprep');
const actions = require('../../libs/actions');
const store = require('../../libs/store/index');
const ai = require('../../libs/ai');
const engine = require('../../libs/engine/index');
const router = require('../../libs/nutrition-router');
const flags = require('../../libs/flags');

const CACHE_KEY = 'selfagent_meal_cache_v1';
const CACHE_DAYS = 30;

// 路由结果的展示字段：把 source/label 翻成 UI 用的 tag / est / low，老字段保持兼容
function decorate(it, i) {
  const o = Object.assign({}, it);
  o.k = it.k || ('r' + Date.now() + '_' + i);
  o.carbs = it.carb != null ? it.carb : it.carbs;
  // 候选行还没定价，不显示 0；没有宏量的行也不显示 P/F/C
  o.macroOk = it.macroOk !== false && !(it.candidates && it.candidates.length) && Number(it.kcal) > 0;
  o.est = it.labelKey === 'estimate';
  o.low = !!it.needConfirm && !o.est && !(it.candidates && it.candidates.length);
  o.needsChoice = !!(it.candidates && it.candidates.length);
  o.candHint = o.needsChoice ? ('多家候选 · 点选（' + it.candidates.length + '）') : '';
  o.tag = it.label || '';
  o.tagKey = it.labelKey || '';
  o.chips = !!it.chips;
  // 份量三档：锚点「一份」克数 → ½ / 1× / 1.5×，当前克数落在哪档就亮哪档
  const a = Math.round(Number(it.anchorG) || 0);
  o.anchorG = a;
  o.halfG = a ? Math.max(1, Math.round(a * 0.5)) : 0;
  o.plusG = a ? Math.round(a * 1.5) : 0;
  const g0 = Math.round(Number(it.grams) || 0);
  let f = 1;
  if (a && g0) {
    if (Math.abs(g0 - a * 0.5) / a < 0.15) f = 0.5;
    else if (Math.abs(g0 - a * 1.5) / a < 0.2) f = 1.5;
  }
  o.factor = f;
  o.loading = !!it.loading;
  o.altNames = (!o.loading && (o.est || o.low)) ? (it.alternatives || []).slice(0, 3) : [];
  // 下面已有「不是它？」的备选可点，就别再叠一个「待确认」标签占位置
  o.showWarn = o.low && !o.altNames.length;
  o.portion = it.portion || (it.grams ? it.grams + 'g' : '');
  if (it.needConfirm && it.grams && !o.range) {
    o.range = Math.round(it.grams * 0.8) + '~' + Math.round(it.grams * 1.4) + 'g';
  }
  return o;
}

function extractJson(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

// AI 返回 JSON 数组（可能裹在代码块/说明里）
function extractArr(text) {
  const s = String(text || '');
  const a = s.indexOf('[');
  const b = s.lastIndexOf(']');
  if (a < 0 || b <= a) return null;
  try { const v = JSON.parse(s.slice(a, b + 1)); return Array.isArray(v) ? v : null; } catch (e) { return null; }
}

function readCache() {
  try { const v = wx.getStorageSync(CACHE_KEY); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
}
function writeCache(map) {
  try {
    const keys = Object.keys(map);
    if (keys.length > 20) keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0)).slice(0, keys.length - 20).forEach(k => { delete map[k]; });
    wx.setStorageSync(CACHE_KEY, map);
  } catch (e) {}
}

function nowMeal() {
  const h = new Date().getHours();
  if (h < 10) return '早餐';
  if (h < 15) return '午餐';
  if (h < 21) return '晚餐';
  return '加餐';
}

Page({
  data: {
    date: '',
    whenTime: '',
    whenDateText: '',
    whenChips: [],
    todayKey: '',
    img: '',
    busy: false,
    hint: '',
    err: '',
    tip: '',
    saved: false,
    hist: [],
    histKcal: 0,
    mode: 'text',           // text | photo（有照片直接进 photo）
    hasShot: false,
    channel: '',
    meals: ['早餐', '午餐', '晚餐', '加餐'],
    meal: '午餐',
    items: [],
    totalKcal: 0,
    totalP: 0,
    totalF: 0,
    totalC: 0,
    conf: '',
    lowConf: false,
    hasEst: false,
    editIdx: -1,
    addOpen: false,
    addText: '',
    textInput: '',
    textBusy: false,
    camGhosts: [{ key: 'cam', label: '拍照' }],
    keep: false,
    gramIdx: -1,
    gramText: ''
  },

  // 今日已记：这张页不能只有一句话 + 按钮，至少把今天吃过的列出来
  refreshHistory(date) {
    let list = [], sum = 0;
    try {
      const logs = store.getLogs() || [];
      list = logs.filter(l => l && l.kind === 'meal' && (!date || l.date === date)).map(l => {
        const m = l.meta || l || {};
        const k = Number(m.totalKcal) || Number(l.kcal) || 0;
        sum += k;
        return { id: l.id || l.time, meal: String(m.meal || l.meal || '一餐'), kcal: k, t: engine.fmtTime(l.time) };
      });
    } catch (e) {}
    this.setData({ hist: list, histKcal: sum });
  },

  onLoad(q) {
    const date = (q && q.date) || engine.dayKey();
    this._dayAtOpen = engine.dayKey();
    this.refreshHistory(date);
    const st = store.getSettings() || {};
    const c = ai.cfg();
    const src = q && q.src ? decodeURIComponent(q.src) : '';
    this._prepped = !!(q && String(q.prepped || '') === '1');   // 上游已压过，别再压一次
    this.setData({
      date,
      todayKey: engine.dayKey(),
      whenDateText: date.slice(5),
      whenChips: this.dayChips(date),
      meal: nowMeal(),
      keep: !!st.mealKeep,
      mode: src || q.mode === 'photo' ? 'photo' : 'text',
      img: src,
      hasShot: !!src,
      channel: ai.usingCustom()
        ? ('直连 ' + String(c.baseUrl || '').replace(/^https?:\/\//, ''))
        : '云端 aiProxy'
    });
    if (src) this.recognize(src);
  },

  // 任何来源（相机/相册/重试）都先过长边 1280 的预处理，否则相册原图会让视觉超时。
  // 相册在上游（cam 页）已经压过时带 prepped=1，这里不压第二次，避免画质二次损失。
  recognize(path) {
    this._t0 = Date.now();
    this.setData({ busy: true, hint: '压缩图片…' });
    const go = (p) => {
      this.shotPath = p || path;
      this.detect(this.shotPath);
    };
    if (this._prepped) { go(path); return; }
    imgprep.shrink(path).then(p => go(p || path)).catch(() => go(path));
  },

  // 第 3 层：视觉只出名字，营养回四层路由算。开关关掉就退回老流程（模型直出营养）
  detect(path) {
    if (!flags.on('visionDetect')) { this.toBase64(path); return; }
    this.md5Of(path, (hash) => {
      const cache = flags.on('visionCache') ? readCache() : {};
      const hit = hash ? cache[hash] : null;
      if (hit && hit.items && hit.items.length && Date.now() - (hit.at || 0) < CACHE_DAYS * 864e5) {
        this._hash = hash;
        this.renderFromRouter(hit.items, { cached: true });
        return;
      }
      this.setData({ hint: '识别食物…' });
      const onPartial = (head) => { if (!this._partialDone) this.renderFromRouter(head, { partial: true }); };
      this._partialDone = false;
      router.resolveItems([], { image: path, onPartial }).then(list => {
        this._partialDone = true;
        if (!list.length) {
          const err = String(list.error || '');
          // 次数用完是用户侧的硬限制，不再偷偷换通道
          if (/次数用完/.test(err)) { this.fail(err); return; }
          // 直连/云端都明确说「画面里没食物」：别再用整图做整体估算瞎猜
          if (/没认出食物/.test(err)) { this.fail('没认出食物，试试对准整盘菜拍'); return; }
          // 到这里说明「直连 + 云函数」都没拿到结果。整体估算走的是同一个不可达的端点，
          // 再等 45 秒只会把 25 秒的失败拖成 45 秒，所以直接给可操作的提示。
          this.fail(err);
        }
        if (hash && flags.on('visionCache')) {
          const c = readCache();
          c[hash] = { at: Date.now(), items: list.map(x => Object.assign({}, x, { chips: false })) };
          writeCache(c);
        }
        this._hash = hash;
        this.renderFromRouter(list, { cached: false });
      }).catch(e => this.fail('识别失败：' + ((e && e.errMsg) || e)));
    });
  },

  renderFromRouter(list, meta) {
    const items = (list || []).map((x, i) => decorate(x, i));
    // 骨架先行的中间态：本地命中的先出，未命中的行显示「AI 估算中」，不写预测快照
    if (meta && meta.partial) { this.render(items, { meal: this.data.meal }, false, false); return; }
    // 预测快照：保存时拿来和用户最后用的克数对比（只用于统计错配，不自动改数）
    this._predicted = { items: (list || []).map(x => ({ name: x.name, grams: Number(x.grams) || 0, kcal: Number(x.kcal) || 0 })) };
    this.render(items, { meal: this.data.meal }, !!(meta && meta.cached), false);
  },

  toBase64(path) {
    this.setData({ hint: '读取图片…' });
    wx.getFileSystemManager().readFile({
      filePath: path,
      encoding: 'base64',
      success: (r) => {
        this.md5Of(path, (hash) => {
          const cache = readCache();
          if (hash && cache[hash] && cache[hash].json && Date.now() - (cache[hash].at || 0) < 7 * 864e5) {
            this._hash = hash;
            this.apply(cache[hash].json, true);
            return;
          }
          this._hash = hash;
          this.setData({ hint: 'AI 看图中…' });
          this.callAI('data:image/jpeg;base64,' + r.data, hash);
        });
      },
      fail: (e) => this.fail('图片读取失败：' + (e.errMsg || ''))
    });
  },

  // 跨天回前台：还停在「今天」就把日期推到新的一天，别让这一餐记到昨天去。
  // 带 q.date 进来（给某天补记）或用户自己选过日期时不动。
  onShow() {
    const now = engine.dayKey();
    const was = this._dayAtOpen;
    this._dayAtOpen = now;
    if (!was || was === now) return;
    if (!this.data.date || this.data.date !== was) return;
    this.setData({
      date: now,
      todayKey: now,
      whenDateText: now.slice(5),
      whenChips: this.dayChips(now)
    });
    this.refreshHistory(now);
    this.setData({ meal: nowMeal() });
  },

  // 同图 hash 缓存：同一张照片不重复分析
  md5Of(path, cb) {
    const done = r => cb((r && r.digest) || '');
    try {
      const fs = wx.getFileSystemManager();
      if (fs && typeof fs.getFileInfo === 'function') {
        fs.getFileInfo({ filePath: path, digestAlgorithm: 'md5', success: done, fail: () => cb('') });
        return;
      }
      if (typeof wx.getFileInfo === 'function') {
        wx.getFileInfo({ filePath: path, digestAlgorithm: 'md5', success: done, fail: () => cb('') });
        return;
      }
      cb('');
    } catch (e) { cb(''); }
  },

  callAI(url, hash) {
    ai.ask({ messages: food.visionMessages(url, food.habitHint()), max_tokens: 900, temperature: 0.1 })
      .then(res => {
        if (!res.ok) { this.fail(res.error || 'AI 调用失败'); return; }
        const j = extractJson(res.text || '');
        if (!j) { this.fail('AI 返回格式异常，换个角度再拍，或用文字记'); return; }
        if (j.isFood === false) {
          this.setData({ busy: false, hint: '', err: '没认出食物，试试对准整盘拍', tip: '也可以直接打字：米饭一碗、鸡胸100g' });
          return;
        }
        if (hash) {
          const cache = readCache();
          cache[hash] = { at: Date.now(), json: j };
          writeCache(cache);
        }
        this.apply(j, false);
      })
      .catch(e => this.fail('AI 失败：' + ((e && e.errMsg) || e)));
  },

  apply(j, cached) {
    // 老流程（visionDetect 关闭时）：模型直出营养，标注一律按「估算」
    const raw = food.visionItems(j);
    const items = raw.map((x, i) => decorate(Object.assign({
      source: 'llm', label: '估算', labelKey: 'estimate', needConfirm: true
    }, x), i));
    if (!items.length) {
      this.setData({ busy: false, hint: '', err: '没认出食物，试试对准整盘拍', tip: '也可以直接打字：米饭一碗、鸡胸100g' });
      return;
    }
    this._modelOut = j;
    this._predicted = null;  // 老路径直接给营养，没有「预测克数」可对比
    // 三道校验没过 → 让模型自我修正一次，仍不过就留「待确认」
    if (raw.some(x => x.needFix)) {
      this.setData({ busy: true, hint: '数值对不上，让 AI 复核…' });
      ai.ask({ messages: food.fixMessages(raw), max_tokens: 800, temperature: 0.1 })
        .then(res => {
          const rows = (res && res.ok) ? extractArr(res.text) : null;
          const next = rows && rows.length ? food.applyFix(raw, rows) : raw;
          this.render(next.map((x, i) => decorate(Object.assign({
            source: 'llm', label: '估算', labelKey: 'estimate', needConfirm: true
          }, x), i)), j, cached, true);
        })
        .catch(() => this.render(items, j, cached, false));
      return;
    }
    this.render(items, j, cached, false);
  },

  render(items, j, cached, fixed) {
    const conf = this.confOf(items);
    const m = food.macroTotal(items);
    const chooseCount = items.filter(x => x.needsChoice).length;
    const estCount = items.filter(x => x.est).length;
    let tip = '';
    if (this._visionDown) { tip = '这次没认出具体食材，已改用整体估算'; this._visionDown = ''; }
    else if (cached) tip = '同一张照片用过缓存，没重复请求';
    else if (fixed) tip = '有两项数值对不上，已让 AI 复核一次';
    else if (chooseCount) tip = '有 ' + chooseCount + ' 项有多家候选，点一下选具体品牌';
    else if (estCount) tip = '标「估算」的项准确度较低，可点开改克数';
    this.setData({
      busy: false,
      hint: '',
      err: '',
      tip,
      items,
      lowConf: items.some(x => x.low),
      hasEst: items.some(x => x.est),
      macroPartial: items.some(x => x.macroOk === false),
      macroNone: items.length > 0 && items.every(x => x.macroOk === false),
      totalKcal: m.kcal,
      totalP: m.protein,
      totalF: m.fat,
      totalC: m.carbs,
      conf: conf.text,
      meal: String((j && j.meal) || '').slice(0, 6) || this.data.meal,
      editIdx: -1
    });
  },

  confOf(items) {
    const v = items.map(x => (x.confidence == null ? 1 : x.confidence));
    const avg = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 1;
    const n = avg >= 0.85 ? 3 : (avg >= 0.6 ? 2 : 1);
    return { avg, text: '●'.repeat(n) + '○'.repeat(3 - n) };
  },

  fail(msg) {
    let err = String(msg || '');
    let tip = '';
    if (/-118|ERR_CONNECTION_TIMED_OUT|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED/i.test(err)) {
      // 连接层就不通：跟「模型慢」是两种病，别给「再试一次」这种没用的建议
      err = '连不上 AI 服务器（手机到该域名连接超时）';
      tip = '换 Wi-Fi / 5G 再试；设置里的 API 地址要国内手机能直连的域名；也可以先打字记';
    } else if (/domain list|合法域名|url not in/i.test(err)) {
      err = '自定义 API 域名没加白名单，请求被拦截';
      tip = '把域名加进后台 request 合法域名；开发阶段可勾选「不校验合法域名」';
    } else if (/request:fail timeout|errMsg.*timeout|timed out|超时/i.test(err) && !/-504003|timed out after 3 seconds/i.test(err)) {
      err = 'AI 超时了（图太大或模型排队）';
      tip = '再试一次通常能过；还不行就先把图裁小一圈，或直接用文字记';
    } else if (/-504003|timed out after 3 seconds/i.test(err)) {
      err = '云端 aiProxy 3 秒超时';
      tip = '配好自定义 API，或把 aiProxy 超时改成 45 秒；也可以先用文字记';
    } else if (/401|403|invalid api key|unauthorized/i.test(err)) {
      err = 'API Key 被拒绝（401/403）';
      tip = '检查 Key 是否过期、模型名是否可用';
    }
    // 带上这次实际等了多久：一眼能分出「模型慢」还是「图太大」
    const sec = this._t0 ? ((Date.now() - this._t0) / 1000).toFixed(1) : '';
    if (sec) tip = (tip ? tip + '；' : '') + '本次耗时 ' + sec + ' 秒';
    this.setData({ busy: false, hint: '', err, tip, items: [], totalKcal: 0, totalP: 0, totalF: 0, totalC: 0, lowConf: false, hasEst: false });
  },

  retry() { if (this.shotPath || this.data.img) this.recognize(this.shotPath || this.data.img); },

  toCam() { wx.redirectTo({ url: '/pages/cam/index' }); },

  toText() { this.setData({ mode: 'text', err: '', tip: '', items: [], totalKcal: 0, totalP: 0, totalF: 0, totalC: 0 }); },

  pickMeal(e) {
    this.setData({ meal: e.currentTarget.dataset.m });
  },

  // 点条目 → 展开份量 chips + 改克数
  toggleItem(e) {
    const i = Number(e.currentTarget.dataset.i);
    const items = this.data.items.map((x, k) => Object.assign({}, x, { chips: k === i ? !x.chips : false }));
    this.setData({ items, editIdx: items[i] && items[i].chips ? i : -1 });
  },

  hintEdit() {
    if (!this.data.items.length) return;
    this.setData({ editIdx: 0, items: this.data.items.map((x, k) => Object.assign({}, x, { chips: k === 0 })) });
  },

  // 份量三档（½ / 1× / 1.5×）：点一下即定，不展开输入，不弹键盘
  pickPortion(e) {
    const i = Number(e.currentTarget.dataset.i);
    const f = Number(e.currentTarget.dataset.f);
    const items = this.data.items.slice();
    const it = items[i];
    if (!it || !(it.anchorG > 0) || !f) return;
    const grams = Math.max(1, Math.round(it.anchorG * f));
    const baseP = String(it.basePortion || '1 份').replace(/\s*≈\s*\d+\s*g.*$/, '');
    const r = router.recalc(it, grams);
    const next = decorate(Object.assign({}, it, {
      grams: r.grams || grams,
      kcal: r.kcal, protein: r.protein, fat: r.fat,
      carb: r.carb != null ? r.carb : r.carbs,
      carbs: r.carb != null ? r.carb : r.carbs,
      macroOk: true,
      portion: baseP + ' ≈ ' + grams + 'g',
      low: false, est: false, needConfirm: false, candidates: null,
      confidence: 1, habitG: false, note: '', factor: f
    }), i);
    next.k = it.k;
    next.factor = f;
    next.chips = false;
    items[i] = next;
    this.sync(items);
    if (wx.vibrateShort) { try { wx.vibrateShort({ type: 'light' }); } catch (err) {} }
  },

  // 低置信一指改：点模型给的备选名，当场换名字重算（下次同名直接命中库）
  pickAlt(e) {
    const i = Number(e.currentTarget.dataset.i);
    const name = String(e.currentTarget.dataset.a || '');
    const items = this.data.items.slice();
    const it = items[i];
    if (!it || !name || it.loading) return;
    const pending = decorate(Object.assign({}, it, { loading: true, altNames: [] }), i);
    pending.k = it.k;
    items[i] = pending;
    this.sync(items);
    router.resolveItems([{ name }]).then(list => {
      const got = (list || [])[0];
      const cur = this.data.items.slice();
      if (!got) {
        const back = decorate(Object.assign({}, it, { loading: false }), i);
        back.k = it.k;
        cur[i] = back;
        this.sync(cur);
        wx.showToast({ title: '「' + name + '」也没查到', icon: 'none' });
        return;
      }
      const next = decorate(Object.assign({}, got, { loading: false, habitG: false }), i);
      next.k = it.k;
      cur[i] = next;
      this.sync(cur);
      if (got.matchedAs) {
        wx.showToast({ title: '改成「' + got.name + '」', icon: 'none' });
      }
    }).catch(() => {
      const cur = this.data.items.slice();
      const back = decorate(Object.assign({}, it, { loading: false }), i);
      back.k = it.k;
      cur[i] = back;
      this.sync(cur);
    });
  },

  setFactor(e) {
    const i = Number(e.currentTarget.dataset.i);
    const f = Number(e.currentTarget.dataset.f);
    const items = this.data.items.slice();
    const it = items[i];
    if (!it) return;
    let next;
    if (it.source === 'brand' && Number(it.servingG) > 0) {
      next = decorate(router.recalc(it, Math.max(1, Math.round(Number(it.servingG) * f))), i);
    } else {
      const r = food.rescale(it, f);
      next = decorate(Object.assign({}, it, r, {
        source: it.source, label: it.label, labelKey: it.labelKey, servingG: it.servingG
      }), i);
    }
    next.k = it.k;
    next.chips = true;
    next.low = false;      // 用户手动选份量 = 已确认
    next.est = false;
    next.needConfirm = false;
    next.candidates = null;
    next.confidence = 1;
    items[i] = next;
    food.remember(next.name, next.portion);
    this.sync(items);
    this.setData({ editIdx: i });
  },

  // 歧义候选：弹出候选让用户点，绝不自动选
  chooseCandidate(e) {
    const i = Number(e.currentTarget.dataset.i);
    const it = this.data.items[i];
    if (!it || !it.candidates || !it.candidates.length) return;
    const names = it.candidates.slice(0, 6).map(c => c.brand + ' ' + c.name);
    wx.showActionSheet({
      itemList: names,
      success: (r) => {
        const picked = router.pickCandidate(it, r.tapIndex);
        if (!picked || picked === it) return;
        const items = this.data.items.slice();
        items[i] = decorate(Object.assign({}, picked, { k: it.k, chips: true }), i);
        this.sync(items);
        this.setData({ editIdx: i });
      }
    });
  },

  // 改克数：锚点换出的默认值永远可点按微调
  openGram(e) {
    const i = Number(e.currentTarget.dataset.i);
    const it = this.data.items[i];
    if (!it) return;
    this.setData({ gramIdx: i, gramText: String(it.grams || '') });
  },
  onGramInput(e) { this.setData({ gramText: e.detail.value }); },
  confirmGram() {
    const i = this.data.gramIdx;
    const items = this.data.items.slice();
    const it = items[i];
    if (i < 0 || !it) return;
    const g = Math.max(1, Math.round(Number(this.data.gramText) || 0));
    const m = router.recalc(it, g);
    const baseP = String(it.basePortion || it.portion || '1 份').replace(/\s*≈\s*\d+\s*g.*$/, '');
    items[i] = decorate(Object.assign({}, it, {
      grams: g,
      kcal: m.kcal,
      protein: m.protein,
      fat: m.fat,
      carb: m.carb != null ? m.carb : m.carbs,
      carbs: m.carb != null ? m.carb : m.carbs,
      macroOk: m.protein != null,
      portion: baseP + ' ≈ ' + g + 'g',
      low: false,
      est: false,
      needConfirm: false,
      candidates: null,
      chips: true
    }), i);
    food.remember(items[i].name, items[i].portion);
    this.sync(items);
    this.setData({ gramIdx: -1, gramText: '' });
  },
  cancelGram() { this.setData({ gramIdx: -1, gramText: '' }); },

  delItem(e) {
    const i = Number(e.currentTarget.dataset.i);
    const items = this.data.items.filter((x, k) => k !== i).map(x => Object.assign({}, x, { chips: false }));
    this.sync(items);
    this.setData({ editIdx: -1 });
  },

  toggleAdd() { this.setData({ addOpen: !this.data.addOpen, addText: '' }); },

  onAddInput(e) { this.setData({ addText: e.detail.value }); },

  addItem() {
    const t = String(this.data.addText || '').trim();
    if (!t) return;
    const parsed = food.parseText(t);
    if (!parsed.length) { wx.showToast({ title: '没看懂，写成「米饭一碗」试试', icon: 'none' }); return; }
    this.setData({ addOpen: false, addText: '', hint: '查营养…', busy: true });
    router.resolveItems(parsed).then(list => {
      const add = (list || []).map((x, i) => decorate(Object.assign({ k: 'a' + Date.now() + '_' + i }, x), i));
      const items = this.data.items.concat(add).slice(0, 12);
      this.sync(items);
      this.setData({ busy: false, hint: '' });
    }).catch(() => {
      this.setData({ busy: false, hint: '' });
      wx.showToast({ title: '没加上，重试一次', icon: 'none' });
    });
  },

  // 本地库没收录 / 只有克重没密度时：让 AI 按克重补热量，补完清掉「待确认」
  fillByAI() {
    const items = this.data.items || [];
    const need = items.filter(x => x.needAi).map(x => ({ k: x.k, name: x.name, grams: x.grams || 0, portion: x.portion || '' }));
    if (!need.length) return;
    this.setData({ textBusy: true, busy: true, hint: 'AI 估算营养…' });
    ai.ask({ messages: food.estimateMessages(need), max_tokens: 500, temperature: 0.1 })
      .then(res => {
        if (!res || !res.ok) {
          this.setData({ textBusy: false, busy: false, hint: '', tip: 'AI 估算没成功，可先点份量估，或添上克重再试' });
          return;
        }
        const rows = extractArr(res.text);
        if (!rows || !rows.length) {
          this.setData({ textBusy: false, busy: false, hint: '', tip: 'AI 返回的格式没看懂，可手动改份量' });
          return;
        }
        const next = food.applyEstimate(items, need, rows);
        this.sync(next);
        this.setData({
          conf: this.confOf(next).text,
          textBusy: false, busy: false, hint: '',
          tip: 'AI 按食物密度估的热量，可点一项改份量'
        });
      })
      .catch(e => {
        this.setData({ textBusy: false, busy: false, hint: '', tip: 'AI 估算失败：' + ((e && e.errMsg) || '网络问题') });
      });
  },

  onTextInput(e) { this.setData({ textInput: e.detail.value }); },

  // 快速输入卡的 ghost：拍照（原来的「去拍一张 ›」绿字链收进胶囊）
  onMealQuickAction(e) {
    if (e.detail.key === 'cam') this.toCam();
  },

  // 文字兜底：先本地库，认不出再走第 4 层估算；全程用同一套路由
  estimateText() {
    const t = String(this.data.textInput || '').trim();
    if (!t) return;
    const parsed = food.parseText(t);
    if (!parsed.length) { wx.showToast({ title: '没看懂，写成「米饭一碗，鸡胸100g」', icon: 'none' }); return; }
    this.setData({ busy: true, hint: '查营养…', err: '' });
    router.resolveItems(parsed).then(list => {
      if (!list.length) { this.setData({ busy: false, hint: '' }); this.fail('没解析出食物'); return; }
      this.renderFromRouter(list, { cached: false });
      const localOnly = list.every(x => x.source === 'local');
      this.setData({ tip: localOnly ? '本地食物表算的，没联网' : (this.data.tip || '') });
    }).catch(e => {
      this.setData({ busy: false, hint: '' });
      this.fail('处理失败：' + ((e && e.errMsg) || e));
    });
  },

  // 统一重算合计（克数/宏量/kcal），并同步低置信标记
  sync(items) {
    const m = food.macroTotal(items);
    this.setData({
      items,
      totalKcal: m.kcal,
      totalP: m.protein,
      totalF: m.fat,
      totalC: m.carbs,
      lowConf: items.some(x => x.low),
      hasEst: items.some(x => x.est),
      macroPartial: items.some(x => x.macroOk === false),
      macroNone: items.length > 0 && items.every(x => x.macroOk === false)
    });
  },

  dayChips(cur) {
    const today = engine.dayKey();
    const y = new Date(); y.setDate(y.getDate() - 1);
    const p = new Date(); p.setDate(p.getDate() - 2);
    const list = [
      { d: today, label: '今天' },
      { d: engine.dayKey(y), label: '昨天' },
      { d: engine.dayKey(p), label: '前天' }
    ];
    if (cur && !list.some(x => x.d === cur)) list.push({ d: cur, label: cur.slice(5) });
    return list;
  },

  pickWhenDay(e) {
    const d = e.currentTarget.dataset.d;
    if (!d) return;
    this.setData({ date: d, whenDateText: d.slice(5), whenChips: this.dayChips(d) });
    this.refreshHistory(d);
  },

  pickWhenTime(e) {
    this.setData({ whenTime: e.detail.value });
  },

  save() {
    const items = this.data.items;
    if (!items.length) { wx.showToast({ title: '先加一项食物', icon: 'none' }); return; }
    // 有候选没选、或热量还是 0，就别写进记录（0 会被统计当真）
    const pend = items.filter(x => x.needsChoice);
    if (pend.length) {
      wx.showModal({ title: '还有候选没选', content: '「' + pend[0].name + '」有多家品牌候选，先点它选具体是哪一款', showCancel: false, confirmText: '知道了' });
      return;
    }
    const noKcal = items.filter(x => !(Number(x.kcal) > 0));
    if (noKcal.length) {
      wx.showModal({ title: '这项还没有热量', content: '「' + noKcal[0].name + '」没算出热量，删掉或改下克数再存', showCancel: false, confirmText: '知道了' });
      return;
    }
    let image = '';
    if (this.data.keep && this.shotPath) image = this.copyKeep(this.shotPath);
    const avg = this.confOf(items).avg;
    const m = food.macroTotal(items);
    actions.addMeal({
      date: this.data.date,
      time: this.data.whenTime ? (this.data.date + 'T' + this.data.whenTime + ':00') : '',
      meal: this.data.meal,
      items: items.map(x => ({
        name: x.name, portion: x.portion, grams: x.grams, kcal: x.kcal,
        protein: x.protein, fat: x.fat, carbs: x.carbs,
        baseKcal: x.baseKcal, basePortion: x.basePortion, factor: x.factor,
        portionType: x.portionType, confidence: x.confidence,
        macroOk: x.macroOk !== false,
        source: x.source || 'local',
        label: x.label || '计算值',
        labelKey: x.labelKey || '',
        needConfirm: !!x.needConfirm
      })),
      confidence: Math.round(avg * 100) / 100,
      image,
      source: this.data.mode === 'text' ? 'text' : (image ? 'photo' : 'photo_once')
    });
    // 份量习惯：存这次实际用的克数，攒够 3 次下次直接按这个默认
    items.forEach(x => { if (Number(x.grams) > 0) food.rememberGrams(x.name, x.grams); });
    // 校准闭环（阶段一只落库）：模型输出 + 用户最终确认（含手动改过的克数/份量）
    food.recordCalibration({
      photoHash: this._hash || '',
      model: this._predicted || this._modelOut || null,
      final: { meal: this.data.meal, items: items.map(x => ({ name: x.name, grams: x.grams, portion: x.portion, kcal: x.kcal })) },
      totalKcal: m.kcal,
      totalP: m.protein, totalF: m.fat, totalC: m.carbs
    });
    this.setData({ saved: true, items: [], totalKcal: 0, totalP: 0, totalF: 0, totalC: 0, img: '', editIdx: -1 });
    this.refreshHistory(this.data.date);
    wx.showToast({ title: '已记入今天', icon: 'success' });
  },

  copyKeep(path) {
    try {
      const fs = wx.getFileSystemManager();
      const dir = wx.env.USER_DATA_PATH + '/meals';
      try { fs.mkdirSync(dir, true); } catch (e) {}
      const ext = (String(path).match(/\.(\w+)$/) || [])[1] || 'jpg';
      const dest = dir + '/m' + Date.now() + '.' + ext;
      fs.copyFileSync(path, dest);
      return dest;
    } catch (e) { return ''; }
  },

  again() {
    const wasShot = this.data.hasShot;
    this.setData({ saved: false, mode: 'text', img: '', hasShot: false, textInput: '', meal: nowMeal(), totalP: 0, totalF: 0, totalC: 0 });
    if (wasShot) wx.redirectTo({ url: '/pages/cam/index' });
  },

  // 饮食页不再是 tab：能返回就返回，直接打开时回记录页
  back() {
    const p = getCurrentPages ? getCurrentPages() : [];
    if (p && p.length > 1) wx.navigateBack();
    else wx.switchTab({ url: '/pages/log/index' });
  }
});
