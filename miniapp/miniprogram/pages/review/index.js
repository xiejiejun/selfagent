const engine = require('../../libs/engine/index');
const store = require('../../libs/store/index');

Page({
  data: {
    date: '',
    label: '',
    stat: { sets: 0, total: 0, volume: 0, cardioMin: 0, n: 0 },
    names: [],
    yesterday: ''
  },

  onLoad(q) {
    const dk = q.date || engine.dayKey();
    const train = engine.ensureTrain(store.getTrain());
    const s = engine.dayStat(train, dk);
    const items = engine.dayItems(train, dk);
    const d = new Date(dk + 'T00:00:00');
    d.setDate(d.getDate() - 1);
    const yk = engine.dayKey(d);
    const ys = engine.dayStat(train, yk);
    this.setData({
      date: dk,
      label: engine.dateLabel(dk),
      stat: { sets: s.done, total: s.total, volume: s.volume, cardioMin: s.cardioMin, n: s.n },
      names: items.map(it => it.name + (it.type === 'cardio' ? ' ' + it.min + '′' : '')),
      yesterday: (ys.done || ys.cardioMin) ? '昨天：' + ys.done + '/' + ys.total + ' 组 · ' + ys.volume + ' kg' + (ys.cardioMin ? ' · 有氧 ' + ys.cardioMin + '′' : '') : '昨天：休息'
    });
  },

  goBody() { wx.navigateTo({ url: '/pages/body/index' }); },
  goReport() { wx.navigateTo({ url: '/pages/report/index' }); }
});
