// 手机号「跨设备认领」客户端：openid 仍是主身份，这里只负责把号码挂上去 / 认领回来。
// 所有校验在云函数 account 里做，本机不存明文手机号，只留脱敏后的展示值。
function call(data) {
  if (!(wx.cloud && wx.cloud.callFunction)) return Promise.reject(new Error('云开发未初始化'));
  return wx.cloud.callFunction({ name: 'account', data: data || {} })
    .then(r => (r && r.result) || {}, e => ({ ok: false, code: 'net', detail: String((e && e.errMsg) || e).slice(0, 80) }));
}

function me() { return call({ action: 'me' }); }
function bind(phoneCode) { return call({ action: 'bind', phoneCode: phoneCode }); }
function send(phone) { return call({ action: 'send', phone: phone }); }

// mode: '' 先探一次（撞上有旧数据且本机也有数据时会回 conflict）；'merge' 合并；'new' 另存新空间
function claim(phone, code, mode) {
  const c = localCounts();
  return call({
    action: 'claim', phone, code,
    mode: mode || '',
    localTrain: c.train, localLog: c.log
  });
}

function spaces() { return call({ action: 'spaces' }); }

// 本机现在有多少条真实数据：决定要不要弹「合并/另存」
function localCounts() {
  try {
    const store = require('../store/index');
    const t = store.getTrain() || {};
    return {
      train: ((t.records || []).length + (t.cardio || []).length),
      log: (store.getLogs() || []).length
    };
  } catch (e) { return { train: 0, log: 0 }; }
}

// 切数据空间：先把本机改动推上去（别丢），再清本机实体与水位，最后整库按新空间重拉
function switchSpace(id) {
  const sync = require('../sync/index');
  const store = require('../store/index');
  return sync.pushAll().then(() => {
    store.setLogs([]);
    store.setTrain({});
    store.setTomb([]);
    store.setSyncState({});
    return sync.boot(true);
  });
}

// 认领成功后整库重拉一次：先按主身份把云端数据落本机，再把本机改过的推上去
function resync() {
  try {
    const sync = require('../sync/index');
    return sync.boot(true);
  } catch (e) { return Promise.resolve({ ok: false, error: String(e && e.message) }); }
}

// 云端返回码 → 人话
const MSG = {
  bad_phone: '手机号看着不对',
  bad_code: '验证码是 6 位数字',
  no_code: '还没发验证码',
  code_expired: '验证码过期了，重新发一次',
  wrong_code: '验证码不对',
  too_many: '试太多次了，重新发一个',
  too_fast: '刚发过，等一会儿再发',
  sms_unconfigured: '短信通道还没开通，先用下面的一键绑定',
  sms_fail: '短信没发出去，稍后重试',
  phone_api_fail: '手机号授权没成功，可以换验证码方式',
  net: '网络不太顺，稍后再试'
};

function say(r) {
  if (!r) return '没拿到云端回应';
  if (r.ok) return '';
  return MSG[r.code] || ('没成功：' + (r.code || '未知'));
}

module.exports = { me, bind, send, claim, resync, say };
