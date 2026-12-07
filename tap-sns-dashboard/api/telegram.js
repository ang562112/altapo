// 텔레그램 알림 연결.
// GET  ?action=connect  (로그인 필요) → 봇 링크(t.me/<봇>?start=<1회용 코드>) 발급
// POST ?action=unlink   (로그인 필요) → 내 연결 해제
// POST (봇 웹훅, 헤더 X-Telegram-Bot-Api-Secret-Token 확인) → "/start <코드>"를 받으면 chat id 저장
const crypto = require('crypto');
const L = require('./_lib');

async function tgSend(chatId, text) {
  const tok = process.env.TG_BOT_TOKEN;
  if (!tok) return;
  await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text }),
  }).catch(() => {});
}

module.exports = async (req, res) => {
  try {
    if (!L.hasStore()) return L.send(res, 503, { error: '서버 설정이 아직 끝나지 않았습니다' });
    const action = (req.query && req.query.action) || '';
    const ready = !!(process.env.TG_BOT_TOKEN && process.env.TG_BOT_USERNAME && process.env.TG_WEBHOOK_SECRET);

    if (action === 'connect' || action === 'unlink') {
      const me = L.readSession(req);
      if (!me) return L.send(res, 401, { error: '로그인이 필요합니다' });
      if (action === 'unlink') {
        if (req.method !== 'POST') return L.send(res, 405, { error: 'POST only' });
        await L.redis(['HDEL', L.P + 'tg', me]);
        await L.audit(me, '텔레그램 연결 해제');
        return L.send(res, 200, { ok: true });
      }
      if (!ready) return L.send(res, 200, { ready: false });
      const code = crypto.randomBytes(9).toString('base64url');
      await L.redis(['SET', L.P + 'tgcode:' + code, me, 'EX', 900]);
      return L.send(res, 200, { ready: true, link: `https://t.me/${process.env.TG_BOT_USERNAME}?start=${code}` });
    }

    // 봇 웹훅
    if (req.method !== 'POST') return L.send(res, 405, { error: 'POST only' });
    if (!ready || !L.safeEqual(req.headers['x-telegram-bot-api-secret-token'] || '', process.env.TG_WEBHOOK_SECRET)) {
      return L.send(res, 403, { error: 'forbidden' });
    }
    const upd = await L.readBody(req);
    const msg = upd.message || {};
    const m = /^\/start\s+([A-Za-z0-9_-]{6,40})$/.exec(String(msg.text || '').trim());
    if (m && msg.chat && msg.chat.id) {
      const name = await L.redis(['GET', L.P + 'tgcode:' + m[1]]);
      if (name) {
        await L.redis(['DEL', L.P + 'tgcode:' + m[1]]);
        const tgUser = msg.from && msg.from.username ? '@' + msg.from.username : '';
        await L.redis(['HSET', L.P + 'tg', name, JSON.stringify({ name, chatId: msg.chat.id, tgUser, at: Date.now() })]);
        await L.audit(name, '텔레그램 연결');
        await tgSend(msg.chat.id, `${name}님, TAP SNS 데스크 알림이 연결됐어요. 게시 실패·로그인 만료 때 알려드릴게요.`);
      } else {
        await tgSend(msg.chat.id, '연결 코드가 만료됐어요. 대시보드에서 "텔레그램 연결"을 다시 눌러 주세요.');
      }
    }
    return L.send(res, 200, { ok: true });
  } catch (e) {
    return L.send(res, 500, { error: '서버 오류' });
  }
};
