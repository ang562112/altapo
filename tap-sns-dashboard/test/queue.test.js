const test = require('node:test');
const assert = require('node:assert');
process.env.SESSION_SECRET = 'test-secret';
process.env.KV_REST_API_URL = 'https://fake-redis.test';
process.env.KV_REST_API_TOKEN = 'x';
process.env.RUNNER_TOKEN = 'runner-test-token';
process.env.SIGNUP_CODE = 'team-code';

// 메모리 Redis 흉내
const db = new Map();
global.fetch = async (url, opt) => {
  if (!String(url).startsWith('https://fake-redis.test')) return { ok: true, json: async () => ({}) };
  const [cmd, k, ...a] = JSON.parse(opt.body);
  const h = () => { if (!db.has(k)) db.set(k, new Map()); return db.get(k); };
  let result = null;
  switch (cmd) {
    case 'GET': result = db.has(k) ? db.get(k) : null; break;
    case 'SET': db.set(k, a[0]); result = 'OK'; break;
    case 'DEL': db.delete(k); result = 1; break;
    case 'HGET': result = h().get(a[0]) ?? null; break;
    case 'HSET': h().set(a[0], a[1]); result = 1; break;
    case 'HSETNX': result = h().has(a[0]) ? 0 : (h().set(a[0], a[1]), 1); break;
    case 'HDEL': result = h().delete(a[0]) ? 1 : 0; break;
    case 'HLEN': result = h().size; break;
    case 'HGETALL': result = [...h().entries()].flat(); break;
    case 'LPUSH': if (!db.has(k)) db.set(k, []); db.get(k).unshift(a[0]); result = 1; break;
    case 'LTRIM': result = 'OK'; break;
    default: throw new Error('unmocked ' + cmd);
  }
  return { ok: true, json: async () => ({ result }) };
};

const Q = require('../api/_queue');
const H = 3600e3, D = 864e5;
// 2026-12-10 10:00 KST
const NOW = Date.UTC(2026, 11, 10, 1, 0);

test('schedule: one per day, skips taken days and today after slot', () => {
  const items = [{ id: 'a', status: 'pending' }, { id: 'b', status: 'approved' }, { id: 'c', status: 'done' }, { id: 'd', status: 'pending', scheduledAt: NOW + 2 * D }];
  const s = Q.planSchedule(items, '19:00', NOW, 0);
  assert.strictEqual(s.a, Date.UTC(2026, 11, 10, 10, 0)); // 오늘 19:00 KST
  assert.strictEqual(s.b, Date.UTC(2026, 11, 11, 10, 0)); // 내일
  assert.strictEqual(s.c, undefined);
  assert.strictEqual(s.d, NOW + 2 * D);
  const after = Q.planSchedule([{ id: 'a', status: 'pending' }, { id: 'b', status: 'pending' }], '19:00', NOW, 0);
  // 12일은 d가 없으므로 b는 11일
  assert.strictEqual(after.b, Date.UTC(2026, 11, 11, 10, 0));
  const posted = Q.planSchedule([{ id: 'a', status: 'pending' }], '19:00', NOW, NOW - H);
  assert.strictEqual(posted.a, Date.UTC(2026, 11, 11, 10, 0)); // 오늘 이미 게시 → 내일
  const late = Q.planSchedule([{ id: 'a', status: 'pending' }], '09:00', NOW, 0);
  assert.strictEqual(late.a, Date.UTC(2026, 11, 11, 0, 0)); // 오늘 9시 지남 → 내일
});

test('pickDue respects approval and auto mode', () => {
  const items = [{ id: 'a', status: 'pending', captions: { ig: 'x' } }, { id: 'b', status: 'approved' }];
  const slots = { a: NOW - 1, b: NOW + H };
  assert.strictEqual(Q.pickDue(items, slots, false, NOW), null);
  assert.strictEqual(Q.pickDue(items, slots, true, NOW).id, 'a');
  assert.strictEqual(Q.pickDue([{ id: 'b', status: 'approved', postNow: true }], slots, false, NOW).id, 'b');
});

test('countdown: approved successes count, failure resets, 20 turns auto on', () => {
  let auto = { enabled: false, streak: 18, target: 20 };
  auto = Q.applyResult(auto, { approvedBy: 'p' }, true).auto;
  assert.strictEqual(auto.streak, 19);
  const r = Q.applyResult(auto, { approvedBy: 'p' }, true);
  assert.strictEqual(r.auto.enabled, true); assert.strictEqual(r.event, 'auto_on');
  assert.strictEqual(Q.applyResult(auto, { approvedBy: 'p' }, false).auto.streak, 0);
});

// ---- API 흐름 ----
function call(handler, { method = 'GET', query = {}, body, cookie, headers = {} }) {
  return new Promise((resolve) => {
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k.toLowerCase()] = v; }, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s), h: this.h }); } };
    handler({ method, query, body, headers: { ...headers, cookie: cookie || '' } }, res);
  });
}
const auth = require('../api/auth');
const queue = require('../api/queue');
const runner = require('../api/runner');
const settings = require('../api/settings');

test('end-to-end: signup, demo, approve, runner posts, countdown', async () => {
  let r = await call(auth, { method: 'POST', query: { action: 'signup' }, body: { name: '포키', password: 'short', code: 'team-code' } });
  assert.strictEqual(r.status, 400);
  r = await call(auth, { method: 'POST', query: { action: 'signup' }, body: { name: '포키', password: 'longenough1', code: 'wrong' } });
  assert.strictEqual(r.status, 403);
  r = await call(auth, { method: 'POST', query: { action: 'signup' }, body: { name: '포키', password: 'longenough1', code: 'team-code' } });
  assert.strictEqual(r.status, 200);
  const cookie = r.h['set-cookie'].split(';')[0];
  assert.strictEqual((await call(queue, {})).status, 401);

  r = await call(settings, { method: 'POST', cookie, body: { accounts: { ig: { handle: '@korearills' }, x: { handle: 'yamichan12khu0' } } } });
  assert.strictEqual(r.body.settings.accounts.ig.handle, 'korearills');

  // 실행기가 폴더 2개 등록
  const rh = { 'x-runner-token': 'runner-test-token' };
  assert.strictEqual((await call(runner, { method: 'GET', query: { action: 'due' }, headers: { 'x-runner-token': 'bad' } })).status, 403);
  const a = (await call(runner, { method: 'POST', query: { action: 'upsert' }, headers: rh, body: { folder: '20261210_a', kind: 'reel', captions: { ig: '캡션', x: 'cap' } } })).body.id;
  const b = (await call(runner, { method: 'POST', query: { action: 'upsert' }, headers: rh, body: { folder: '20261211_b', kind: 'carousel', count: 5, captions: { ig: '캡션2', x: 'cap2' } } })).body.id;
  r = await call(queue, { cookie });
  assert.deepStrictEqual(r.body.items.map((i) => i.id), [a, b]);

  // 순서 바꾸기
  await call(queue, { method: 'POST', query: { action: 'reorder' }, cookie, body: { ids: [b, a] } });
  r = await call(queue, { cookie });
  assert.deepStrictEqual(r.body.items.map((i) => i.id), [b, a]);

  // 승인 전에는 바로 올리기 표시해도 수동 모드 승인 필요 → postnow는 승인 포함
  r = await call(runner, { method: 'GET', query: { action: 'due' }, headers: rh });
  assert.strictEqual(r.body.due, null);
  await call(queue, { method: 'POST', query: { action: 'postnow' }, cookie, body: { id: b } });
  r = await call(runner, { method: 'GET', query: { action: 'due' }, headers: rh });
  assert.strictEqual(r.body.due.id, b);
  await call(runner, { method: 'POST', query: { action: 'start' }, headers: rh, body: { id: b } });
  assert.strictEqual((await call(runner, { method: 'POST', query: { action: 'start' }, headers: rh, body: { id: b } })).status, 409); // 중복 방지
  r = await call(runner, { method: 'POST', query: { action: 'result' }, headers: rh, body: { id: b, ig: { ok: true, url: 'https://instagram.com/p/x' }, x: { ok: true } } });
  assert.strictEqual(r.body.auto.streak, 1);

  // 실패하면 0
  await call(queue, { method: 'POST', query: { action: 'postnow' }, cookie, body: { id: a } });
  r = await call(runner, { method: 'POST', query: { action: 'result' }, headers: rh, body: { id: a, ig: { ok: true }, x: { ok: false, error: 'timeout' } } });
  assert.strictEqual(r.body.status, 'failed'); assert.strictEqual(r.body.auto.streak, 0);

  // 로그인 만료 시 게시 중지
  await call(queue, { method: 'POST', query: { action: 'retry' }, cookie, body: { id: a } });
  await call(runner, { method: 'POST', query: { action: 'login' }, headers: rh, body: { ig: 'expired', x: 'ok' } });
  r = await call(runner, { method: 'GET', query: { action: 'due' }, headers: rh });
  assert.strictEqual(r.body.blocked, true); assert.strictEqual(r.body.due, null);

  // 자동 전환은 20 전에는 수동으로 못 켬
  r = await call(settings, { method: 'POST', cookie, body: { auto: { enabled: true } } });
  assert.strictEqual(r.status, 400);
});
