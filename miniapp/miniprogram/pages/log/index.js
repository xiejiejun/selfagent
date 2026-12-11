const store = require('../../libs/store/index');
const engine = require('../../libs/engine/index');
const actions = require('../../libs/actions');
const settings = require('../../libs/settings');
const stats = require('../../libs/stats');
const data = require('../../libs/data/index');
const ui = require('../../libs/ui');
const food = require('../../libs/food');
const nutrition = require('../../libs/nutrition');
const ai = require('../../libs/ai');
const sanity = require('../../libs/sanity');

let openMap = {};

// 日期组折叠：会话内记忆，默认只展开最近一天
let openGroups = {};
let openInited = false;
const WEEK_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

// 今天/昨天/前天用相对词，更早用 12-07 · 周日
function groupLabel(dk) {
  const today = engine.dayKey();
  const y = new Date(); y.setDate(y.getDate() - 1);
  const p2 = new Date(); p2.setDate(p2.getDate() - 2);
  if (dk === today) return '今天 · ' + dk.slice(5);
  if (dk === engine.dayKey(y)) return '昨天 · ' + dk.slice(5);
  if (dk === engine.dayKey(p2)) return '前天 · ' + dk.slice(5);
  const d = new Date(dk + 'T00:00:00');
  return dk.slice(5) + ' · ' + WEEK_CN[d.getDay()];
}

function emptyStat() { return { trainN: 0, sets: 0, vol: 0, cardioMin: 0, mealN: 0, kcal: 0, noteN: 0 }; }

function addStat(g, l) {
  const st = g.stat;
  if (l.kind === 'train') {
    st.trainN++;
    ((l.meta && l.meta.items) || []).forEach(it => {
      if (it.type === 'cardio') { st.cardioMin += Number(it.min) || 0; return; }
      const gs = it.groups || [];
      st.sets += gs.length || Number(it.sets) || 0;
      gs.forEach(x => { st.vol += (Number(x.weight) || 0) * (Number(x.reps) || 0); });
    });
  } else if (l.kind === 'meal') {
    st.mealN++;
    st.kcal += Number((l.meta && l.meta.totalKcal) || 0);
  } else {
    st.noteN++;
  }
}

function summaryOf(st) {
  const seg = [];
  if (st.trainN) {
    let t = '训练' + st.trainN + '次 · ' + st.sets + '组';
    if (st.vol > 0) t += ' · ' + Math.round(st.vol) + 'kg';
    if (st.cardioMin > 0) t += ' · 有氧' + Math.round(st.cardioMin) + '分';
    seg.push(t);
  }
  if (st.mealN) seg.push('饮食' + st.mealN + '餐 · ' + Math.round(st.kcal) + 'kcal');
  if (!st.trainN && !st.mealN && st.noteN) seg.push(st.noteN + '条记录');
  return seg.join('   ');
}

function buildTimeline() {
  const logs = (store.getLogs() || []).slice();
  logs.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.time || '').localeCompare(String(a.time || '')));
  const names = actions.exNameMap();

  const groups = [];
  logs.forEach(l => {
    const dk = l.date || engine.dayKey(l.time);
    let g = groups[groups.length - 1];
    if (!g || g.date !== dk) { g = { date: dk, label: groupLabel(dk), logs: [], stat: emptyStat() }; groups.push(g); }

    if (l.kind === 'train') {
      const items = (l.meta && l.meta.items) || [];
      const rows = items.map(it => {
        if (it.type === 'cardio') {
          const gs = it.groups || [];
          const isSets = it.mode === 'sets';
          return {
            uid: it.uid || '', isCardio: true, cdMode: it.mode || 'timer', name: it.name,
            line: (isSets ? ((gs.length ? engine.groupLine(gs, it.uni) : (it.sets || 0) + ' 组')) : ((it.min || 0) + ' 分钟')) + (it.dist ? ' · ' + it.dist + 'km' : ''),
            done: !!it.done,
            doneN: isSets ? (it.doneN || 0) : (it.done ? 1 : 0),
            totalN: isSets ? (it.totalN || gs.length) : 1,
            open: !!openMap[l.id + ':' + (it.uid || it.name)],
            key: l.id + ':' + (it.uid || it.name),
            groups: gs.map(g => ({ no: g.warmup ? 'W' : g.no, txt: engine.wText(g.weight, it.uni) + ' × ' + g.reps, sec: engine.fmtSec(g.sec), done: !!g.done }))
          };
        }
        const gs = it.groups || [];
        const uni = engine.isUniName(it.name);
        return {
          uid: it.uid || '', isCardio: false, name: names[it.exId] || it.name,
          line: engine.groupLine(gs, uni),
          doneN: gs.filter(x => x.done).length,
          totalN: gs.length || it.sets || 0,
          open: !!openMap[l.id + ':' + (it.uid || it.name)],
          key: l.id + ':' + (it.uid || it.name),
          groups: gs.map(g => ({ no: g.warmup ? 'W' : g.no, txt: engine.wText(g.weight, uni) + ' × ' + g.reps, sec: engine.fmtSec(g.sec), done: !!g.done }))
        };
      });
      g.logs.push({ id: l.id, kind: 'train', isTrain: true, timeText: engine.fmtTime(l.time), summary: engine.summaryText(items), rows });
      addStat(g, l);
      return;
    }

    if (l.kind === 'meal') {
      const m = l.meta || {};
      const items = (m.items || []).map(x => {
        const c = x.confidence == null ? 1 : Number(x.confidence);
        let grams = Number(x.grams) || 0;
        let kcal = Number(x.kcal) || 0;
        // 显式存过 null 的字段不再当 0；只有「压根没这字段」才补算
        const hasP = x.protein != null, hasF = x.fat != null, hasC = x.carbs != null;
        let protein = hasP ? Number(x.protein) : null;
        let fat = hasF ? Number(x.fat) : null;
        let carbs = hasC ? Number(x.carbs) : null;
        // 老记录（字段缺失，或旧版把缺失写成了 0）渲染时补算，只补显示，不回写存储
        const zero = (v) => (v == null || Number(v) === 0);
        let noMacro = x.macroOk === false;
        // 品牌项自己没公开宏量，就不许拿本地库的通用值顶上（那是另一种编数据）
        const brandNoMacro = x.source === 'brand' && x.macroOk === false;
        if (!brandNoMacro && zero(protein) && zero(fat) && zero(carbs)) {
          const entry = nutrition.byName(x.name);
          if (entry) {
            if (!grams) grams = nutrition.gramsOfPortion(entry, x.portionType || 'fist');
            const mc = nutrition.macroOf(entry, grams);
            protein = mc.protein; fat = mc.fat; carbs = mc.carbs;
            if (!kcal) kcal = mc.kcal;
            noMacro = false;
          } else {
            noMacro = true;
          }
        }
        const labelKey = x.labelKey || (x.source === 'brand' ? 'brand' : (x.needConfirm ? 'estimate' : 'local'));
        return {
          name: String(x.name || ''),
          portion: String(x.portion || ''),
          grams,
          kcal,
          protein: protein == null ? '' : protein,
          fat: fat == null ? '' : fat,
          carbs: carbs == null ? '' : carbs,
          noMacro,
          tag: x.label || (labelKey === 'brand' ? '品牌参考' : (labelKey === 'estimate' ? '估算' : '计算值')),
          tagKey: labelKey,
          low: (x.needConfirm != null ? !!x.needConfirm : c < 0.6) && labelKey !== 'estimate',
          est: labelKey === 'estimate'
        };
      });
      g.logs.push({
        id: l.id, kind: 'meal', isMeal: true, isTrain: false, timeText: engine.fmtTime(l.time),
        meal: String(m.meal || ''),
        kcal: Number(m.totalKcal) || 0,
        hasEst: items.some(x => x.est),
        items,
        text: items.length ? items.map(x => x.name + (x.portion ? ' ' + x.portion : '')).join(' · ') : (l.content || ''),
        pic: String(m.image || ''),
        tags: l.tags || '饮食',
        type: l.type || 'life',
        typeLabel: '饮食',
        typeColor: '#C08A12',
        score: 0, mood: 0, moodText: ''
      });
      addStat(g, l);
      return;
    }

    g.logs.push({
      id: l.id, kind: l.kind || 'note', isTrain: false, timeText: engine.fmtTime(l.time),
      text: l.content || '', tags: l.tags || '',
      type: l.type || '',
      typeLabel: settings.typeLabel(l.type),
      typeColor: settings.colorFor(l.type),
      score: typeof l.score === 'number' ? l.score : 0,
      mood: typeof l.mood === 'number' ? l.mood : 0,
      moodText: settings.moodText(l.mood)
    });
    addStat(g, l);
  });

  // 首屏只展开最近一天；之后用户手动过的状态一直在 openGroups 里
  if (!openInited && groups.length) { openGroups[groups[0].date] = true; openInited = true; }
  groups.forEach(g => {
    g.label = groupLabel(g.date);
    g.summary = summaryOf(g.stat || emptyStat());
    g.count = g.logs.length;
    g.open = !!openGroups[g.date];
  });
  return groups;
}

Page({
  data: {
    tab: 'log',
    groups: [],
    quickText: '',
    allOpen: true,
    quickGhosts: [],
    editorVisible: false,
    payload: null,
    mealEdit: null,
    mealEditAdd: '',
    editMeals: ['早餐', '午餐', '晚餐', '加餐'],
    editDayChips: [],
    todayKey: '',
    todayCount: 0,
    saveOn: false,
    scrollDim: false,
    yesterday: false,
    parseHint: null,
    stats: null,
    mealTrend: null,
    mealAi: '',
    todayKcal: 0,
    range: 30,
    cStart: '',
    cEnd: ''
  },

  onLoad() {
    this._dayAtOpen = engine.dayKey();
    this.setData({ todayKey: this._dayAtOpen });
    this.refresh();
    this.syncGhosts();
  },
  onShow() {
    // 跨天回前台：默认展开跟着新的「最近一天」走，不然昨天那组一直占着展开态，
    // 今天的记录被折叠在下面看不见
    const now = engine.dayKey();
    if (this._dayAtOpen && this._dayAtOpen !== now) { openGroups = {}; openInited = false; }
    this._dayAtOpen = now;
    this.setData({ todayKey: now });
    this.refresh();
    this.syncGhosts();
  },

  // 快速输入卡的次要操作（ghost 胶囊）：记到昨天 / 拍照 / 载入示例
  syncGhosts() {
    this.setData({
      quickGhosts: [
        { key: 'yesterday', label: '记到昨天', on: !!this.data.yesterday },
        { key: 'cam', label: '拍照' },
        { key: 'demo', label: '载入示例' }
      ]
    });
  },

  onQuickAction(e) {
    const k = e.detail.key;
    if (k === 'yesterday') return this.toggleYesterday();
    if (k === 'cam') return this.goCam();
    if (k === 'demo') return this.loadDemo();
  },

  noop() {},

  buildStats() {
    return stats.rangeStats(store.getTrain(), store.getLogs(), this.data.range, { start: this.data.cStart, end: this.data.cEnd });
  },

  refresh() {
    const groups = buildTimeline();
    const today = engine.dayKey();
    const t = groups.find(g => g.date === today);
    const logs = store.getLogs();
    this.setData({
      groups, todayCount: t ? t.logs.length : 0,
      allOpen: groups.length > 0 && groups.every(g => g.open),
      todayKcal: food.kcalOfDay(logs, today),
      stats: this.data.tab === 'stats' ? this.buildStats() : null
    });
    if (this.data.tab === 'stats') this.buildMealTrend();
  },

  goCam() { wx.navigateTo({ url: '/pages/cam/index?src=food' }); },

  // 组头点击：折叠/展开这一天（状态在会话内记住，刷新不丢）
  toggleGroup(e) {
    const dk = e.currentTarget.dataset.date;
    if (!dk) return;
    openGroups[dk] = !openGroups[dk];
    const groups = (this.data.groups || []).map(g => (g.date === dk ? Object.assign({}, g, { open: !!openGroups[dk] }) : g));
    this.setData({ groups, allOpen: groups.length > 0 && groups.every(g => g.open) });
  },

  toggleAll() {
    const groups = this.data.groups || [];
    const on = !groups.every(g => g.open);
    groups.forEach(g => { openGroups[g.date] = on; });
    this.setData({
      groups: groups.map(g => Object.assign({}, g, { open: on })),
      allOpen: on
    });
    if (!on) wx.pageScrollTo({ scrollTop: 0, duration: 200 });
  },

  // 周热量趋势：规则句先上屏，AI 一句话过质量门再补
  buildMealTrend() {
    const tr = food.trend(store.getLogs(), 7, store.getTrain());
    this.setData({ mealTrend: tr });
    if (!tr.dayCount) return;
    const key = 'selfagent_meal_ai_v1';
    const sig = tr.dayCount + ':' + tr.avg + ':' + tr.trainAvg + ':' + tr.restAvg + ':' + engine.dayKey();
    let seen = '';
    try { seen = wx.getStorageSync(key) || ''; } catch (e) {}
    if (seen === sig) return;
    if (this.mealAiAsked) return;
    this.mealAiAsked = true;
    const fb = tr.text + '，趋势够用就行。';
    this.setData({ mealAi: fb });
    setTimeout(() => {
      ai.ask({
        messages: [
          { role: 'system', content: '你是训练与饮食教练。只输出一句 40 字内中文，说饮食和训练的配合，带数字，不加引号，不评判。' },
          { role: 'user', content: '近7天饮食：记录' + tr.dayCount + '天，日均' + tr.avg + 'kcal；训练日' + (tr.trainAvg || '—') + 'kcal，休息日' + (tr.restAvg || '—') + 'kcal。' }
        ],
        max_tokens: 80,
        temperature: 0.4
      }).then(r => {
        if (!r.ok) return;
        const raw = String(r.text || '').replace(/["“”']/g, '').replace(/\s+/g, ' ').trim();
        const t = sanity.check(raw, fb, { max: 60, minCjk: 0.3 });
        this.setData({ mealAi: t });
        try { wx.setStorageSync(key, sig); } catch (e) {}
      });
    }, 800);
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    this.setData({ tab });
    if (tab === 'stats') { this.setData({ stats: this.buildStats() }); this.buildMealTrend(); }
  },

  setRange(e) {
    const r = e.currentTarget.dataset.r;
    if (r === 'custom') {
      const today = engine.dayKey();
      const cs = this.data.cStart || stats.shiftDay(today, -29);
      const ce = this.data.cEnd || today;
      this.setData({
        range: 'custom', cStart: cs, cEnd: ce,
        stats: stats.rangeStats(store.getTrain(), store.getLogs(), 'custom', { start: cs, end: ce })
      });
      return;
    }
    const range = Number(r);
    this.setData({ range, stats: stats.rangeStats(store.getTrain(), store.getLogs(), range) });
  },

  onCStart(e) {
    const v = e.detail.value;
    this.setData({ cStart: v, stats: stats.rangeStats(store.getTrain(), store.getLogs(), 'custom', { start: v, end: this.data.cEnd || engine.dayKey() }) });
  },

  onCEnd(e) {
    const v = e.detail.value;
    this.setData({ cEnd: v, stats: stats.rangeStats(store.getTrain(), store.getLogs(), 'custom', { start: this.data.cStart || stats.shiftDay(engine.dayKey(), -29), end: v }) });
  },

  // 滚动不再需要给悬浮球压淡（记录页的球已经撤掉，一个功能一个入口）

  onQuickInput(e) {
    const v = e.detail.value;
    const parseHint = this.parseTrain(v);
    this.setData({ quickText: v, parseHint });
    this.syncSave();
  },

  // 只按正文判断保存可用态（精力/情绪/标签已随个人状态记录一起下线）
  syncSave() {
    const on = this.canSave();
    if (on !== this.data.saveOn) this.setData({ saveOn: on });
  },

  // "12×4 22.5kg 深蹲" → 提示可转成训练
  parseTrain(txt) {
    const s = String(txt || '').trim();
    // 支持 "4×12 20kg 卧推" 与 "卧推 20公斤 3组5次"
    const m = s.match(/(\d+)\s*[x×*]\s*(\d+)/i) || s.match(/(\d+)\s*组\s*[×x]?\s*(\d+)\s*次/);
    if (!m) return null;
    const sets = Math.max(1, Math.min(20, +m[1]));
    const reps = Math.max(1, Math.min(100, +m[2]));
    let rest = s.replace(m[0], ' | ');
    let weight = 0;
    // 重量可能写在动作名前面："20kg 卧推" / "卧推 20 公斤"
    const wm = rest.match(/(\d+(?:\.\d+)?)\s*(?:kg|公斤|千克)/i);
    if (wm) { weight = parseFloat(wm[1]) || 0; rest = rest.replace(wm[0], ' '); }
    // 动作名一般就贴着数字那段；「今天胸日」这类描述尾巴不该并进动作名
    const segs = rest.split(/[，,。;；:：、|"\s]+/).map(t => t.trim()).filter(t => t && !/\d/.test(t));
    if (!segs.length) return null;
    let name = segs[0];
    let bestScore = -1;
    segs.forEach(t => {
      const hit = data.search(t, '全部', '全部', 8).length;
      const sc = hit * 10 - t.length;
      if (sc > bestScore) { bestScore = sc; name = t; }
    });
    const list = data.search(name, '全部', '全部', 20);
    const exact = data.matchByName(name);
    const cand = exact && exact.n === name ? exact
      : (list.length ? list.slice().sort((a, b) => a.n.length - b.n.length)[0] : exact);
    return { name: cand ? cand.n : name, part: cand ? cand.p : '其他', exId: cand ? cand.id : '', sets, reps, weight };
  },

  // 把这句话转成今日训练卡：直接落训练记录（不再只留在日志里），同时把这句留成随手记
  convertTrain() {
    const p = this.data.parseHint;
    if (!p) return;
    const today = this.data.yesterday ? stats.shiftDay(engine.dayKey(), -1) : engine.dayKey();
    const txt = String(this.data.quickText || '').trim();
    const groups = [];
    for (let i = 0; i < p.sets; i++) groups.push({ no: i + 1, reps: p.reps, weight: p.weight || 0, done: false, warmup: false, rpe: 0, sec: 0 });
    actions.saveStrength({
      date: today, exId: p.exId, name: p.name, part: p.part,
      sets: p.sets, reps: p.reps, weight: p.weight || 0, groups
    });
    if (txt) {
      actions.addNote(txt, { date: today });
    }
    this.setData({
      quickText: '', parseHint: null, yesterday: false, saveOn: false
    });
    ui.ok();
    this.refresh();
    wx.showToast({
      title: '已转成训练：' + p.name + ' ' + p.sets + '×' + p.reps + (p.weight ? ' ' + p.weight + 'kg' : '') + ' · 训练页可改',
      icon: 'none', duration: 2200
    });
  },

  toggleYesterday() { this.setData({ yesterday: !this.data.yesterday }, () => this.syncGhosts()); },

  loadDemo() {
    this.setData({
      quickText: '今天练了胸，晚饭吃了鸡胸和米饭'
    }, () => {
      const parseHint = this.parseTrain(this.data.quickText);
      this.setData({ parseHint });
      this.syncSave();
    });
  },

  goSetting() { wx.switchTab({ url: '/pages/setting/index' }); },

  openLogMenu(e) {
    const id = e.currentTarget.dataset.id;
    ui.light();
    wx.showActionSheet({
      itemList: ['删除这条记录'],
      itemColor: '#E06E78',
      success: (r) => {
        if (r.tapIndex === 0) this.delLog({ currentTarget: { dataset: { id } } });
      }
    });
  },

  // 保存门槛：有正文即可存（精力/情绪/标签已随个人状态记录下线）
  canSave() {
    return !!(this.data.quickText || '').trim();
  },

  saveQuick() {
    if (!this.canSave()) {
      wx.showToast({ title: '写一句就行', icon: 'none' });
      return;
    }
    const txt = (this.data.quickText || '').trim();
    const date = this.data.yesterday ? stats.shiftDay(engine.dayKey(), -1) : engine.dayKey();
    actions.addNote(txt, { date });
    this.setData({ quickText: '', parseHint: null, yesterday: false, saveOn: false });
    ui.ok();
    this.refresh();
    wx.showToast({ title: '已记录', icon: 'none' });
    if ((store.getLogs() || []).filter(l => l.kind !== 'train').length === 3) {
      wx.showToast({ title: '已积累 3 条，去分析看看', icon: 'none' });
    }
  },

  toggleRow(e) {
    const key = e.currentTarget.dataset.key;
    openMap[key] = !openMap[key];
    this.refresh();
  },

  editRow(e) {
    const uid = e.currentTarget.dataset.uid;
    const cardio = e.currentTarget.dataset.cardio;
    const date = e.currentTarget.dataset.date;
    const train = engine.ensureTrain(store.getTrain());
    if (cardio) {
      const c = (train.cardio || []).find(x => x && x.uid === uid);
      if (!c) return;
      this.setData({ editorVisible: true, payload: { mode: 'cardio', uid: c.uid, name: c.modal || c.name, min: c.min || 30, done: !!c.done, date } });
      return;
    }
    const r = (train.records || []).find(x => x && x.uid === uid);
    if (!r) return;
    this.setData({ editorVisible: true, payload: { mode: 'strength', uid: r.uid, name: r.name, part: r.part, exId: r.exId, date, groups: engine.ensureGroups(r) } });
  },

  addToDay(e) {
    const date = e.currentTarget.dataset.date;
    wx.navigateTo({
      url: '/pages/library/index',
      events: {
        pick: (ex) => {
          if (!ex) return;
          this.setData({
            editorVisible: true,
            payload: { mode: 'strength', isNew: true, name: ex.n, part: ex.p, exId: ex.id, date, groups: [{ no: 1, reps: 10, weight: 0, done: false }] }
          });
        }
      }
    });
  },

  // 饮食卡：点任一行打开整餐编辑（餐次 / 克数 / 食材增删改）
  openMealEdit(e) {
    const ds = e.currentTarget.dataset;
    const id = ds.id;
    const logs = store.getLogs() || [];
    const l = logs.find(x => x && x.id === id);
    if (!l || !l.meta) return;
    const items = (l.meta.items || []).map(x => ({
      name: String(x.name || ''),
      portion: String(x.portion || ''),
      grams: Number(x.grams) || 0,
      kcal: Number(x.kcal) || 0,
      // 缺失就是缺失，不拿 0 顶替
      protein: x.protein == null ? null : Number(x.protein),
      fat: x.fat == null ? null : Number(x.fat),
      carbs: x.carbs == null ? null : Number(x.carbs),
      confidence: x.confidence == null ? 1 : Number(x.confidence),
      source: x.source || '',
      label: x.label || '',
      labelKey: x.labelKey || '',
      needConfirm: x.needConfirm != null ? !!x.needConfirm : (x.confidence != null && Number(x.confidence) < 0.6),
      low: x.confidence != null && Number(x.confidence) < 0.6
    }));
    // 时间初值取自记录本身（l.time），不是「现在」——用户开弹层第一眼看到的必须是真的那次
    const t = l.time ? new Date(l.time) : new Date(Number(l.ts) || Date.now());
    const dk = l.date || engine.dayKey(t);
    const timeStr = engine.pad2(t.getHours()) + ':' + engine.pad2(t.getMinutes());
    this.setData({
      mealEdit: { id, meal: String(l.meta.meal || '一餐'), items, date: dk, dateText: dk.slice(5), timeStr },
      mealEditAdd: '',
      editDayChips: this.dayChips(dk)
    });
  },

  closeMealEdit() { this.setData({ mealEdit: null, mealEditAdd: '' }); },

  // 补记最常用的三天放成胶囊，超出范围才走日期选择器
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

  pickEditDay(e) {
    if (!this.data.mealEdit) return;
    const d = e.currentTarget.dataset.d;
    if (!d) return;
    this.setData({ 'mealEdit.date': d, 'mealEdit.dateText': d.slice(5) });
  },

  pickEditDate(e) {
    if (!this.data.mealEdit) return;
    const d = e.detail.value;
    this.setData({
      'mealEdit.date': d,
      'mealEdit.dateText': d.slice(5),
      editDayChips: this.dayChips(d)
    });
  },

  pickEditTime(e) {
    if (!this.data.mealEdit) return;
    this.setData({ 'mealEdit.timeStr': e.detail.value });
  },

  // 存完后把目标那天展开并滚过去，别让用户自己找
  scrollToGroup(dk) {
    const q = wx.createSelectorQuery().in(this);
    q.select('#g-' + dk).boundingClientRect();
    q.selectViewport().scrollOffset();
    q.exec(res => {
      if (!res || !res[0]) return;
      const top = res[0].top + ((res[1] && res[1].scrollTop) || 0) - 8;
      wx.pageScrollTo({ scrollTop: Math.max(0, top), duration: 250 });
    });
  },

  pickEditMeal(e) {
    const m = e.currentTarget.dataset.m;
    if (!this.data.mealEdit) return;
    this.setData({ 'mealEdit.meal': m });
  },

  onEditName(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!this.data.mealEdit) return;
    this.setData({ ['mealEdit.items[' + i + '].name']: e.detail.value });
  },

  onEditGrams(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!this.data.mealEdit) return;
    this.setData({ ['mealEdit.items[' + i + '].grams']: Number(e.detail.value) || 0 });
  },

  delEditItem(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!this.data.mealEdit) return;
    const items = this.data.mealEdit.items.filter((x, k) => k !== i);
    this.setData({ 'mealEdit.items': items });
  },

  onEditAddInput(e) { this.setData({ mealEditAdd: e.detail.value }); },

  addEditItem() {
    const t = String(this.data.mealEditAdd || '').trim();
    if (!t || !this.data.mealEdit) return;
    const parsed = food.enrichItems(food.parseText(t));
    if (!parsed.length) { wx.showToast({ title: '没看懂，写成「米饭一碗」', icon: 'none' }); return; }
    const items = this.data.mealEdit.items.concat(parsed.map(x => ({
      name: x.name, portion: x.portion || '', grams: x.grams || 0, kcal: x.kcal || 0,
      protein: x.protein || 0, fat: x.fat || 0, carbs: x.carbs || 0,
      confidence: x.confidence == null ? 1 : x.confidence, low: !!x.needAi
    }))).slice(0, 16);
    this.setData({ 'mealEdit.items': items, mealEditAdd: '' });
  },

  saveMealEdit() {
    const edit = this.data.mealEdit;
    if (!edit) return;
    const logs = store.getLogs() || [];
    const l = logs.find(x => x && x.id === edit.id);
    if (!l || !l.meta) { this.closeMealEdit(); return; }
    const items = edit.items.filter(x => x && String(x.name || '').trim()).map(x => {
      const rawName = String(x.name || '').slice(0, 20);
      const entry = nutrition.byName(rawName);
      const name = entry ? entry.name : rawName;
      const grams = Math.max(0, Math.round(Number(x.grams) || 0));
      // 库命中就按库算宏量；没给克数按份量锚点估。库里没有就保留原值，绝不补 0
      const macro = entry ? nutrition.macroOf(entry, grams || nutrition.gramsOfPortion(entry, 'fist'))
        : {
          grams,
          kcal: Math.max(0, Math.round(Number(x.kcal) || 0)),
          protein: x.protein == null ? null : Number(x.protein),
          fat: x.fat == null ? null : Number(x.fat),
          carbs: x.carbs == null ? null : Number(x.carbs)
        };
      const hasMacro = macro.protein != null || macro.fat != null || macro.carbs != null;
      return {
        name,
        portion: grams ? (grams + 'g') : String(x.portion || ''),
        grams: macro.grams,
        kcal: macro.kcal,
        protein: macro.protein, fat: macro.fat, carbs: macro.carbs,
        macroOk: hasMacro,
        baseKcal: entry ? entry.kcal : (Number(x.kcal) || 0),
        basePortion: String(x.portion || ''),
        factor: 1,
        confidence: x.confidence == null ? 1 : Math.max(0, Math.min(1, Number(x.confidence))),
        source: x.source || (entry ? 'local' : 'llm'),
        label: x.label || (entry ? '计算值' : '估算'),
        labelKey: x.labelKey || (entry ? 'local' : 'estimate'),
        needConfirm: x.needConfirm != null ? !!x.needConfirm : !entry
      };
    });
    const totalKcal = food.totalOf(items);
    const macro = food.macroTotal(items);
    l.meta.items = items;
    l.meta.meal = String(edit.meal || '一餐').slice(0, 6);
    l.meta.totalKcal = totalKcal;
    l.meta.totalP = macro.protein;
    l.meta.totalF = macro.fat;
    l.meta.totalC = macro.carbs;
    l.content = (l.meta.meal || '一餐') + ' · 约 ' + totalKcal + ' kcal';

    // 时间：date 决定归到哪一天，time 决定卡片上显示几点
    const dk = String(edit.date || l.date || engine.dayKey());
    const hm = String(edit.timeStr || '12:00');
    const dt = new Date(dk + 'T' + (hm.length === 5 ? hm : '12:00') + ':00');
    const moved = dk !== String(l.date || '');
    l.date = dk;
    l.time = dt.toISOString();
    l.ts = dt.getTime();          // 事件时间，跟着用户改
    l.updatedAt = Date.now();     // 版本戳，保证同步时这条是「新」的

    store.setLogs(engine.dedupeLogs(logs));
    store.markDirty('logs', l.id);
    this.setData({ mealEdit: null, mealEditAdd: '' });
    if (moved) openGroups[dk] = true;   // 目标那天要展开，否则存完看不见
    this.refresh();
    if (moved) {
      wx.showToast({ title: '已移到 ' + dk.slice(5) + ' ' + (l.meta.meal || ''), icon: 'none' });
      setTimeout(() => this.scrollToGroup(dk), 260);
    } else {
      wx.showToast({ title: '已保存', icon: 'success' });
    }
  },

  delLog(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({
      title: '删除这条记录',
      content: '只删这条日志；训练数据仍在训练页，可去「训练」删动作。',
      confirmText: '删除', confirmColor: '#E06E78',
      success: (r) => {
        if (!r.confirm) return;
        actions.removeLog(id);
        this.refresh();
      }
    });
  },

  goStats() {
    this.setData({ tab: 'stats', stats: this.buildStats() });
  },

  goPR() { wx.navigateTo({ url: '/pages/pr/index' }); },
  goAgent() { wx.switchTab({ url: '/pages/agent/index' }); },

  onEditorClose() { this.setData({ editorVisible: false, payload: null }); },

  onEditorConfirm(e) {
    const d = e.detail;
    const cur = this.data.payload || {};
    const date = cur.date || (d.record && d.record.date) || engine.dayKey();
    const rec = Object.assign({}, d.record, { date });
    if (d.mode === 'cardio') actions.saveCardio(rec);
    else actions.saveStrength(rec);
    this.setData({ editorVisible: false, payload: null, quickText: '', parseHint: null });
    this.refresh();
    wx.showToast({ title: d.isNew ? '已添加' : '已保存', icon: 'none' });
  },

  onEditorDelete(e) {
    const d = e.detail;
    const date = (this.data.payload && this.data.payload.date) || engine.dayKey();
    if (d.mode === 'cardio') actions.deleteCardio(d.uid, date);
    else actions.deleteStrength(d.uid, date);
    this.setData({ editorVisible: false, payload: null });
    this.refresh();
    wx.showToast({ title: '已删除', icon: 'none' });
  },

});

// 记录页不再挂悬浮球：本页本身就是「记」的上下文，球只留首页
