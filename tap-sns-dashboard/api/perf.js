// 성과 데이터 조회(로그인 필요). 실행기가 하루 1번 runner?action=perf 로 저장한 최신 값을 돌려준다.
// 형식: { source, collectedAt, account:{ig:{followers,followersPrev,views30,reach30}, x:{followers,followersPrev}},
//         posts:[{id,platform,date,format,topic,hook,title,url,reach,views,likes,comments,saves,shares,reposts,replies,skipRate,avgWatch}],
//         insights:[{kind:'hypothesis'|'experiment', text}] }
const L = require('./_lib');

module.exports = async (req, res) => {
  try {
    if (!L.hasStore()) return L.send(res, 503, { error: '서버 설정이 아직 끝나지 않았습니다' });
    if (!L.readSession(req)) return L.send(res, 401, { error: '로그인이 필요합니다' });
    const raw = await L.redis(['GET', L.P + 'perf']);
    let d = null;
    try { d = raw ? JSON.parse(raw) : null; } catch (e) { d = null; }
    return L.send(res, 200, d || { source: null, collectedAt: null, account: {}, posts: [], insights: [] });
  } catch (e) {
    return L.send(res, 500, { error: '서버 오류' });
  }
};
