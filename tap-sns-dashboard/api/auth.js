// 로그인·가입·로그아웃·내 정보. 가입은 팀 가입 코드(SIGNUP_CODE)가 있어야 하고 최대 5명.
const L = require('./_lib');
const MAX_USERS = 5;
const NAME = /^[가-힣A-Za-z0-9 _-]{1,20}$/;

module.exports = async (req, res) => {
  try {
    if (!L.hasStore() || !process.env.SESSION_SECRET) return L.send(res, 503, { error: '서버 설정이 아직 끝나지 않았습니다' });
    const action = (req.query && req.query.action) || 'me';

    if (req.method === 'GET' && action === 'me') {
      const me = L.readSession(req);
      return L.send(res, 200, { me });
    }
    if (req.method !== 'POST') return L.send(res, 405, { error: 'POST only' });
    const b = await L.readBody(req);

    if (action === 'logout') {
      res.setHeader('Set-Cookie', L.sessionCookie('', 0));
      return L.send(res, 200, { ok: true });
    }

    const name = String(b.name || '').trim();
    const pw = String(b.password || '');
    if (!NAME.test(name)) return L.send(res, 400, { error: '이름은 1~20자(한글·영문·숫자)' });

    if (action === 'signup') {
      if (!process.env.SIGNUP_CODE || !L.safeEqual(b.code || '', process.env.SIGNUP_CODE)) return L.send(res, 403, { error: '가입 코드가 맞지 않습니다' });
      if (pw.length < 8) return L.send(res, 400, { error: '비밀번호는 8자 이상' });
      const count = await L.redis(['HLEN', L.P + 'users']);
      if (count >= MAX_USERS) return L.send(res, 403, { error: '가입 인원이 가득 찼습니다' });
      const rec = L.hashPassword(pw);
      const added = await L.redis(['HSETNX', L.P + 'users', name, JSON.stringify({ ...rec, created: Date.now() })]);
      if (!added) return L.send(res, 409, { error: '이미 있는 이름입니다' });
      await L.audit(name, '가입');
    } else if (action === 'login') {
      const raw = await L.redis(['HGET', L.P + 'users', name]);
      let rec = null;
      try { rec = raw ? JSON.parse(raw) : null; } catch (e) { rec = null; }
      if (!rec || !L.checkPassword(pw, rec)) return L.send(res, 401, { error: '이름 또는 비밀번호가 틀렸습니다' });
    } else {
      return L.send(res, 400, { error: 'unknown action' });
    }
    res.setHeader('Set-Cookie', L.sessionCookie(L.makeSession(name), 30 * 86400));
    return L.send(res, 200, { me: name });
  } catch (e) {
    return L.send(res, 500, { error: '서버 오류' });
  }
};
