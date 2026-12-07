// 공용 도우미: 저장소(Upstash Redis REST), 로그인 쿠키, 비밀번호 해시, 설정 기본값·검증
const crypto = require('crypto');

const P = 'tsd:'; // 같은 Redis를 다른 앱과 나눠 쓰므로 모든 키 앞에 붙인다
const R_URL = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const R_TOKEN = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const hasStore = () => !!(R_URL() && R_TOKEN());

async function redis(cmd) {
  if (!hasStore()) throw new Error('store not configured');
  const r = await fetch(R_URL(), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + R_TOKEN(), 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error('redis: ' + (j.error || r.status));
  return j.result;
}

// ---- 로그인 쿠키 ----
const SECRET = () => process.env.SESSION_SECRET || '';
const sign = (v) => crypto.createHmac('sha256', SECRET()).update(v).digest('hex');
const COOKIE = 'tsd_s';

function makeSession(name) {
  const exp = Date.now() + 30 * 864e5;
  const body = Buffer.from(name, 'utf8').toString('base64url') + '.' + exp;
  return body + '.' + sign('tsd.' + body);
}

function readSession(req) {
  if (!SECRET()) return null;
  const c = (req.headers.cookie || '').split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  if (!c) return null;
  const parts = c.slice(COOKIE.length + 1).split('.');
  if (parts.length !== 3) return null;
  const [n, exp, sig] = parts;
  if (!(Number(exp) > Date.now())) return null;
  const good = sign('tsd.' + n + '.' + exp);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try { return Buffer.from(n, 'base64url').toString('utf8'); } catch (e) { return null; }
}

function sessionCookie(value, maxAgeSec) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

// ---- 비밀번호 ----
function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 32).toString('hex');
  return { salt, hash };
}
function checkPassword(pw, rec) {
  if (!rec || typeof pw !== 'string') return false;
  const { hash } = hashPassword(pw, rec.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(rec.hash, 'hex'));
}
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

// ---- 설정 ----
const LANGS = ['ko', 'en', 'ko+en'];
function defaultSettings() {
  return {
    accounts: { ig: { handle: '' }, x: { handle: '' } },
    caption: {
      ig: { lang: 'ko+en' },
      x: { lang: 'en' },
      tone: '친근하고 가볍게',
      hashtagCount: 5,
      fixedTags: [],
      bannedWords: [],
      fixedLine: '',
      emoji: '보통',
    },
    schedule: { time: '19:00', perDay: 1 },
    auto: { enabled: false, streak: 0, target: 20 },
  };
}

const cleanHandle = (h) => String(h || '').trim().replace(/^@/, '');
const HANDLE = /^[A-Za-z0-9._]{0,30}$/;
const cleanList = (v, max) => (Array.isArray(v) ? v : String(v || '').split(/[,\n]/))
  .map((s) => String(s).trim()).filter(Boolean).slice(0, max).map((s) => s.slice(0, 40));

// 화면에서 보낸 설정을 검증해 기존 설정에 합친다. 잘못된 값이면 오류 메시지를 던진다.
function mergeSettings(cur, inp) {
  const s = JSON.parse(JSON.stringify(cur || defaultSettings()));
  inp = inp || {};
  if (inp.accounts) {
    for (const k of ['ig', 'x']) {
      if (inp.accounts[k] && 'handle' in inp.accounts[k]) {
        const h = cleanHandle(inp.accounts[k].handle);
        if (!HANDLE.test(h)) throw new Error(k + ' 아이디 형식이 올바르지 않습니다');
        s.accounts[k].handle = h;
      }
    }
  }
  const c = inp.caption;
  if (c) {
    for (const k of ['ig', 'x']) {
      if (c[k] && c[k].lang !== undefined) {
        if (!LANGS.includes(c[k].lang)) throw new Error('언어 값이 올바르지 않습니다');
        s.caption[k].lang = c[k].lang;
      }
    }
    if (c.tone !== undefined) s.caption.tone = String(c.tone).slice(0, 100);
    if (c.hashtagCount !== undefined) {
      const n = Number(c.hashtagCount);
      if (!Number.isInteger(n) || n < 0 || n > 30) throw new Error('해시태그 개수는 0~30');
      s.caption.hashtagCount = n;
    }
    if (c.fixedTags !== undefined) s.caption.fixedTags = cleanList(c.fixedTags, 10).map((t) => (t.startsWith('#') ? t : '#' + t));
    if (c.bannedWords !== undefined) s.caption.bannedWords = cleanList(c.bannedWords, 50);
    if (c.fixedLine !== undefined) s.caption.fixedLine = String(c.fixedLine).slice(0, 200);
    if (c.emoji !== undefined) {
      if (!['없음', '조금', '보통', '많이'].includes(c.emoji)) throw new Error('이모지 값이 올바르지 않습니다');
      s.caption.emoji = c.emoji;
    }
  }
  if (inp.schedule && inp.schedule.time !== undefined) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(inp.schedule.time)) throw new Error('게시 시각은 HH:MM');
    s.schedule.time = inp.schedule.time;
  }
  if (inp.auto && inp.auto.enabled !== undefined) {
    // 자동 전환은 카운트가 목표에 닿았을 때만 켤 수 있다. 끄는 것은 언제나 가능.
    const want = !!inp.auto.enabled;
    if (want && s.auto.streak < s.auto.target) throw new Error('승인 ' + s.auto.target + '건 연속 성공 후 전환할 수 있습니다');
    s.auto.enabled = want;
  }
  return s;
}

async function getSettings() {
  const raw = await redis(['GET', P + 'settings']);
  if (!raw) return defaultSettings();
  try { return Object.assign(defaultSettings(), JSON.parse(raw)); } catch (e) { return defaultSettings(); }
}
const putSettings = (s) => redis(['SET', P + 'settings', JSON.stringify(s)]);

async function audit(who, what) {
  await redis(['LPUSH', P + 'audit', JSON.stringify({ t: Date.now(), who, what: String(what).slice(0, 200) })]);
  await redis(['LTRIM', P + 'audit', 0, 499]);
}

// ---- 텔레그램 ----
async function tgSend(chatId, text) {
  const tok = process.env.TG_BOT_TOKEN;
  if (!tok) return;
  await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  }).catch(() => {});
}
// 연결된 모든 팀원에게 알림
async function notify(text) {
  if (!process.env.TG_BOT_TOKEN) return;
  const arr = (await redis(['HGETALL', P + 'tg'])) || [];
  for (let i = 1; i < arr.length; i += 2) {
    try { await tgSend(JSON.parse(arr[i]).chatId, text); } catch (e) { /* skip */ }
  }
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  return {};
}

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

module.exports = {
  P, redis, hasStore, makeSession, readSession, sessionCookie, hashPassword, checkPassword, safeEqual,
  defaultSettings, mergeSettings, getSettings, putSettings, audit, readBody, send, tgSend, notify,
};
