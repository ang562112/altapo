// 포키 PC 실행기 전용 API. 헤더 x-runner-token = RUNNER_TOKEN 환경변수.
// GET  ?action=due        → 지금 올릴 항목 1개(없으면 null) + 설정. 실행기 생존 신호도 겸함
// POST ?action=upsert     {folder, kind, count, thumb, captions, topic, hook} → 폴더 기준 추가/갱신(대기 상태일 때만)
// POST ?action=start      {id}     → 게시 시작 표시(중복 게시 방지)
// POST ?action=result     {id, ig:{ok,url,error}, x:{ok,url,error}}
// POST ?action=login      {ig:'ok'|'expired', x:'ok'|'expired'}
// POST ?action=alert      {text}   → 팀 텔레그램 알림
// POST ?action=perf       {account, posts, insights} → 성과 저장
const L = require('./_lib');
const Q = require('./_queue');

const KINDS = ['reel', 'photo', 'carousel'];

module.exports = async (req, res) => {
  try {
    if (!L.hasStore() || !process.env.RUNNER_TOKEN) return L.send(res, 503, { error: 'not configured' });
    if (!L.safeEqual(req.headers['x-runner-token'] || '', process.env.RUNNER_TOKEN)) return L.send(res, 403, { error: 'forbidden' });
    const now = Date.now();
    await L.redis(['SET', L.P + 'runner:seen', String(now)]);
    const action = (req.query && req.query.action) || '';

    if (req.method === 'GET' && action === 'due') {
      const v = await Q.view(now);
      let login = {};
      try { login = JSON.parse((await L.redis(['GET', L.P + 'login:status'])) || '{}'); } catch (e) { login = {}; }
      const blocked = ['ig', 'x'].some((k) => (login[k] || {}).state === 'expired'); // 로그인 만료 시 게시 중지
      const due = blocked ? null : Q.pickDue(v.items, v.slots, v.settings.auto.enabled, now);
      return L.send(res, 200, { due, blocked, settings: v.settings, folders: v.items.map((i) => ({ id: i.id, folder: i.folder, status: i.status })) });
    }
    if (req.method !== 'POST') return L.send(res, 405, { error: 'method' });
    const b = await L.readBody(req);

    if (action === 'login') {
      const st = {};
      for (const k of ['ig', 'x']) if (['ok', 'expired'].includes(b[k])) st[k] = { state: b[k], at: now };
      const prevRaw = await L.redis(['GET', L.P + 'login:status']);
      let prev = {};
      try { prev = prevRaw ? JSON.parse(prevRaw) : {}; } catch (e) { prev = {}; }
      for (const k of Object.keys(st)) {
        if (st[k].state === 'expired' && (prev[k] || {}).state !== 'expired') {
          await L.notify(`[TAP SNS] ${k === 'ig' ? '인스타그램' : 'X'} 로그인이 풀렸어요. 포키 PC의 Aside 전용 프로필에서 다시 로그인해 주세요. 그동안 게시를 멈춥니다.`);
        }
      }
      await L.redis(['SET', L.P + 'login:status', JSON.stringify({ ...prev, ...st })]);
      return L.send(res, 200, { ok: true });
    }

    if (action === 'alert') {
      const text = String(b.text || '').slice(0, 500);
      if (text) await L.notify(text);
      return L.send(res, 200, { ok: true });
    }

    if (action === 'perf') {
      // 하루 1번 성과 저장(최신본) + 스냅샷 기록(최근 120회)
      if (!Array.isArray(b.posts) || b.posts.length > 1000) return L.send(res, 400, { error: 'posts' });
      const doc = { source: 'collected', collectedAt: now, account: b.account || {}, posts: b.posts, insights: Array.isArray(b.insights) ? b.insights.slice(0, 20) : [] };
      const s = JSON.stringify(doc);
      if (s.length > 900000) return L.send(res, 413, { error: 'too large' });
      await L.redis(['SET', L.P + 'perf', s]);
      await L.redis(['LPUSH', L.P + 'perf:snap', s]);
      await L.redis(['LTRIM', L.P + 'perf:snap', 0, 119]);
      return L.send(res, 200, { ok: true });
    }

    if (action === 'upsert') {
      const folder = String(b.folder || '').slice(0, 120);
      if (!folder || !KINDS.includes(b.kind)) return L.send(res, 400, { error: 'folder/kind' });
      const items = await Q.loadAll();
      let it = items.find((i) => i.folder === folder && !i.demo);
      const isNew = !it;
      if (isNew) it = { id: Q.newId(), folder, status: 'pending', createdAt: now };
      else if (it.status !== 'pending') return L.send(res, 200, { id: it.id, skipped: true });
      it.kind = b.kind;
      it.count = Math.max(1, Math.min(20, Number(b.count) || 1));
      if (typeof b.thumb === 'string' && b.thumb.startsWith('data:image/jpeg;base64,') && b.thumb.length < 60000) it.thumb = b.thumb;
      if (b.captions && typeof b.captions === 'object') it.captions = { ig: String(b.captions.ig || '').slice(0, 2200), x: String(b.captions.x || '').slice(0, 1000) };
      if (b.topic !== undefined) it.topic = String(b.topic).slice(0, 30);
      if (b.hook !== undefined) it.hook = String(b.hook).slice(0, 30);
      await Q.saveItem(it);
      if (isNew) await Q.saveOrder([...items.map((i) => i.id), it.id]);
      return L.send(res, 200, { id: it.id });
    }

    const it = await Q.getItem(b.id);
    if (!it) return L.send(res, 404, { error: 'no item' });

    if (action === 'start') {
      if (!['approved', 'pending'].includes(it.status)) return L.send(res, 409, { error: 'not postable' });
      it.status = 'posting'; it.startedAt = now;
      await Q.saveItem(it);
      return L.send(res, 200, { ok: true });
    }

    if (action === 'result') {
      const r = { ig: b.ig || {}, x: b.x || {} };
      const ok = !!(r.ig.ok && r.x.ok);
      const settings = await L.getSettings();
      it.autoPosted = !it.approvedBy;
      it.results = {
        ig: { ok: !!r.ig.ok, url: String(r.ig.url || '').slice(0, 300), error: String(r.ig.error || '').slice(0, 300) },
        x: { ok: !!r.x.ok, url: String(r.x.url || '').slice(0, 300), error: String(r.x.error || '').slice(0, 300) },
      };
      it.status = ok ? 'done' : 'failed';
      it.postNow = false;
      if (ok) { it.doneAt = now; await L.redis(['SET', L.P + 'lastPosted', String(now)]); }
      else it.error = [r.ig.ok ? '' : '인스타: ' + (r.ig.error || '실패'), r.x.ok ? '' : 'X: ' + (r.x.error || '실패')].filter(Boolean).join(' / ');
      const { auto, event } = Q.applyResult(settings.auto, it, ok);
      settings.auto = auto;
      await L.putSettings(settings);
      await Q.saveItem(it);
      if (!ok) await L.notify(`[TAP SNS] 게시 실패: ${it.folder}\n${it.error}\n대시보드에서 '다시 시도'를 누르거나 확인해 주세요. 자동 전환 카운트는 0으로 돌아갔어요.`);
      if (event === 'auto_on') await L.notify(`[TAP SNS] 승인 게시 ${auto.target}건 연속 성공! 이제 자동 포스팅으로 전환했어요.`);
      return L.send(res, 200, { ok: true, status: it.status, auto });
    }
    return L.send(res, 400, { error: 'unknown action' });
  } catch (e) {
    return L.send(res, 500, { error: 'server' });
  }
};
