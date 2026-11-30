// 上行同步：把本机状态拆成实体级事件写进云数据库，便于增量拉取与 LWW 合并。
// 集合：events（logs / train 实体）、snapshots（profile / settings / trainmeta 快照）、sync_state（每用户水位）
// 用户归属统一用 cloud.getWXContext() 里的 OPENID，客户端传什么都不可信。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const COLLS = ['events', 'snapshots', 'sync_state'];
const SNAPS = ['profile', 'settings', 'trainmeta'];
const PAR = 8; // 并发写度：云函数超时只有 3s，串行 IO 是主要耗时来源
const BUDGET = 2200; // 单次调用的软预算（ms），到点收尾，剩下的交给客户端下一包

// 换了设备也认同一份数据：当前 openid 若被手机号绑到某个主身份，就写到主身份名下。
// 没绑过手机号时原样返回 OPENID，老数据零迁移。
async function owner(openid) {
  try {
    const r = await db.collection('users').where({ boundOpenids: openid }).limit(5).get();
    const list = (r && r.data) || [];
    if (!list.length) return openid;
    // 自己名下就有一份空间（比如「另存新空间」）时优先用自己的，避免一个身份挂两份
    const own = list.filter(u => u._openid === openid)[0];
    return (own || list[0])._openid;
  } catch (e) { /* users 还没建时按原身份 */ }
  return openid;
}

async function ensureColl(name) {
  try { await db.createCollection(name); } catch (e) { /* 已存在时会报错，忽略 */ }
}

async function put(coll, id, data) {
  try {
    await db.collection(coll).doc(id).set({ data });
  } catch (e) {
    try {
      await ensureColl(coll);
      await db.collection(coll).doc(id).set({ data });
    } catch (e2) {
      try { await db.collection(coll).add({ data: Object.assign({ _id: id }, data) }); } catch (e3) { /* 集合未建时静默 */ }
    }
  }
}

// 分批并发执行；超过预算就不再派新活，返回 left 让客户端下包补
async function runAll(ops, t0, left) {
  for (let i = 0; i < ops.length; i += PAR) {
    if (t0 && Date.now() - t0 > BUDGET) {
      if (left) left.n = ops.length - i;
      return;
    }
    await Promise.all(ops.slice(i, i + PAR).map(fn => fn()));
  }
}

exports.main = async (event) => {
  const t0 = Date.now();
  const { OPENID } = cloud.getWXContext();
  const OPENID0 = await owner(OPENID);
  const now = t0;
  const states = event.states || {};
  const tomb = Array.isArray(event.tomb) ? event.tomb : [];
  const kinds = [];
  const ops = [];
  const written = { logs: [], train: [], snap: [] };

  // 墓碑先做，且并发：以前是每条 2 次串行 remove，几十条墓碑就能把整包顶到 3s 超时
  const drops = [];
  for (const t of tomb) {
    if (!t || !t.u) continue;
    drops.push(() => db.collection('events').doc(OPENID0 + '_train_' + t.u).remove().catch(() => {}));
    drops.push(() => db.collection('events').doc(OPENID0 + '_logs_' + t.u).remove().catch(() => {}));
  }
  if (drops.length) await runAll(drops, t0);

  // 日志：按 id 存实体
  if (Array.isArray(states.logs)) {
    kinds.push('logs');
    for (const l of states.logs) {
      if (!l || !l.id) continue;
      const ts = Number(l.ts) || (l.time ? Date.parse(l.time) : 0) || now;
      const oid = OPENID0 + '_logs_' + l.id;
      ops.push({ kind: 'logs', key: String(l.id), fn: () => put('events', oid, {
        _openid: OPENID0, kind: 'logs', id: l.id, payload: l, ts, at: now
      }) });
    }
  }

  // 训练：records / cardio 分实体存，uid 为键
  if (states.train && typeof states.train === 'object') {
    kinds.push('train');
    const arr = [];
    (states.train.records || []).forEach(r => arr.push({ sub: 'records', item: r }));
    (states.train.cardio || []).forEach(c => arr.push({ sub: 'cardio', item: c }));
    for (const row of arr) {
      const item = row.item;
      if (!item || !item.uid) continue;
      const ts = Number(item.ts) || now;
      const oid = OPENID0 + '_train_' + item.uid;
      ops.push({ kind: 'train', key: String(item.uid), fn: () => put('events', oid, {
        _openid: OPENID0, kind: 'train', sub: row.sub, uid: item.uid, payload: item, ts, at: now
      }) });
    }
  }

  // 快照：profile / settings / trainmeta（收藏、自定义动作、别名）
  for (const k of SNAPS) {
    if (states[k] == null) continue;
    kinds.push(k);
    const upd = k === 'trainmeta' ? (Number(event.metaTs) || now) : now;
    const payload = states[k];
    ops.push({ kind: 'snap', key: k, fn: () => put('snapshots', OPENID0 + '_' + k, {
      _openid: OPENID0, kind: k, payload, ts: now, upd
    }) });
  }

  // 写到预算为止；没轮到的留给客户端下一包，避免整包超时白干
  const left = { n: 0 };
  const done = [];
  const flushSlice = async (slice) => {
    await Promise.all(slice.map(o => o.fn()));
    slice.forEach(o => done.push(o));
  };
  for (let i = 0; i < ops.length; i += PAR) {
    if (Date.now() - t0 > BUDGET) { left.n = ops.length - i; break; }
    await flushSlice(ops.slice(i, i + PAR));
  }

  // 哪些实体确实落库了：客户端只清这些脏键
  const ok = k => done.some(o => o.kind === k);
  if (kinds.indexOf('logs') >= 0 && ok('logs')) written.logs = done.filter(o => o.kind === 'logs').map(o => o.key);
  if (kinds.indexOf('train') >= 0 && ok('train')) written.train = done.filter(o => o.kind === 'train').map(o => o.key);
  written.snap = done.filter(o => o.kind === 'snap').map(o => o.key);

  // 水位：有没写完的就不推进到 now，让客户端下一包继续
  await put('sync_state', OPENID0, { _openid: OPENID0, ts: now, kinds });

  return { ok: true, serverTs: now - (left.n ? 1000 : 0), pushed: kinds, written, left: left.n, ms: Date.now() - t0 };
};
