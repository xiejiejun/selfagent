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
const AI_TIMEOUT = 13000;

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

// 只保留描述性字段（名字/备选名/类别/脂肪/做法/容器/占比/份量），模型多给的热量一律丢掉
const CAT_OK = ['protein', 'staple', 'veg', 'fruit', 'dairy', 'fat', 'snack', 'dish', 'drink'];
const FAT_OK = ['low', 'mid', 'high'];
const COOK_OK = ['raw', 'steam', 'boil', 'stirfry', 'braise', 'fried', 'grill', 'mix'];
const BOX_OK = ['plate', 'bowl', 'box', 'cup', 'hand', 'spoon'];

function pick(v, ok, def) {
  const s = String(v || '').trim().toLowerCase();
  return ok.indexOf(s) >= 0 ? s : def;
}

function sanitizeList(j) {
  const rows = (j && j.items) || [];
  const out = [];
  rows.slice(0, 6).forEach(it => {
    if (!it) return;
    const name = String(it.name || '').replace(/\s+/g, '').slice(0, 20);
    if (!name) return;
    let conf = Number(it.confidence);
    if (!isFinite(conf)) conf = 0.6;
    conf = Math.max(0, Math.min(1, conf));
    const alts = (Array.isArray(it.alternatives) ? it.alternatives : [])
      .map(a => String(a || '').replace(/\s+/g, '').slice(0, 10))
      .filter(a => a && a !== name)
      .slice(0, 3);
    let ratio = Number(it.containerRatio);
    if (!isFinite(ratio) || ratio <= 0) ratio = 0;
    ratio = Math.max(0, Math.min(1, ratio));
    out.push({
      name,
      confidence: Math.round(conf * 100) / 100,
      alternatives: alts,
      category: pick(it.category, CAT_OK, ''),
      fatLevel: pick(it.fatLevel, FAT_OK, ''),
      cookMethod: pick(it.cookMethod, COOK_OK, ''),
      container: pick(it.container, BOX_OK, ''),
      containerRatio: Math.round(ratio * 100) / 100,
      portionHint: String(it.portionHint || it.portion || '').slice(0, 12)
    });
  });
  return out;
}

function visionPrompt() {
  return [
    '你在看一张饮食照片。只做一件事：把画面里看得见的每一样食物，描述成能查营养表的「结构化字段」。',
    '只输出 JSON，不要解释、不要代码块：',
    '{"isFood":true,"items":[{"name":"牛腩","alternatives":["炖牛肉","牛肉块"],"category":"protein","fatLevel":"high","cookMethod":"braise","container":"plate","containerRatio":0.5,"portionHint":"约半盘","confidence":0.85}],"note":""}',
    '规则：',
    '1. 逐个列出：主料、配菜、肉、调味料都算独立一项，最多 6 样；不要写复合名（别写「牛肉面」，拆成「面条」「牛肉」「红油辣子」）。',
    '2. name 用食物通用名，不超过 10 个字，别加括号备注（要写「番茄炒蛋」而不是「番茄炒蛋（少油）」）。',
    '3. alternatives 给 0-3 个你看图时想到的备选叫法（同义、俗称、缩写），不要和 name 重复，每个不超过 8 个字。',
    '4. category 只能取一个：protein(肉蛋鱼豆制品) / staple(米面主食) / veg(蔬菜菌菇) / fruit / dairy(奶制品) / fat(油坚果) / snack(糕点零食) / dish(汤羹混合菜) / drink。',
    '5. fatLevel 只能取 low/mid/high：看部位和油光，五花牛腩培根炸物给 high，鸡胸鱼肉豆腐给 low。',
    '6. cookMethod 只能取 raw/steam/boil/stirfry/braise/fried/grill/mix：炸煎酥给 fried，红烧卤焖炖给 braise，炒给 stirfry，蒸给 steam，煮汤粥给 boil，烤给 grill，凉拌生食给 raw，看不出来给 mix。',
    '7. container 是盛放容器，只能取 plate(餐盘) / bowl(碗) / box(打包盒) / cup(杯) / hand(手抓) / spoon(汤匙)；containerRatio 是食物占这个容器可见面积的比，0-1，估不准就给 0。',
    '8. portionHint 只写参照物（一掌心/一拳/一碗/一碟/一个），不知道就留空。',
    '9. confidence 是 0-1：看清了给 0.85 以上，拿不准 0.5-0.75，看不清 0.3-0.5。',
    '10. 【绝对禁止】不要输出热量、卡路里、蛋白质、脂肪、碳水、克数，一个字都不要写；营养由客户端另算。',
    '11. 画面不是食物 → {"isFood":false,"items":[]}。'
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
      // aiProxy 内部没有超时参数（Node 默认无限等），这一跳必须自己兜住：
      // 否则「云函数调云函数」double hop 会一路顶到平台 20 秒上限，客户端只看到 timeout。
      const call = cloud.callFunction({
        name: 'aiProxy',
        data: { messages: visionMessages, model: model || '', max_tokens: 420, temperature: 0.1 }
      }).catch(e => ({ result: { ok: false, error: (e && e.errMsg) || 'aiProxy 调用失败' } }));
      const guard = new Promise(resolve => setTimeout(
        () => resolve({ result: { ok: false, code: 'timeout', error: '识别超时' } }),
        AI_TIMEOUT));
      const r = await Promise.race([call, guard]);
      const out = (r && r.result) || {};
      if (!out.ok) {
        if (out.code === 'timeout') return { ok: false, code: 'timeout', error: '识别超时，重试或手动输入' };
        return { ok: false, code: 'nocfg', error: '视觉模型未配置：' + (out.error || '') };
      }
      return finish(out.text, hash, q);
    } catch (e) {
      return { ok: false, code: 'nocfg', error: '视觉模型未配置' };
    }
  }

  let text = '';
  try {
    const r = await post(base.replace(/\/$/, '') + '/chat/completions',
      { Authorization: 'Bearer ' + key },
      { model, messages: visionMessages, stream: false, temperature: 0.1, max_tokens: 420 },
      AI_TIMEOUT);
    text = (((r.choices || [])[0] || {}).message || {}).content || '';
  } catch (e) {
    const msg = String((e && e.message) || e);
    // 超时/网络失败：不计次，让用户重试
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|GETADDRINFO/i.test(msg)) {
      // 云端机房也解析不到 / 连不上这个域名 → 不是慢，是端点本身不可达，必须换地址
      return { ok: false, code: 'dns', error: '云端连不上模型域名（AI_BASE_URL 不可达）' };
    }
    if (/timeout|ETIMEDOUT|ERR_CONNECTION_TIMED_OUT/i.test(msg)) return { ok: false, code: 'timeout', error: '识别超时，重试或手动输入' };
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
