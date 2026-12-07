// 설정 조회·저장(로그인 필요). 텔레그램 연결 목록과 실행기 상태도 함께 돌려준다.
const L = require('./_lib');

async function telegramList() {
  const arr = (await L.redis(['HGETALL', L.P + 'tg'])) || [];
  const out = [];
  for (let i = 0; i + 1 < arr.length; i += 2) {
    try {
      const v = JSON.parse(arr[i + 1]);
      out.push({ name: v.name, tgUser: v.tgUser || '', at: v.at }); // chat id는 화면에 내보내지 않는다
    } catch (e) { /* 깨진 항목 건너뜀 */ }
  }
  return out;
}

module.exports = async (req, res) => {
  try {
    if (!L.hasStore()) return L.send(res, 503, { error: '서버 설정이 아직 끝나지 않았습니다' });
    const me = L.readSession(req);
    if (!me) return L.send(res, 401, { error: '로그인이 필요합니다' });

    if (req.method === 'GET') {
      const [settings, telegram, runnerRaw, status] = await Promise.all([
        L.getSettings(), telegramList(), L.redis(['GET', L.P + 'runner:seen']), L.redis(['GET', L.P + 'login:status']),
      ]);
      let login = {};
      try { login = status ? JSON.parse(status) : {}; } catch (e) { login = {}; }
      return L.send(res, 200, {
        settings, telegram, runnerSeen: runnerRaw ? Number(runnerRaw) : null, login,
        botReady: !!(process.env.TG_BOT_TOKEN && process.env.TG_BOT_USERNAME),
      });
    }
    if (req.method === 'POST') {
      const b = await L.readBody(req);
      let next;
      try { next = L.mergeSettings(await L.getSettings(), b); } catch (e) { return L.send(res, 400, { error: e.message }); }
      await L.putSettings(next);
      await L.audit(me, '설정 변경: ' + Object.keys(b).join(','));
      return L.send(res, 200, { settings: next });
    }
    return L.send(res, 405, { error: 'method' });
  } catch (e) {
    return L.send(res, 500, { error: '서버 오류' });
  }
};
