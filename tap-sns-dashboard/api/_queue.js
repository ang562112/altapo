// 게시 대기열: 저장, 예정 시각 계산, 카운트다운(연속 성공) 처리
const crypto = require('crypto');
const L = require('./_lib');

const KST = 9 * 3600e3;
const DAY = 864e5;
const ACTIVE = ['pending', 'approved'];

// KST 날짜 키(YYYY-MM-DD)
const dayKey = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
// 해당 KST 날짜의 HH:MM을 UTC ms로
function slotOn(dayMs, hhmm) {
  const d = new Date(dayMs + KST);
  const [h, m] = hhmm.split(':').map(Number);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m) - KST;
}

// 예정 시각 계산(순수 함수). 직접 예약한 항목은 그 시각, 나머지는 순서대로 하루 1개씩 빈 날을 채운다.
// 오늘 이미 게시했거나 오늘 게시 시각이 지났으면 내일부터.
function planSchedule(items, hhmm, now, lastPostedAt) {
  const out = {};
  const taken = new Set();
  for (const it of items) if (ACTIVE.includes(it.status) && it.scheduledAt) { out[it.id] = it.scheduledAt; taken.add(dayKey(it.scheduledAt)); }
  if (lastPostedAt) taken.add(dayKey(lastPostedAt));
  let cursor = slotOn(now, hhmm);
  if (cursor <= now) cursor = slotOn(now + DAY, hhmm);
  for (const it of items) {
    if (!ACTIVE.includes(it.status) || it.scheduledAt) continue;
    while (taken.has(dayKey(cursor))) cursor = slotOn(cursor + DAY, hhmm);
    out[it.id] = cursor;
    taken.add(dayKey(cursor));
    cursor = slotOn(cursor + DAY, hhmm);
  }
  return out;
}

// 실행기가 지금 올려야 할 항목 1개(없으면 null). 수동 모드에서는 승인된 것만.
function pickDue(items, slots, autoOn, now) {
  for (const it of items) {
    const ready = it.status === 'approved' || (autoOn && it.status === 'pending' && it.captions && it.captions.ig);
    if (!ready) continue;
    if (it.postNow || (slots[it.id] && slots[it.id] <= now)) return it;
  }
  return null;
}

// 게시 결과를 카운트다운에 반영(순수 함수). 반환: { auto, event }
function applyResult(auto, item, ok) {
  const a = { ...auto };
  let event = null;
  if (!ok) {
    a.streak = 0;
    event = 'reset';
  } else if (!a.enabled && item.approvedBy) {
    a.streak = Math.min(a.target, a.streak + 1);
    if (a.streak >= a.target) { a.enabled = true; event = 'auto_on'; }
  }
  return { auto: a, event };
}

// ---- 저장 ----
async function loadAll() {
  const [orderRaw, arr] = await Promise.all([L.redis(['GET', L.P + 'order']), L.redis(['HGETALL', L.P + 'items'])]);
  const map = {};
  for (let i = 0; i + 1 < (arr || []).length; i += 2) { try { map[arr[i]] = JSON.parse(arr[i + 1]); } catch (e) { /* skip */ } }
  let order = [];
  try { order = orderRaw ? JSON.parse(orderRaw) : []; } catch (e) { order = []; }
  const items = order.filter((id) => map[id]).map((id) => map[id]);
  for (const id of Object.keys(map)) if (!order.includes(id)) items.push(map[id]); // 순서 목록에 빠진 항목은 끝에
  return items;
}
const saveItem = (it) => L.redis(['HSET', L.P + 'items', it.id, JSON.stringify(it)]);
const saveOrder = (ids) => L.redis(['SET', L.P + 'order', JSON.stringify(ids)]);
async function getItem(id) {
  const raw = await L.redis(['HGET', L.P + 'items', String(id)]);
  try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
}
const newId = () => crypto.randomBytes(6).toString('hex');
async function lastPosted() { const v = await L.redis(['GET', L.P + 'lastPosted']); return v ? Number(v) : 0; }

async function view(now) {
  const [items, settings, lp] = await Promise.all([loadAll(), L.getSettings(), lastPosted()]);
  const slots = planSchedule(items, settings.schedule.time, now, lp);
  return { items, settings, slots, lastPosted: lp };
}

module.exports = { planSchedule, pickDue, applyResult, loadAll, saveItem, saveOrder, getItem, newId, lastPosted, view, dayKey, ACTIVE };
