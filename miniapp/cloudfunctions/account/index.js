// 手机号「跨设备认领」：openid 仍是唯一主身份，手机号只把多个 openid 关联到同一个人。
// users 集合：_id/_openid = 主身份 openid，phone(脱敏)/phoneHash(索引)，boundOpenids 追加设备。
// 明文手机号不落库：下发用它做临时变量，库里只留 sha256 与 138****。
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const crypto = require('crypto');
const https = require('https');

const SALT = process.env.PHONE_SALT || 'selfagent-phone-v1';
const TTL = 5 * 60 * 1000;   // 验证码 5 分钟有效
const GAP = 60 * 1000;       // 60 秒重发节流
const TRY_MAX = 5;

const h = s => crypto.createHash('sha256').update(String(s) + '|' + SALT).digest('hex');
const mask = p => String(p).replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2');
const err = (code, extra) => Object.assign({ ok: false, code }, extra || {});

async function ensure(name) { try { await db.createCollection(name); } catch (e) {} }

async function byPhone(phoneHash) {
  await ensure('users');
  const r = await db.collection('users').where({ phoneHash }).limit(1).get().catch(() => ({ data: [] }));
  return (r.data && r.data[0]) || null;
}

async function mine(openid) {
  await ensure('users');
  const a = await db.collection('users').where({ boundOpenids: openid }).limit(1).get().catch(() => ({ data: [] }));
  if (a.data && a.data[0]) return a.data[0];
  const b = await db.collection('users').doc(openid).get().catch(() => ({ data: null }));
  return b && b.data ? b.data : null;
}

// 把当前 openid 挂到目标用户（换设备 / 首绑）
async function attach(doc, openid, phone, phoneHash) {
  const list = (doc.boundOpenids || []).slice();
  if (list.indexOf(openid) < 0) list.push(openid);
  const data = { boundOpenids: list, updatedAt: Date.now() };
  if (phone) { data.phone = mask(phone); data.phoneHash = phoneHash; data.updatedAt = Date.now(); }
  await db.collection('users').doc(doc._id).update({ data }).catch(async () => {
    await db.collection('users').add({ data: Object.assign({ _id: doc._id }, doc, data) });
  });
  return list;
}

async function create(openid, phone, phoneHash) {
  const doc = {
    _openid: openid,
    phone: mask(phone),
    phoneHash,
    boundOpenids: [openid],
    updatedAt: Date.now()
  };
  await db.collection('users').add({ data: doc }).catch(async () => {
    await db.collection('users').doc(openid).set({ data: doc }).catch(() => {});
  });
  return doc;
}

// 一份真实数据的分量：弹「要不要合并」得有数字才说得动
const DAY = 24 * 3600 * 1000;

async function statsOf(openid) {
  const q = (kind) => db.collection('events').where({ _openid: openid, kind }).count()
    .then(r => (r && r.total) || 0).catch(() => 0);
  const last = await db.collection('events').where({ _openid: openid, kind: 'train' })
    .orderBy('ts', 'desc').limit(1).get().catch(() => ({ data: [] }));
  const ts = (last.data && last.data[0] && Number(last.data[0].ts)) || 0;
  const train = await q('train');
  const log = await q('logs');
  let lastDay = '';
  if (ts) {
    const d = new Date(ts + 8 * 3600 * 1000); // 报北京时间那天
    lastDay = d.toISOString().slice(5, 10);
  }
  return { train, log, total: train + log, lastDay };
}

// 把 openid 从同一号码的所有空间里摘掉（另存 / 切换前先断开，避免一个身份挂两份）
async function detach(phoneHash, openid) {
  const r = await db.collection('users').where({ phoneHash }).limit(10).get().catch(() => ({ data: [] }));
  for (const d of (r.data || [])) {
    const list = (d.boundOpenids || []).filter(x => x !== openid);
    if (list.length === (d.boundOpenids || []).length) continue;
    await db.collection('users').doc(d._id).update({ data: { boundOpenids: list, updatedAt: Date.now() } }).catch(() => {});
  }
}

// 另存一份：当前 openid 自成一个空间，号码仍绑着，旧空间一动不动
async function createSpace(openid, phone, phoneHash) {
  const doc = {
    _openid: openid,
    phone: mask(phone),
    phoneHash,
    boundOpenids: [openid],
    secondary: true,
    updatedAt: Date.now()
  };
  await db.collection('users').doc(openid).set({ data: doc }).catch(async () => {
    await db.collection('users').add({ data: Object.assign({ _id: openid }, doc) }).catch(() => {});
  });
  return doc;
}

/* ---------- 腾讯云短信（TC3-HMAC-SHA256），未配环境变量则明确报未开通 ---------- */
function tencentSms(phone, code) {
  const sid = process.env.SMS_SECRET_ID;
  const skey = process.env.SMS_SECRET_KEY;
  const appid = process.env.SMS_APP_ID;
  const sign = process.env.SMS_SIGN;
  const tpl = process.env.SMS_TEMPLATE_ID;
  if (!sid || !skey || !appid || !sign || !tpl) return Promise.resolve(err('sms_unconfigured'));
  const host = 'sms.tencentcloudapi.com';
  const body = JSON.stringify({
    PhoneNumberSet: ['+86' + phone],
    SmsSdkAppId: appid,
    SignName: sign,
    TemplateId: tpl,
    TemplateParamSet: [code, '5']
  });
  const ts = Math.floor(Date.now() / 1000);
  const date = new Date(ts * 1000).toISOString().slice(0, 10);
  const hh = s => crypto.createHmac('sha256', s);
  const canon = ['POST', '/', '', 'content-type:application/json; charset=utf-8', 'host:' + host, '', 'content-type;host', crypto.createHash('sha256').update(body).digest('hex')].join('\n');
  const scope = date + '/sms/tc3_request';
  const sts = ['TC3-HMAC-SHA256', ts, scope, crypto.createHash('sha256').update(canon).digest('hex')].join('\n');
  const kd = hh('TC3' + skey).update(date).digest();
  const ks = hh(kd).update('sms').digest();
  const kk = hh(ks).update('tc3_request').digest();
  const sig = hh(kk).update(sts).digest('hex');
  const auth = 'TC3-HMAC-SHA256 Credential=' + sid + '/' + scope + ', SignedHeaders=content-type;host, Signature=' + sig;
  return new Promise(resolve => {
    const req = https.request({
      host, method: 'POST', path: '/',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        Host: host, Authorization: auth, 'X-TC-Action': 'SendSms', 'X-TC-Version': '2021-01-11',
        'X-TC-Timestamp': String(ts), 'X-TC-Region': 'ap-guangzhou'
      }
    }, res => {
      let b = '';
      res.on('data', d => { b += d; });
      res.on('end', () => {
        let j = {};
        try { j = JSON.parse(b); } catch (e) {}
        const r = (j && j.Response) || {};
        if (r.SendStatusSet && r.SendStatusSet[0] && r.SendStatusSet[0].Code === 'Ok') resolve({ ok: true });
        else resolve(err('sms_fail', { detail: (r.Error || (r.SendStatusSet && r.SendStatusSet[0] && r.SendStatusSet[0].Message) || '').slice(0, 80) }));
      });
    });
    req.on('error', e => resolve(err('sms_fail', { detail: String((e && e.message) || e).slice(0, 60) })));
    req.write(body);
    req.end();
  });
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const action = event.action || 'me';

  // 当前身份属于谁：绑过手机就用主身份那份
  if (action === 'me') {
    const d = await mine(OPENID);
    return {
      ok: true,
      phone: (d && d.phone) || '',
      bound: (d && d.boundOpenids) ? d.boundOpenids.length : 1,
      primary: (d && d._openid) || OPENID,
      self: !!(d && d._openid === OPENID)
    };
  }

  // 一键授权手机号（getPhoneNumber 的 code 换号码，服务端校验，无需短信）
  if (action === 'bind') {
    const code = String(event.phoneCode || '');
    if (!code) return err('no_code');
    let phone = '';
    try {
      const r = await cloud.openapi.phonenumber.getPhoneNumber({ code });
      phone = (r && r.phoneInfo && r.phoneInfo.purePhoneNumber) || '';
    } catch (e) {
      return err('phone_api_fail', { detail: String((e && e.errMsg) || (e && e.message) || e).slice(0, 80) });
    }
    if (!phone) return err('phone_api_fail');
    const phoneHash = h(phone);
    const ex = await byPhone(phoneHash);
    if (ex) {
      await attach(ex, OPENID, phone, phoneHash);
      return { ok: true, phone: mask(phone), merged: true };
    }
    const own = await mine(OPENID);
    if (own) await attach(own, OPENID, phone, phoneHash);
    else await create(OPENID, phone, phoneHash);
    return { ok: true, phone: mask(phone), merged: false };
  }

  // 验证码：60 秒节流 + 5 分钟有效，明文不落库
  if (action === 'send') {
    const phone = String(event.phone || '');
    if (!/^1\d{10}$/.test(phone)) return err('bad_phone');
    const phoneHash = h(phone);
    await ensure('codes');
    const old = await db.collection('codes').doc(phoneHash).get().catch(() => ({ data: null }));
    const row = old && old.data;
    if (row && row.at && Date.now() - row.at < GAP) {
      return err('too_fast', { wait: Math.ceil((GAP - (Date.now() - row.at)) / 1000) });
    }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const data = { phoneHash, codeHash: h(code), exp: Date.now() + TTL, tries: 0, at: Date.now() };
    await db.collection('codes').doc(phoneHash).set({ data }).catch(async () => {
      await db.collection('codes').add({ data: Object.assign({ _id: phoneHash }, data) }).catch(() => {});
    });
    const r = await tencentSms(phone, code);
    if (!r.ok) {
      // 没发出去就别留码：不然库里躺着一个永远收不到的验证码
      await db.collection('codes').doc(phoneHash).remove().catch(() => {});
      return r;
    }
    return { ok: true, wait: Math.ceil(GAP / 1000) };
  }

  // 验证码绑定 / 换设备找回：号码已有主人就追加本机，没有就建一份
  if (action === 'claim') {
    const phone = String(event.phone || '');
    const code = String(event.code || '');
    if (!/^1\d{10}$/.test(phone)) return err('bad_phone');
    if (!/^\d{6}$/.test(code)) return err('bad_code');
    const phoneHash = h(phone);
    const old = await db.collection('codes').doc(phoneHash).get().catch(() => ({ data: null }));
    const row = old && old.data;
    if (!row) return err('no_code');
    if (Date.now() > Number(row.exp || 0)) return err('code_expired');
    if (Number(row.tries || 0) >= TRY_MAX) return err('too_many');
    if (String(row.codeHash) !== h(code)) {
      await db.collection('codes').doc(phoneHash).update({ data: { tries: Number(row.tries || 0) + 1 } }).catch(() => {});
      return err('wrong_code');
    }
    // 校验通过但先不删码：如果撞上「有旧数据」，还要等用户选合并 / 另存再回来用同一个码
    const ex = await byPhone(phoneHash);
    if (ex) {
      const st = await statsOf(ex._openid);
      const localTrain = Math.max(0, Number(event.localTrain) || 0);
      const localLog = Math.max(0, Number(event.localLog) || 0);
      const localHas = localTrain + localLog > 0;
      // 只有「旧空间有真实数据 + 本机也有数据」才值得问一次；任一边空就直接走默认路径
      if (!event.mode && st.total > 0 && localHas) {
        return {
          ok: false, code: 'conflict', phone: mask(phone),
          stats: {
            lastDay: st.lastDay, trainCount: st.train, logCount: st.log,
            localTrain, localLog
          }
        };
      }
      if (event.mode === 'new') {
        await detach(phoneHash, OPENID);
        await createSpace(OPENID, phone, phoneHash);
        await db.collection('codes').doc(phoneHash).remove().catch(() => {});
        return { ok: true, phone: mask(phone), merged: false, secondary: true, space: OPENID };
      }
      const list = await attach(ex, OPENID, phone, phoneHash);
      await db.collection('codes').doc(phoneHash).remove().catch(() => {});
      return { ok: true, phone: mask(phone), merged: true, devices: list.length, space: ex._openid, stats: st };
    }
    await create(OPENID, phone, phoneHash);
    await db.collection('codes').doc(phoneHash).remove().catch(() => {});
    return { ok: true, phone: mask(phone), merged: false, devices: 1, space: OPENID };
  }

  // 该号码下有哪些数据空间（含各自的量，供设置页「切换」）
  if (action === 'spaces') {
    const d = await mine(OPENID);
    if (!d || !d.phoneHash) return { ok: true, spaces: [] };
    const r = await db.collection('users').where({ phoneHash: d.phoneHash }).limit(10).get().catch(() => ({ data: [] }));
    const rows = (r.data || []).filter(x => (x.boundOpenids || []).length || x.secondary);
    const out = [];
    for (const x of rows) {
      const st = await statsOf(x._openid);
      out.push({
        id: x._openid, self: x._openid === OPENID, secondary: !!x.secondary,
        lastDay: st.lastDay, trainCount: st.train, logCount: st.log, total: st.total
      });
    }
    return { ok: true, phone: d.phone || '', current: d._openid, spaces: out };
  }

  // 切到某个数据空间：先把自己从同号码所有空间摘掉，再挂到目标
  if (action === 'switch') {
    const id = String(event.id || '');
    if (!id) return err('bad_space');
    const me0 = await mine(OPENID);
    if (!me0 || !me0.phoneHash) return err('not_bound');
    const target = await db.collection('users').doc(id).get().catch(() => ({ data: null }));
    const t = target && target.data;
    if (!t || t.phoneHash !== me0.phoneHash) return err('bad_space');
    await detach(me0.phoneHash, OPENID);
    await attach(t, OPENID, '', '');
    return { ok: true, space: id, phone: t.phone || '' };
  }

  return err('bad_action');
};
