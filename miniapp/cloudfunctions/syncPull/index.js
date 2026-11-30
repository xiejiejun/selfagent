// 下行同步：按水位拉增量，返回统一结构给 libs/sync 做 LWW 合并。
// 身份只认 cloud.getWXContext() 的 OPENID，天然按账号隔离。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const PAGE = 1000;
const SNAPS = ['profile', 'settings', 'trainmeta'];

async function fetchAll(coll, where) {
  const out = [];
  let skip = 0;
  for (let i = 0; i < 20; i++) {
    const r = await db.collection(coll).where(where).skip(skip).limit(PAGE).get();
    const rows = (r && r.data) || [];
    out.push.apply(out, rows);
    if (rows.length < PAGE) break;
    skip += PAGE;
  }
  return out;
}

// 换了设备也拉同一份数据：当前 openid 若被手机号绑到某个主身份，就按主身份读。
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

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const OWNER = await owner(OPENID);
  const since = event.since || {};
  const kinds = Array.isArray(event.kinds) && event.kinds.length
    ? event.kinds
    : ['logs', 'train', 'profile', 'settings', 'trainmeta'];
  const data = {};
  let metaTs = 0;

  for (const kind of kinds) {
    const sinceTs = Number(since[kind]) || 0;

    if (SNAPS.indexOf(kind) >= 0) {
      const rows = await fetchAll('snapshots', { _openid: OWNER, kind, ts: _.gt(sinceTs) });
      if (rows.length) {
        const row = rows[rows.length - 1];
        data[kind] = row.payload;
        if (kind === 'trainmeta') metaTs = Number(row.upd) || Number(row.ts) || 0;
      }
      continue;
    }

    if (kind === 'logs') {
      const rows = await fetchAll('events', { _openid: OWNER, kind: 'logs', ts: _.gt(sinceTs) });
      data.logs = rows.map(d => Object.assign({}, d.payload, { ts: d.ts }));
      continue;
    }

    if (kind === 'train') {
      const rows = await fetchAll('events', { _openid: OWNER, kind: 'train', ts: _.gt(sinceTs) });
      data.train = {
        records: rows.filter(d => d.sub !== 'cardio').map(d => Object.assign({}, d.payload, { ts: d.ts })),
        cardio: rows.filter(d => d.sub === 'cardio').map(d => Object.assign({}, d.payload, { ts: d.ts }))
      };
    }
  }

  const st = await db.collection('sync_state').doc(OWNER).get().catch(() => ({ data: null }));
  return { ok: true, serverTs: (st.data && st.data.ts) || Date.now(), metaTs, data };
};
