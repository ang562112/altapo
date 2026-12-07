const test = require('node:test');
const assert = require('node:assert');
process.env.SESSION_SECRET = 'test-secret';
const L = require('../api/_lib');

test('session round trip and tamper', () => {
  const v = L.makeSession('포키');
  assert.strictEqual(L.readSession({ headers: { cookie: 'tsd_s=' + v } }), '포키');
  assert.strictEqual(L.readSession({ headers: { cookie: 'tsd_s=' + v.slice(0, -1) + (v.endsWith('a') ? 'b' : 'a') } }), null);
  assert.strictEqual(L.readSession({ headers: {} }), null);
});

test('password hash', () => {
  const rec = L.hashPassword('abcdefgh');
  assert.ok(L.checkPassword('abcdefgh', rec));
  assert.ok(!L.checkPassword('abcdefgx', rec));
});

test('settings merge', () => {
  const s = L.mergeSettings(L.defaultSettings(), { accounts: { ig: { handle: '@korearills' } }, caption: { hashtagCount: 7, fixedTags: 'korea, #reels' } });
  assert.strictEqual(s.accounts.ig.handle, 'korearills');
  assert.deepStrictEqual(s.caption.fixedTags, ['#korea', '#reels']);
  assert.throws(() => L.mergeSettings(s, { caption: { hashtagCount: 99 } }));
  assert.throws(() => L.mergeSettings(s, { accounts: { x: { handle: 'bad handle!' } } }));
  assert.throws(() => L.mergeSettings(s, { schedule: { time: '25:00' } }));
  assert.throws(() => L.mergeSettings(s, { auto: { enabled: true } }), /20/);
  assert.strictEqual(L.mergeSettings(s, { auto: { enabled: false } }).auto.enabled, false);
});
