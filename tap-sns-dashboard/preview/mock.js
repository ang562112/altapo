// 미리보기 전용: 서버 없이 브라우저 안에서 /api/* 를 흉내 낸다(가상 데이터, 실제 게시 없음).
(function () {
  const KST = 9 * 3600e3, DAY = 864e5, NOW0 = Date.now();
  const dayKey = (ms) => new Date(ms + KST).toISOString().slice(0, 10);
  const slotOn = (ms, hhmm) => { const d = new Date(ms + KST); const [h, m] = hhmm.split(':').map(Number); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m) - KST; };
  const ACTIVE = ['pending', 'approved'];
  function plan(items, hhmm, now, last) {
    const out = {}, taken = new Set();
    for (const it of items) if (ACTIVE.includes(it.status) && it.scheduledAt) { out[it.id] = it.scheduledAt; taken.add(dayKey(it.scheduledAt)); }
    if (last) taken.add(dayKey(last));
    let c = slotOn(now, hhmm); if (c <= now) c = slotOn(now + DAY, hhmm);
    for (const it of items) { if (!ACTIVE.includes(it.status) || it.scheduledAt) continue; while (taken.has(dayKey(c))) c = slotOn(c + DAY, hhmm); out[it.id] = c; taken.add(dayKey(c)); c = slotOn(c + DAY, hhmm); }
    return out;
  }
  const thumb = (a, b, label) => 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="72" height="96"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="72" height="96" fill="url(#g)"/><text x="36" y="88" font-size="10" fill="#fff" text-anchor="middle" font-family="sans-serif">${label}</text></svg>`);
  const S = {
    accounts: { ig: { handle: 'korearills' }, x: { handle: 'yamichan12khu0' } },
    caption: { ig: { lang: 'ko+en' }, x: { lang: 'en' }, tone: '친근하고 가볍게', hashtagCount: 5, fixedTags: ['#korea', '#koreatravel'], bannedWords: [], fixedLine: '', emoji: '보통' },
    schedule: { time: '19:00', perDay: 1 }, auto: { enabled: false, streak: 3, target: 20 },
  };
  let last = NOW0 - 26 * 3600e3;
  const I = [
    { id: 'p1', folder: '20261208_성수동 카페거리', kind: 'reel', status: 'approved', approvedBy: '알피', topic: '여행', hook: '결과 먼저', thumb: thumb('#f6a35c', '#7b3b8c', 'REEL'),
      captions: { ig: '성수동에서 커피 한 잔 하고 걷기 좋은 골목 ☕\nA cozy walk through Seongsu café street.\n\n#korea #koreatravel #seoul #성수동 #카페투어', x: 'A cozy café walk in Seongsu, Seoul ☕ #korea #seoul' } },
    { id: 'p2', folder: '20261209_남산 야경', kind: 'carousel', count: 6, status: 'pending', topic: '여행', hook: '', thumb: thumb('#1d2b64', '#f8cdda', '6장'),
      captions: { ig: '남산에서 본 서울 야경, 사진 6장으로 담았어요 🌃\nSeoul at night from Namsan, in 6 photos.\n\n#korea #koreatravel #seoulnight #남산 #야경', x: 'Seoul at night from Namsan 🌃 #korea #seoul' } },
    { id: 'p3', folder: '20261210_광장시장 빈대떡', kind: 'reel', status: 'pending', topic: '음식', hook: '숫자 약속', thumb: thumb('#c94b4b', '#4b134f', 'REEL'),
      captions: { ig: '광장시장에서 꼭 먹어야 할 3가지 🥞\n3 must-eats at Gwangjang Market.\n\n#korea #koreatravel #koreanfood #광장시장 #빈대떡', x: '3 must-eats at Gwangjang Market 🥞 #koreanfood' } },
    { id: 'p4', folder: '20261211_경복궁 한복', kind: 'photo', status: 'pending', topic: '문화', hook: '', thumb: thumb('#11998e', '#38ef7d', 'PHOTO'),
      captions: { ig: '한복 입고 경복궁 산책 👘\nA hanbok walk at Gyeongbokgung.\n\n#korea #koreatravel #hanbok #경복궁 #한복', x: 'A hanbok walk at Gyeongbokgung 👘 #korea' } },
    { id: 'p5', folder: '20261205_홍대 버스킹', kind: 'reel', status: 'failed', approvedBy: '타키', topic: '문화', hook: '공감', thumb: thumb('#ee0979', '#ff6a00', 'REEL'),
      error: 'X: 업로드 시간 초과', results: { ig: { ok: true, url: 'https://www.instagram.com/korearills/' }, x: { ok: false } }, captions: { ig: '홍대 밤거리 버스킹 🎸', x: 'Hongdae street busking 🎸' } },
    { id: 'd1', folder: '20261204_한강 피크닉', kind: 'carousel', count: 4, status: 'done', approvedBy: '포키', doneAt: NOW0 - 3 * DAY, topic: '일상', thumb: thumb('#56ccf2', '#2f80ed', '4장'),
      results: { ig: { ok: true, url: 'https://www.instagram.com/korearills/' }, x: { ok: true, url: 'https://x.com/yamichan12khu0' } }, captions: { ig: '한강에서 피크닉 🧺', x: 'Picnic by the Han River 🧺' } },
    { id: 'd2', folder: '20261206_을지로 노포', kind: 'reel', status: 'done', approvedBy: '알피', doneAt: last, topic: '음식', hook: '결과 먼저', thumb: thumb('#8e2de2', '#4a00e0', 'REEL'),
      results: { ig: { ok: true, url: 'https://www.instagram.com/korearills/' }, x: { ok: true, url: 'https://x.com/yamichan12khu0' } }, captions: { ig: '을지로 40년 노포 🍜', x: 'A 40-year-old spot in Euljiro 🍜' } },
  ];
  const tg = [{ name: '포키', tgUser: '@poki', at: NOW0 }];
  const me = '미리보기';
  const json = (o, st) => Promise.resolve(new Response(JSON.stringify(o), { status: st || 200, headers: { 'Content-Type': 'application/json' } }));
  const err = (m) => json({ error: m }, 400);
  const real = window.fetch.bind(window);
  const list = (v) => String(v || '').split(',').map((t) => t.trim()).filter(Boolean);
  window.fetch = async (url, opt) => {
    opt = opt || {};
    const u = new URL(url, location.href);
    if (!u.pathname.startsWith('/api/')) return real(url, opt);
    const route = u.pathname.slice(5), action = u.searchParams.get('action') || '', b = opt.body ? JSON.parse(opt.body) : {}, post = (opt.method || 'GET') === 'POST';
    if (route === 'auth') return action === 'logout' ? json({ ok: true }) : json({ me });
    if (route === 'telegram') return json({ ready: false });
    if (route === 'settings') {
      if (!post) return json({ settings: S, telegram: tg, runnerSeen: Date.now() - 4 * 60e3, login: { ig: { state: 'ok' }, x: { state: 'ok' } }, botReady: false });
      if (b.accounts) for (const k of ['ig', 'x']) if (b.accounts[k]) S.accounts[k].handle = String(b.accounts[k].handle || '').replace(/^@/, '');
      if (b.caption) {
        const c = b.caption;
        Object.assign(S.caption, { tone: c.tone, emoji: c.emoji, hashtagCount: c.hashtagCount, fixedLine: c.fixedLine,
          fixedTags: list(c.fixedTags).map((t) => (t.startsWith('#') ? t : '#' + t)), bannedWords: list(c.bannedWords) });
        S.caption.ig.lang = c.ig.lang; S.caption.x.lang = c.x.lang;
      }
      if (b.schedule && /^\d\d:\d\d$/.test(b.schedule.time)) S.schedule.time = b.schedule.time;
      return json({ settings: S });
    }
    if (route === 'queue') {
      const now = Date.now();
      if (!post) {
        const sl = plan(I, S.schedule.time, now, last);
        return json({ items: I.map((it) => Object.assign({ count: 1, results: {}, captions: {} }, it, { slot: sl[it.id] || null, auto: false })), auto: S.auto, time: S.schedule.time });
      }
      if (action === 'reorder') { const pos = new Map(b.ids.map((id, i) => [id, i])); I.sort((x, y) => (pos.has(x.id) ? pos.get(x.id) : 999) - (pos.has(y.id) ? pos.get(y.id) : 999)); return json({ ok: true }); }
      const it = I.find((x) => x.id === b.id);
      if (!it) return err('항목이 없습니다');
      if (action === 'approve') { if (it.status !== 'pending') return err('승인할 수 없는 상태입니다'); it.status = 'approved'; it.approvedBy = me; }
      else if (action === 'postnow') {
        it.status = 'approved'; it.approvedBy = me; it.postNow = true;
        setTimeout(() => {
          it.status = 'done'; it.postNow = false; it.doneAt = Date.now(); last = it.doneAt;
          it.results = { ig: { ok: true, url: 'https://www.instagram.com/korearills/' }, x: { ok: true, url: 'https://x.com/yamichan12khu0' } };
          S.auto.streak = Math.min(S.auto.target, S.auto.streak + 1); if (S.auto.streak >= S.auto.target) S.auto.enabled = true;
        }, 2500);
      }
      else if (action === 'reject') { it.status = 'rejected'; S.auto.streak = 0; }
      else if (action === 'schedule') { if (b.at) it.scheduledAt = b.at; else delete it.scheduledAt; }
      else if (action === 'caption') it.captions = { ig: b.ig, x: b.x };
      else if (action === 'report') { S.auto.streak = 0; S.auto.enabled = false; it.reported = true; }
      else if (action === 'retry') { it.status = 'approved'; it.approvedBy = me; it.error = ''; }
      return json({ ok: true });
    }
    return json({ error: 'preview' }, 404);
  };
})();
