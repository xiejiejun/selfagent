const store = require('../../libs/store/index');
const engine = require('../../libs/engine/index');
const sync = require('../../libs/sync/index');
const settings = require('../../libs/settings');
const ui = require('../../libs/ui');
const polish = require('../../libs/aipolish');
const decision = require('../../libs/decision');
const account = require('../../libs/account/index');
const LIB = require('../../libs/data/lib');

const PANEL_TITLE = { profile: '个人档案', train: '训练设置', ai: '动作与 AI', data: '数据', about: '关于' };
const release = require('../../libs/release');
const TMPL = 'whCghbXJjZbMzZACF7k5lhLSPynVFAUPzFvf7gXrWqM';

Page({
  data: {
    height: '', weight: '', goal: '',
    logsCount: 0, recordsCount: 0, cardioCount: 0, mealCount: 0,
    syncText: '未同步', syncOn: false, syncAuto: true, cloudReady: false, busy: false,
    panel: '', panelTitle: '', bodyH: 0,
    typesView: [],
    newTag: '', newType: '',
    restSec: 90, autoNext: false, wStep: 2.5, pureData: false, agentAuto: false, mealKeep: false,    memList: [],
    remind: '20:00', sub: false, subTs: '',
    opList: [],
    activeType: '',
    stepOpts: [0.5, 1, 2.5, 5],
    syncSummary: '',
    panel: '', panelTitle: '', advOpen: false,
    accPhone: '', accMobile: '', accCode: '', accWait: 0, accBusy: false, accTip: '',
    cfOpen: false, cfPhone: '', cfStats: {}, cfBusy: false, spaces: [], accSkip: false,
    version: 'v' + release.APP_VERSION,
    appVersion: 'v' + release.APP_VERSION,
    releases: release.RELEASES,
    sum: { profile: '', train: '', ai: '', data: '', about: '' }
  },

  onShow() {
    this.refresh();
    const app = getApp();
    this.setData({ cloudReady: !!(app && app.globalData && app.globalData.cloudReady) });
  },

  openPanel(e) {
    const p = e.currentTarget.dataset.p;
    if (!p) return;
    ui.light();
    this.setData({ panel: p, panelTitle: PANEL_TITLE[p] || '', bodyH: 0 });
    this.fitPanel();
    if (p === 'profile') this.refreshAcc();
  },

  // 弹窗内容超过一屏时，scroll-view 必须有确定高度才滚得动：
  // 量一次内容高度，再按「内容高 / 82vh 上限」取小值写进 style。
  fitPanel() {
    setTimeout(() => {
      if (!this.data.panel) return;
      const q = wx.createSelectorQuery().in(this);
      q.select('.p-in').boundingClientRect();
      q.exec(arr => {
        const h = arr && arr[0] && arr[0].height;
        if (!h || !this.data.panel) return;
        let wh = 0;
        try {
          const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
          wh = (info && info.windowHeight) || 0;
        } catch (e) {}
        if (!wh) return;
        const safe = (() => {
          try {
            const info = wx.getSystemInfoSync();
            return Math.max(0, (info.windowHeight || 0) - (info.safeArea ? info.safeArea.bottom : info.windowHeight));
          } catch (e) { return 0; }
        })();
        const cap = Math.round(wh * 0.82) - 96 - safe;
        this.setData({ bodyH: Math.min(Math.ceil(h), Math.max(220, cap)) });
      });
    }, 90);
  },

  closePanel() {
    this.setData({ panel: '', advOpen: false });
  },

  toggleAdv() {
    ui.light();
    this.setData({ advOpen: !this.data.advOpen });
  },

  /* ---------- 手机号：跨设备认领（openid 仍是主身份，只是加一把钥匙） ---------- */
  refreshAcc() {
    account.me().then(r => {
      this.setData({ accPhone: (r && r.ok && r.phone) || '' });
      if (r && r.ok && r.phone) {
        this._curSpace = r.primary;
        this.refreshSpaces();
      }
    });
  },

  onGetPhone(e) {
    const d = (e && e.detail) || {};
    const code = d.code;
    if (!code) {
      // 没拿到 code 有几种完全不同的原因，别一律写成“用户取消”，否则真机上永远是同一句废话
      const raw = String(d.errMsg || '');
      let tip = '手机号授权没走完，用验证码也行';
      if (/deny|cancel/i.test(raw)) {
        tip = '刚才把授权窗口关掉了，再点一次就好；也可以用验证码';
      } else if (/privacy/i.test(raw)) {
        tip = '隐私保护指引里没声明「手机号」，去小程序后台补上再试';
      } else if (/not support|unsupport|devtools|not available/i.test(raw)) {
        tip = '这个环境不支持一键绑定，换真机点一次';
      } else if (/permission|not authorized|privilege|no right/i.test(raw)) {
        tip = '这个号还没开通「手机号快速验证」，去小程序后台 开发管理→接口设置 开通';
      } else if (raw) {
        tip = '一键绑定没有走通：' + raw.replace(/^getPhoneNumber:fail\s*/i, '');
      }
      this.setData({ accTip: tip, accBusy: false });
      return;
    }
    this.setData({ accBusy: true, accTip: '正在校验手机号…' });
    account.bind(code).then(r => {
      if (!r || !r.ok) {
        this.setData({ accBusy: false, accTip: account.say(r) });
        return;
      }
      this.setData({ accPhone: r.phone, accBusy: false, accTip: r.merged ? '已挂到这份数据上' : '' });
      wx.showToast({ title: r.merged ? '已关联' : '已绑定', icon: 'none' });
      if (r.merged) account.resync();
    });
  },

  onAccMobile(e) { this.setData({ accMobile: e.detail.value }); },
  onAccCode(e) { this.setData({ accCode: e.detail.value }); },

  sendAccCode() {
    const phone = String(this.data.accMobile || '').trim();
    if (!/^1\d{10}$/.test(phone)) { this.setData({ accTip: '手机号看着不对' }); return; }
    if (this.data.accWait > 0) return;
    this.setData({ accTip: '发送中…' });
    account.send(phone).then(r => {
      if (!r || !r.ok) {
        this.setData({ accTip: account.say(r), accWait: Number((r && r.wait) || 0) });
        if (r && r.code === 'too_fast') this.countAcc(r.wait);
        return;
      }
      this.setData({ accTip: '验证码已发出，5 分钟内有效' });
      this.countAcc(Number(r.wait) || 60);
    });
  },

  countAcc(n) {
    if (this._accTimer) clearInterval(this._accTimer);
    this.setData({ accWait: Math.max(0, Number(n) || 0) });
    this._accTimer = setInterval(() => {
      const v = this.data.accWait - 1;
      if (v <= 0) { clearInterval(this._accTimer); this._accTimer = null; this.setData({ accWait: 0 }); }
      else this.setData({ accWait: v });
    }, 1000);
  },

  claimAcc() {
    const phone = String(this.data.accMobile || '').trim();
    const code = String(this.data.accCode || '').trim();
    if (!/^1\d{10}$/.test(phone)) { this.setData({ accTip: '手机号看着不对' }); return; }
    if (!/^\d{6}$/.test(code)) { this.setData({ accTip: '验证码是 6 位数字' }); return; }
    this.setData({ accBusy: true, accTip: '正在认领…' });
    account.claim(phone, code, '').then(r => {
      if (!r || !r.ok) {
        this.setData({ accBusy: false });
        if (r && r.code === 'conflict') {
          // 同一份旧数据「先算了」过：7 天内不再弹卡，改成一行文字出口
          let sk = {};
          try { sk = wx.getStorageSync('selfagent_claim_skip_v1') || {}; } catch (e) {}
          const k = 'p' + r.phone;
          if (sk[k] && Date.now() - sk[k] < 7 * 24 * 3600 * 1000) {
            this._cf = { phone, code };
            this.setData({
              accSkip: true, accTip: '这份旧数据上次你说先算了，7 天内不再弹；想合并点下面那行。'
            });
            return;
          }
          this._cf = { phone, code };
          this.setData({ cfOpen: true, cfPhone: r.phone, cfStats: r.stats, accTip: '', accCode: '', accSkip: false });
          ui.light();
          return;
        }
        this.setData({ accTip: account.say(r) });
        return;
      }
      this.afterClaim(r);
    });
  },

  // 合并：本机几条推上去、旧空间几十条拉下来，LWW 逐条融合，本机一条不丢
  cfMerge() {
    if (!this._cf) return;
    this.setData({ cfBusy: true });
    account.claim(this._cf.phone, this._cf.code, 'merge').then(r => {
      this.setData({ cfBusy: false });
      if (!r || !r.ok) {
        if (r && r.code === 'conflict') return; // 理论上不会再来一次
        wx.showToast({ title: account.say(r) || '没合并成功', icon: 'none' });
        return;
      }
      const s = this.data.cfStats || {};
      this.setData({ cfOpen: false, accSkip: false });
      this.afterClaim(r, (s.trainCount || 0) + (s.localTrain || 0), (s.logCount || 0) + (s.localLog || 0));
    });
  },

  // 另存：号码仍绑着，旧空间一动不动，本机从零起一份
  cfNew() {
    if (!this._cf) return;
    this.setData({ cfBusy: true });
    account.claim(this._cf.phone, this._cf.code, 'new').then(r => {
      this.setData({ cfBusy: false, cfOpen: false, accSkip: false });
      if (!r || !r.ok) { wx.showToast({ title: account.say(r) || '没成功', icon: 'none' }); return; }
      this.setData({ accPhone: r.phone, accSkip: false, accTip: '已另存一份，旧数据原样保留' });
      wx.showToast({ title: '已另存', icon: 'none' });
      this.refreshSpaces();
    });
  },

  cfCancel() {
    // 记一笔：同一号码 7 天内不再弹这张卡
    if (this.data.cfPhone) {
      try {
        const sk = wx.getStorageSync('selfagent_claim_skip_v1') || {};
        sk['p' + this.data.cfPhone] = Date.now();
        wx.setStorageSync('selfagent_claim_skip_v1', sk);
      } catch (e) {}
    }
    this.setData({ cfOpen: false, cfBusy: false, accTip: '' });
    this._cf = null;
  },

  afterClaim(r, trainN, logN) {
    this.setData({ accPhone: r.phone, accCode: '', accSkip: false, accTip: r.merged ? '已找回，正在拉云端数据…' : '已绑定' });
    wx.showToast({ title: r.merged ? '数据找回中' : '已绑定', icon: 'none' });
    account.resync().then(s => {
      const parts = [];
      if (trainN) parts.push(trainN + ' 条训练');
      if (logN) parts.push(logN + ' 条日志');
      this.setData({ accTip: parts.length ? ('已合并：' + parts.join(' · ')) : (s && s.ok ? '数据已同步到本机' : '数据在拉，稍后自动补上') });
      this.refresh();
      this.refreshSpaces();
    });
  },

  // 同一号码下可能有多个数据空间（另存过就会有两个）
  refreshSpaces() {
    account.spaces().then(r => {
      const list = (r && r.ok && r.spaces) || [];
      this.setData({ spaces: list.length > 1 ? list : [] });
    });
  },

  switchSpace(e) {
    const id = e.currentTarget.dataset.id;
    if (!id || id === this._curSpace) return;
    wx.showModal({
      title: '切换数据空间',
      content: '会先把本机改动推上去，再清空本机记录、按另一份数据重新拉取。',
      confirmText: '切换',
      success: res => {
        if (!res.confirm) return;
        this.setData({ accTip: '正在切换…' });
        account.switchSpace(id).then(() => {
          this._curSpace = id;
          this.setData({ accTip: '已切到另一份数据' });
          this.refresh();
          this.refreshSpaces();
        });
      }
    });
  },

  openPrivacy() { wx.navigateTo({ url: '/pages/privacy/index' }); },

  refresh() {
    const p = store.getProfile() || {};
    const train = engine.ensureTrain(store.getTrain());
    const w = sync.watermark();
    const ts = ['logs', 'train', 'profile', 'settings', 'trainmeta'].reduce((a, k) => Math.max(a, Number(w[k]) || 0), 0);
    const pendN = sync.status().pending;
    const last = pendN
      ? ((ts ? '已同步 · ' + engine.fmtTime(new Date(ts).toISOString()) : '未同步') + ' · 待推 ' + pendN)
      : (ts ? '已同步 · ' + engine.fmtTime(new Date(ts).toISOString()) : '未同步');
    const syncSummary = ts
      ? '最近同步 ' + engine.fmtTime(new Date(ts).toISOString()) + (pendN ? ' · 待推 ' + pendN + ' 条' : ' · 已是最新')
      : '本机数据 · 还没有云端记录';
    const cfg = settings.trainCfg();
    const st = store.getSettings() || {};
    const sub = st.sub || {};
    const typesView = settings.types().map(t => ({ key: t.key, label: t.label, color: settings.colorFor(t.key), tags: t.tags || [] }));
    const logsCount = (store.getLogs() || []).length;
    const mealCount = (store.getLogs() || []).filter(l => l && l.kind === 'meal').length;
    const recordsCount = (train.records || []).length;
    const cardioCount = (train.cardio || []).length;
    const memList = settings.mem();
    const opList = decision.ops().slice(0, 8).map(o => ({
      id: o.id, title: o.title, desc: o.desc, auto: !!o.auto, undone: !!o.undone,
      at: engine.shortDate(engine.dayKey(new Date(o.at))) + ' ' + engine.fmtTime(new Date(o.at).toISOString())
    }));
    let ver = '';
    try {
      const info = wx.getAccountInfoSync ? wx.getAccountInfoSync() : {};
      ver = (info.miniProgram && info.miniProgram.version) || '';
    } catch (e) {}
    const version = ver ? 'v' + ver : this.data.version;

    const active = this.data.activeType && typesView.some(t => t.key === this.data.activeType)
      ? this.data.activeType
      : (typesView[0] ? typesView[0].key : '');

    this.setData({
      height: p.height || '',
      weight: p.weight || '',
      goal: p.goal || '',
      logsCount,
      mealCount,
      recordsCount,
      cardioCount,
      syncText: last,
      syncSummary,
      syncOn: !!ts,
      syncAuto: (store.getSettings() || {}).syncAuto !== false,
      typesView,
      restSec: cfg.rest || 90,
      autoNext: cfg.autoNext,
      wStep: cfg.step,
      remind: (st.plan && st.plan.remind) || this.data.remind,
      sub: !!sub.enabled,
      subTs: sub.enabled ? '已开启 · 断签当天提醒' : (sub.tmplId ? '已关闭' : ''),
      pureData: !polish.enabled(),
      mealKeep: !!((store.getSettings() || {}).mealKeep),
      agentAuto: decision.autoOn(),
      memList,
      opList,
      activeType: active,
      version,
      sum: {
        profile: (p.height || p.weight) ? ((p.height || '—') + ' cm · ' + (p.weight || '—') + ' kg') : '还没填',
        train: '休息 ' + (cfg.rest || 90) + 's · 自动下一组' + (cfg.autoNext ? '开' : '关'),
        ai: (LIB && LIB.length ? LIB.length : '—') + ' 动作 · AI' + (this.data.cloudReady ? '已连接' : '未连接'),
        data: mealCount + ' 饮食 · ' + recordsCount + ' 力量 · ' + cardioCount + ' 有氧',
        about: version + ' · ' + (release.RELEASES.length + ' 版记录')
      }
    });
    if (!this.data.cloudReady) {
      const app = getApp();
      this.setData({ cloudReady: !!(app && app.globalData && app.globalData.cloudReady) });
    }
    this.setData({ 'sum.ai': (LIB && LIB.length ? LIB.length : '—') + ' 动作 · AI' + (this.data.cloudReady ? '已连接' : '未连接') });
  },

  onField(e) {
    const k = e.currentTarget.dataset.k;
    this.setData({ [k]: e.detail.value });
  },

  saveProfile() {
    const p = store.getProfile() || {};
    p.height = this.data.height;
    p.weight = this.data.weight;
    p.goal = this.data.goal;
    store.setProfile(p);
    ui.ok();
    this.refresh();
    wx.showToast({ title: '已保存', icon: 'none' });
  },

  /* ---------- 记录偏好：类型与标签 ---------- */
  onNewTag(e) { this.setData({ newTag: e.detail.value }); },
  onNewType(e) { this.setData({ newType: e.detail.value }); },

  pickActive(e) { ui.light(); this.setData({ activeType: e.currentTarget.dataset.k }); },

  addTag() {
    const t = (this.data.newTag || '').trim();
    const key = this.data.activeType;
    if (!key) { wx.showToast({ title: '先点一个类型', icon: 'none' }); return; }
    if (!t) { wx.showToast({ title: '写个标签名', icon: 'none' }); return; }
    settings.addTag(key, t);
    ui.ok();
    this.setData({ newTag: '' });
    this.refresh();
    wx.showToast({ title: '已加标签', icon: 'none' });
  },

  delTag(e) {
    const ds = e.currentTarget.dataset;
    wx.showModal({
      title: '删除标签',
      content: '「' + ds.tag + '」会从 ' + settings.typeLabel(ds.k) + ' 里移除，历史记录里的标签不动。',
      confirmText: '删除', confirmColor: '#D9534F',
      success: (r) => {
        if (!r.confirm) return;
        settings.delTag(ds.k, ds.tag);
        this.refresh();
      }
    });
  },

  addType() {
    const t = (this.data.newType || '').trim();
    if (!t) return;
    const rec = settings.addType(t);
    if (!rec) { wx.showToast({ title: '这个名字已存在', icon: 'none' }); return; }
    ui.ok();
    this.setData({ newType: '', activeType: rec.key });
    this.refresh();
    wx.showToast({ title: '已加类型', icon: 'none' });
  },

  delType(e) {
    const key = e.currentTarget.dataset.k;
    const tv = this.data.typesView.find(x => x.key === key);
    if (!tv) return;
    wx.showModal({
      title: '删除类型',
      content: '删掉「' + tv.label + '」以及它下面的标签。已有记录保留原来的类型键。',
      confirmText: '删除', confirmColor: '#D9534F',
      success: (r) => {
        if (!r.confirm) return;
        settings.delType(key);
        if (this.data.activeType === key) this.setData({ activeType: '' });
        this.refresh();
      }
    });
  },

  /* ---------- 训练设置 ---------- */
  onRest(e) {
    const v = Number(e.detail.value) || 0;
    this.setData({ restSec: v });
    settings.setTrainCfg({ rest: v });
  },

  pickStep(e) {
    const v = Number(e.currentTarget.dataset.v) || 2.5;
    this.setData({ wStep: v });
    settings.setTrainCfg({ step: v });
  },

  onStep(e) {
    const v = Number(e.detail.value) || 2.5;
    this.setData({ wStep: v });
    settings.setTrainCfg({ step: v });
  },

  toggleAuto(e) {
    const v = !!e.detail.value;
    this.setData({ autoNext: v });
    settings.setTrainCfg({ autoNext: v });
  },

  /* ---------- 训练提醒（订阅消息，从计划页挪到偏好设置） ---------- */
  onRemind(e) {
    const v = e.detail.value;
    const st = store.getSettings() || {};
    st.plan = Object.assign({}, st.plan, { remind: v });
    store.setSettings(st);
    this.setData({ remind: v });
  },

  subscribe() {
    wx.requestSubscribeMessage({
      tmplIds: [TMPL],
      success: (r) => {
        if (r[TMPL] !== 'accept') { wx.showToast({ title: '未授权提醒', icon: 'none' }); return; }
        const st = store.getSettings() || {};
        st.sub = { enabled: true, tmplId: TMPL, remind: this.data.remind, ts: Date.now() };
        store.setSettings(st);
        this.setData({ sub: true, subTs: '已开启 · 断签当天提醒' });
        // 上报最近训练日与连续天数：云端据此决定「今天该不该提醒」
        let streak = 0, lastDay = '';
        try {
          const train = engine.ensureTrain(store.getTrain());
          streak = engine.streakDays(train);
          const days = engine.lastNDays(train, 30) || [];
          const hit = days.filter(d => d && d.done > 0)[0];
          lastDay = hit ? hit.date : '';
        } catch (e) {}
        wx.cloud.callFunction({
          name: 'notify',
          data: { action: 'bind', tmplId: TMPL, time: this.data.remind, streak, lastDay }
        })
          .then(() => wx.showToast({ title: '提醒已开启', icon: 'none' }))
          .catch(() => wx.showToast({ title: '已本地开启（云端登记失败）', icon: 'none' }));
      },
      fail: (e) => wx.showToast({ title: '订阅失败：' + (e && e.errMsg ? e.errMsg : ''), icon: 'none' })
    });
  },

  unsubscribe() {
    const st = store.getSettings() || {};
    st.sub = { enabled: false, tmplId: TMPL };
    store.setSettings(st);
    this.setData({ sub: false, subTs: '已关闭' });
    if (this.data.cloudReady) wx.cloud.callFunction({ name: 'notify', data: { action: 'unbind' } }).catch(() => {});
    wx.showToast({ title: '已关闭提醒', icon: 'none' });
  },

  // 饮食照片默认即焚；打开后留本机
  toggleMealKeep(e) {    const v = !!e.detail.value;
    const st = store.getSettings() || {};
    store.setSettings(Object.assign({}, st, { mealKeep: v }));
    this.setData({ mealKeep: v });
    wx.showToast({ title: v ? '饮食照片会留在本机' : '饮食照片用完即弃', icon: 'none' });
  },

  togglePure(e) {
    const v = !!e.detail.value;
    polish.setPureData(v);
    this.setData({ pureData: v });
    if (v) polish.clearCache();
  },

  // L3 授权：AI 直接调整计划（默认关）。开着时建议自动执行，改动都进操作日志
  toggleAgentAuto(e) {
    const v = !!e.detail.value;
    decision.setAuto(v);
    this.setData({ agentAuto: v });
    wx.showToast({ title: v ? '授权 AI 直接调整计划' : '已收回授权', icon: 'none' });
  },

  undoOp(e) {
    const id = e.currentTarget.dataset.id;
    const r = decision.undo(id);
    if (r && r.ok) {
      this.refresh();
      wx.showToast({ title: '已撤销 · ' + (r.tip || ''), icon: 'none' });
    } else {
      wx.showToast({ title: '这条撤销不了', icon: 'none' });
    }
  },

  clearOps() {
    decision.clearOps();
    this.refresh();
    wx.showToast({ title: '日志已清空', icon: 'none' });
  },

  /* ---------- Agent 记忆 ---------- */
  clearMem() {
    wx.showModal({
      title: '清除 Agent 记忆',
      content: '会清掉分析时累积的偏好与结论记忆，不影响日志与训练数据。',
      confirmText: '清除', confirmColor: '#D9534F',
      success: (r) => {
        if (!r.confirm) return;
        settings.setMem([]);
        this.refresh();
        wx.showToast({ title: '已清除', icon: 'none' });
      }
    });
  },

  /* ---------- 新手引导 / 关于 ---------- */
  replayGuide() {
    wx.showModal({
      title: 'SelfAgent · 三步开始',
      content: '1) 训练：从动作库挑动作，逐组打点或进专注模式\n2) 饮食：拍照或说一句，自动估热量\n3) 分析：攒够几天数据后看趋势、衔接与推演',
      confirmText: '去训练', cancelText: '知道了',
      success: (r) => { if (r.confirm) wx.switchTab({ url: '/pages/train/index' }); }
    });
  },

  about() {
    let ui = '';
    try {
      const info = wx.getAccountInfoSync ? wx.getAccountInfoSync() : {};
      ui = (info.miniProgram && info.miniProgram.version) || '';
    } catch (e) {}
    wx.showModal({
      title: '关于 SelfAgent 小程序',
      content: '本地优先：训练、饮食、设置都存在手机本地，云端只在点「上传」时同步。\n功能：逐组训练 / 专注计时 / 拍照记饮食 / 趋势与周报。\n版本 ' + ('v' + release.APP_VERSION) + (ui && ui !== release.APP_VERSION ? '（上传号 ' + ui + '）' : '') + '\n最新：' + (release.RELEASES[0] ? release.RELEASES[0].s : ''),
      showCancel: false, confirmText: '知道了'
    });
  },

  exportData() {
    const dump = { logs: store.getLogs(), train: store.getTrain(), profile: store.getProfile(), settings: store.getSettings(), tomb: store.getTomb() };
    wx.setClipboardData({ data: JSON.stringify(dump), success: () => wx.showToast({ title: '已复制到剪贴板', icon: 'none' }) });
  },

  importData() {
    wx.getClipboardData({
      success: (r) => {
        let obj = null;
        try { obj = JSON.parse(r.data); } catch (e) { obj = null; }
        if (!obj || (!obj.logs && !obj.train)) { wx.showToast({ title: '剪贴板不是有效数据', icon: 'none' }); return; }
        wx.showModal({
          title: '覆盖导入',
          content: '会用剪贴板数据覆盖本机的记录与训练数据，确定继续？',
          confirmText: '导入',
          success: (m) => {
            if (!m.confirm) return;
            if (obj.logs) store.setLogs(obj.logs);
            if (obj.train) store.setTrain(obj.train);
            if (obj.profile) store.setProfile(obj.profile);
            if (obj.settings) store.setSettings(obj.settings);
            if (obj.tomb) store.setTomb(obj.tomb);
            (obj.logs || []).forEach(l => { if (l && l.id) store.markDirty('logs', l.id); });
            ((obj.train || {}).records || []).forEach(r => { if (r && r.uid) store.markDirty('train', r.uid); });
            ((obj.train || {}).cardio || []).forEach(r => { if (r && r.uid) store.markDirty('train', r.uid); });
            store.markDirty('snap', 'trainmeta');
            sync.flush();
            this.refresh();
            wx.showToast({ title: '已导入', icon: 'none' });
          }
        });
      }
    });
  },

  toggleSyncAuto(e) {
    const cfg = store.getSettings() || {};
    cfg.syncAuto = !!e.detail.value;
    store.setSettings(cfg);
    this.setData({ syncAuto: cfg.syncAuto });
    if (cfg.syncAuto) sync.boot(true).then(() => this.refresh());
    wx.showToast({ title: cfg.syncAuto ? '自动同步已开' : '自动同步已关', icon: 'none' });
  },
  pushCloud() {
    if (!this.data.cloudReady) { wx.showModal({ title: '云开发未配置', content: '先在 app.js 填 CLOUD_ENV 并部署云函数。', showCancel: false }); return; }
    if (this.data.busy) return;
    this.setData({ busy: true });
    sync.pushAll()
      .then(r => {
        this.setData({ busy: false });
        if (!r || !r.ok) {
          wx.showModal({ title: '上传失败', content: String((r && r.error) || '云函数未返回成功（检查 syncPush 是否已部署）'), showCancel: false });
        } else {
          const left = Number(r.remaining) || 0;
          wx.showToast({ title: left ? ('已上传 · 待推 ' + left) : ('已上传' + (r.batches ? ' · ' + r.batches + ' 包' : '')), icon: 'none' });
        }
        this.refresh();
      })
      .catch(err => {
        this.setData({ busy: false });
        wx.showModal({ title: '上传失败', content: String((err && (err.errMsg || err.message)) || err), showCancel: false });
        console.warn('[sync] push', err);
      });
  },

  pullCloud() {
    if (!this.data.cloudReady) { wx.showModal({ title: '云开发未配置', content: '先在 app.js 填 CLOUD_ENV 并部署云函数。', showCancel: false }); return; }
    this.setData({ busy: true });
    sync.boot(true)
      .then(r => { this.setData({ busy: false }); this.refresh(); wx.showToast({ title: r && r.ok ? '已合并并上传' : '同步失败', icon: 'none' }); })
      .catch(err => { this.setData({ busy: false }); wx.showToast({ title: '拉取失败', icon: 'none' }); console.warn('[sync] pull', err); });
  },

  goPlan() { wx.navigateTo({ url: '/pages/plan/index' }); },
  goLibrary() { wx.navigateTo({ url: '/pages/library/index' }); },
  goImport() { wx.navigateTo({ url: '/pages/import/index' }); },
  goPage(e) { const url = e.currentTarget.dataset.url; if (url) wx.navigateTo({ url }); },

  clearAll() {
    wx.showModal({
      title: '清空本机数据',
      content: '会删掉本机所有记录与训练数据（云端不动），确定？',
      confirmText: '清空', confirmColor: '#E06E78',
      success: (r) => {
        if (!r.confirm) return;
        // 清空要留下墓碑，否则下次同步会把云端数据又拉回来
        const train = store.getTrain() || {};
        const tomb = (store.getTomb() || []).slice();
        (train.records || []).forEach(x => { if (x && x.uid) tomb.push({ k: 'train', u: x.uid, at: Date.now() }); });
        (train.cardio || []).forEach(x => { if (x && x.uid) tomb.push({ k: 'cardio', u: x.uid, at: Date.now() }); });
        (store.getLogs() || []).forEach(x => { if (x && x.id) tomb.push({ k: 'log', u: x.id, at: Date.now() }); });
        store.setLogs([]);
        store.setTrain({});
        store.setTomb(tomb);
        store.markDirty('snap', 'trainmeta');
        sync.flush();
        ui.warn();
        this.refresh();
        wx.showToast({ title: '已清空', icon: 'none' });
      }
    });
  }
});
