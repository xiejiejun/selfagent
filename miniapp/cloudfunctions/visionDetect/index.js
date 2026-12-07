// visionDetect：图片 → 食材清单（只出名字 + 置信度，绝不输出热量/宏量）
// 三条硬约束：
//   1. 返回值只保留 name / confidence / portionHint 三个字段，模型多给的数值一律丢弃。
//   2. 同图缓存（vision_cache，30 天），缓存命中不计限流。
//   3. 每用户每天 30 次（vision_quota），超限直接返回 quota，不调模型。
const cloud = require('wx-server-sdk');
const crypto = require('crypto');
const https = require('https');
const { URL } = require('url');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();

const DAILY_LIMIT = 30;
const CACHE_DAYS = 30;
const AI_TIMEOUT = 12000;

function post(url, headers, body, timeout) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
      timeout: timeout || AI_TIMEOUT
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error('bad json: ' + buf.slice(0, 160))); }
        } else {
          reject(new Error('http ' + res.statusCode + ': ' + buf.slice(0, 160)));
        }
      });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.write(JSON.stringify(body));
    req.end();
  });
}

function md5(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

function todayKey() {
  const d = new Date(Date.now() + 8 * 3600e3); // 固定北京时间
  const p = n => String(n).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}

// 只保留名字/置信度/份量提示，模型多给的热量一律丢掉
function sanitizeList(j) {
  const rows = (j && j.items) || [];
  const out = [];
  rows.slice(0, 8).forEach(it => {
    if (!it) return;
    const name = String(it.name || '').replace(/\s+/g, '').slice(0, 20);
    if (!name) return;
    let conf = Number(it.confidence);
    if (!isFinite(conf)) conf = 0.6;
    conf = Math.max(0, Math.min(1, conf));
    out.push({
      name,
      confidence: Math.round(conf * 100) / 100,
      portionHint: String(it.portionHint || it.portion || '').slice(0, 12)
    });
  });
  return out;
}

function visionPrompt() {
  return [
    '你在看一张饮食照片。只做一件事：列出画面里看得见的每一样食物。',
    '只输出 JSON，不要解释、不要代码块：',
    '{"isFood":true,"items":[{"name":"鸡胸肉","confidence":0.9,"portionHint":"一掌心"}],"note":""}',
    '规则：',
    '1. 逐个列出：主料、配菜、肉、调味料都算独立一项，最多 8 样；不要写复合名（别写「牛肉面」，拆成「面条」「牛肉」「红油辣子」）。',
    '2. name 用食物通用名，不超过 10 个字；带做法的可以写做法（如「红烧牛肉」）。',
    '3. confidence 是 0-1：看清了给 0.85 以上，拿不准 0.5-0.75，看不清 0.3-0.5。',
    '4. portionHint 只写参照物（一掌心/一拳/一碗/一碟/一个），不知道就留空。',
    '5. 【绝对禁止】不要输出热量、卡路里、蛋白质、脂肪、碳水、克数，一个字都不要写；营养由客户端另算。',
    '6. 画面不是食物 → {"isFood":false,"items":[]}。'
  ].join('\n');
}

function extractJson(text) {
  const s = String(text || '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch (e) { return null; }
}

async function readCache(key) {
  try {
    const r = await db.collection('vision_cache').doc(key).get();
    const d = r && r.data;
    if (!d) return null;
    if (Date.now() - (Number(d.at) || 0) > CACHE_DAYS * 864e5) return null;
    return Array.isArray(d.items) ? d.items : null;
  } catch (e) { return null; }
}

async function writeCache(key, items) {
  try {
    await db.collection('vision_cache').doc(key).set({
      data: { items, at: Date.now(), exp: Date.now() + CACHE_DAYS * 864e5 }
    });
  } catch (e) {
    // 集合不存在/权限不足：缓存失效但不影响主流程
  }
}

async function checkQuota(openid) {
  const key = openid + '_' + todayKey();
  try {
    const r = await db.collection('vision_quota').doc(key).get();
    const n = Number((r && r.data && r.data.n) || 0);
    return { key, used: n, over: n >= DAILY_LIMIT };
  } catch (e) {
    return { key, used: 0, over: false };
  }
}

async function bumpQuota(key, used) {
  try {
    await db.collection('vision_quota').doc(key).set({ data: { n: used + 1, at: Date.now() } });
  } catch (e) {}
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const fileID = String((event && event.fileID) || '');
  if (!fileID) return { ok: false, code: 'nofile', error: '缺少图片' };

  let buf;
  try {
    const f = await cloud.downloadFile({ fileID });
    buf = f.fileContent;
  } catch (e) {
    return { ok: false, code: 'download', error: '图片读取失败' };
  }
  if (!buf || !buf.length) return { ok: false, code: 'download', error: '图片为空' };

  // 客户端开关：visionCache / visionQuota 可单独关，关掉就当没有这层
  const useCache = event.cache !== false;
  const useQuota = event.quota !== false;

  const hash = md5(buf);
  const cached = useCache ? await readCache(hash) : null;
  if (cached) return { ok: true, cached: true, items: cached };

  const q = useQuota ? await checkQuota(OPENID) : { key: '', used: 0, over: false };
  if (q.over) return { ok: false, code: 'quota', error: '今天的识别次数用完了，明天再来' };

  const base = process.env.AI_BASE_URL;
  const key = process.env.AI_API_KEY;
  // 视觉单独一个模型名：AI_MODEL 是文本模型时不会误用；没配就退回 AI_MODEL
  const model = process.env.AI_VISION_MODEL || process.env.AI_MODEL;
  const dataUrl = 'data:image/jpeg;base64,' + buf.toString('base64');
  const visionMessages = [{
    role: 'user',
    content: [{ type: 'text', text: visionPrompt() }, { type: 'image_url', image_url: { url: dataUrl } }]
  }];

  // 本函数没配环境变量时，借 aiProxy（它已有 AI_BASE_URL/AI_API_KEY），零额外配置
  if (!base || !key) {
    try {
      const r = await cloud.callFunction({
        name: 'aiProxy',
        data: { messages: visionMessages, model: model || '', max_tokens: 400, temperature: 0.1 }
      });
      const out = (r && r.result) || {};
      if (!out.ok) return { ok: false, code: 'nocfg', error: '视觉模型未配置：' + (out.error || '') };
      return finish(out.text, hash, q);
    } catch (e) {
      return { ok: false, code: 'nocfg', error: '视觉模型未配置' };
    }
  }

  let text = '';
  try {
    const r = await post(base.replace(/\/$/, '') + '/chat/completions',
      { Authorization: 'Bearer ' + key },
      { model, messages: visionMessages, stream: false, temperature: 0.1, max_tokens: 400 },
      AI_TIMEOUT);
    text = (((r.choices || [])[0] || {}).message || {}).content || '';
  } catch (e) {
    const msg = String((e && e.message) || e);
    // 超时/网络失败：不计次，让用户重试
    if (/timeout/i.test(msg)) return { ok: false, code: 'timeout', error: '识别超时，重试或手动输入' };
    return { ok: false, code: 'fail', error: '识别服务暂时不可用' };
  }

  return finish(text, hash, q);

  // 统一收尾：解析 → 只留名字 → 写缓存 → 计次。两条调用通道（自带环境变量 / 借 aiProxy）共用
  async function finish(raw, md5hash, quota) {
    const j = extractJson(raw);
    if (!j) return { ok: false, code: 'format', error: '识别结果格式异常' };
    if (j.isFood === false) return { ok: true, cached: false, items: [], notFood: true };

    const items = sanitizeList(j);
    if (!items.length) return { ok: true, cached: false, items: [], notFood: true };

    if (useCache) await writeCache(md5hash, items);
    if (useQuota) await bumpQuota(quota.key, quota.used);
    return { ok: true, cached: false, items };
  }
};
