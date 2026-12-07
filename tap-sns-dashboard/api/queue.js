// 팀원용 대기열 API(로그인 필요)
// GET                      → 대기열(순서, 예정 시각, 상태)
// POST ?action=reorder     {ids}
// POST ?action=approve     {id}         승인
// POST ?action=reject      {id}         거절(카운트 0)
// POST ?action=postnow     {id}         바로 올리기(승인 포함)
// POST ?action=schedule    {id, at}     예약 시각 지정(at=null이면 자동 배정으로)
// POST ?action=caption     {id, ig, x}  캡션 수정
// POST ?action=report      {id}         게시 후 문제 신고(카운트 0, 자동 모드 해제)
// POST ?action=retry       {id}         실패 항목 다시 시도(승인 + 바로 올리기)
// POST ?action=demo                     대기열이 비었을 때 가상 항목 3개 추가 / ?action=cleardemo 가상 항목 삭제
const L = require('./_lib');
const Q = require('./_queue');

const pub = (it, slot) => ({
  id: it.id, folder: it.folder, kind: it.kind, count: it.count || 1, thumb: it.thumb || '', status: it.status,
  captions: it.captions || {}, topic: it.topic || '', hook: it.hook || '', slot: slot || null, scheduledAt: it.scheduledAt || null,
  postNow: !!it.postNow, approvedBy: it.approvedBy || '', results: it.results || {}, error: it.error || '', demo: !!it.demo,
  doneAt: it.doneAt || null, auto: !!it.autoPosted,
});

module.exports = async (req, res) => {
  try {
    if (!L.hasStore()) return L.send(res, 503, { error: '서버 설정이 아직 끝나지 않았습니다' });
    const me = L.readSession(req);
    if (!me) return L.send(res, 401, { error: '로그인이 필요합니다' });
    const now = Date.now();

    if (req.method === 'GET') {
      const v = await Q.view(now);
      return L.send(res, 200, { items: v.items.map((it) => pub(it, v.slots[it.id])), auto: v.settings.auto, time: v.settings.schedule.time });
    }
    if (req.method !== 'POST') return L.send(res, 405, { error: 'method' });
    const action = (req.query && req.query.action) || '';
    const b = await L.readBody(req);

    if (action === 'reorder') {
      if (!Array.isArray(b.ids) || b.ids.length > 500) return L.send(res, 400, { error: 'ids' });
      const items = await Q.loadAll();
      const known = new Set(items.map((i) => i.id));
      const ids = b.ids.map(String).filter((id) => known.has(id));
      for (const it of items) if (!ids.includes(it.id)) ids.push(it.id);
      await Q.saveOrder(ids);
      await L.audit(me, '순서 변경');
      return L.send(res, 200, { ok: true });
    }

    if (action === 'demo' || action === 'cleardemo') {
      const items = await Q.loadAll();
      if (action === 'cleardemo') {
        for (const it of items.filter((i) => i.demo)) await L.redis(['HDEL', L.P + 'items', it.id]);
        await Q.saveOrder(items.filter((i) => !i.demo).map((i) => i.id));
        return L.send(res, 200, { ok: true });
      }
      if (items.length) return L.send(res, 400, { error: '대기열이 비어 있을 때만 가상 항목을 넣을 수 있습니다' });
      const demo = [
        { folder: '[가상] 서울 야경 릴스', kind: 'reel', topic: '여행', hook: '결과 먼저' },
        { folder: '[가상] 한강 피크닉 캐러셀', kind: 'carousel', count: 6, topic: '일상', hook: '' },
        { folder: '[가상] 길거리 음식 사진', kind: 'photo', topic: '음식', hook: '' },
      ].map((d) => ({ ...d, id: Q.newId(), status: 'pending', demo: true, createdAt: now,
        captions: { ig: d.folder.replace('[가상] ', '') + ' 🌙\n\n(가상 캡션입니다)\n#korea #seoul', x: d.folder.replace('[가상] ', '') + ' (demo caption)' } }));
      for (const it of demo) await Q.saveItem(it);
      await Q.saveOrder(demo.map((i) => i.id));
      return L.send(res, 200, { ok: true });
    }

    const it = await Q.getItem(b.id);
    if (!it) return L.send(res, 404, { error: '항목이 없습니다' });
    const settings = await L.getSettings();

    switch (action) {
      case 'approve':
        if (!['pending'].includes(it.status)) return L.send(res, 400, { error: '승인할 수 없는 상태입니다' });
        if (!it.captions || !it.captions.ig) return L.send(res, 400, { error: '캡션이 아직 없습니다' });
        it.status = 'approved'; it.approvedBy = me; it.approvedAt = now;
        break;
      case 'postnow':
        if (!Q.ACTIVE.includes(it.status)) return L.send(res, 400, { error: '바로 올릴 수 없는 상태입니다' });
        if (!it.captions || !it.captions.ig) return L.send(res, 400, { error: '캡션이 아직 없습니다' });
        it.status = 'approved'; it.approvedBy = me; it.approvedAt = now; it.postNow = true;
        break;
      case 'reject':
        it.status = 'rejected'; it.rejectedBy = me;
        settings.auto.streak = 0;
        await L.putSettings(settings);
        break;
      case 'schedule': {
        if (b.at === null || b.at === '') { delete it.scheduledAt; break; }
        const at = Number(b.at);
        if (!Number.isFinite(at) || at < now - 60e3 || at > now + 366 * 864e5) return L.send(res, 400, { error: '예약 시각이 올바르지 않습니다' });
        it.scheduledAt = at;
        break;
      }
      case 'caption':
        it.captions = { ig: String(b.ig || '').slice(0, 2200), x: String(b.x || '').slice(0, 1000) };
        break;
      case 'report':
        it.reported = { by: me, at: now };
        settings.auto.streak = 0; settings.auto.enabled = false;
        await L.putSettings(settings);
        await L.notify(`[TAP SNS] ${me}님이 게시물 문제를 신고했어요: ${it.folder}. 자동 포스팅을 끄고 카운트를 0으로 돌렸어요.`);
        break;
      case 'retry':
        if (it.status !== 'failed') return L.send(res, 400, { error: '실패한 항목만 다시 시도할 수 있습니다' });
        it.status = 'approved'; it.approvedBy = me; it.error = ''; it.postNow = true; // 다시 시도는 다음 확인 때 바로
        break;
      default:
        return L.send(res, 400, { error: 'unknown action' });
    }
    await Q.saveItem(it);
    await L.audit(me, action + ' ' + it.folder);
    return L.send(res, 200, { ok: true });
  } catch (e) {
    return L.send(res, 500, { error: '서버 오류' });
  }
};
