// 기획 백로그 칸반(로그인 필요)
// GET → {cards}
// POST ?action=add {title, memo} | move {id, col} | edit {id, title, memo} | del {id}
const L = require('./_lib');
const COLS = ['idea', 'plan', 'shoot', 'edit', 'done'];
const KEY = L.P + 'backlog';

async function load() {
  const raw = await L.redis(['GET', KEY]);
  try { return raw ? JSON.parse(raw) : []; } catch (e) { return []; }
}

module.exports = async (req, res) => {
  try {
    if (!L.hasStore()) return L.send(res, 503, { error: '서버 설정이 아직 끝나지 않았습니다' });
    const me = L.readSession(req);
    if (!me) return L.send(res, 401, { error: '로그인이 필요합니다' });
    if (req.method === 'GET') return L.send(res, 200, { cards: await load() });
    if (req.method !== 'POST') return L.send(res, 405, { error: 'method' });
    const action = (req.query && req.query.action) || '';
    const b = await L.readBody(req);
    const cards = await load();
    const now = Date.now();
    if (action === 'add') {
      const title = String(b.title || '').trim().slice(0, 80);
      if (!title) return L.send(res, 400, { error: '제목을 적어 주세요' });
      if (cards.length >= 300) return L.send(res, 400, { error: '카드가 너무 많습니다' });
      cards.push({ id: require('crypto').randomBytes(5).toString('hex'), title, memo: String(b.memo || '').slice(0, 500), col: 'idea', by: me, at: now });
    } else {
      const c = cards.find((x) => x.id === b.id);
      if (!c) return L.send(res, 404, { error: '카드가 없습니다' });
      if (action === 'move') { if (!COLS.includes(b.col)) return L.send(res, 400, { error: 'col' }); c.col = b.col; c.at = now; c.by = me; }
      else if (action === 'edit') { c.title = String(b.title || c.title).trim().slice(0, 80) || c.title; c.memo = String(b.memo || '').slice(0, 500); c.at = now; c.by = me; }
      else if (action === 'del') cards.splice(cards.indexOf(c), 1);
      else return L.send(res, 400, { error: 'unknown action' });
    }
    await L.redis(['SET', KEY, JSON.stringify(cards)]);
    return L.send(res, 200, { cards });
  } catch (e) {
    return L.send(res, 500, { error: '서버 오류' });
  }
};
