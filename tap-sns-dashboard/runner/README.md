# TAP SNS 실행기 (포키 맥)

맥에서 계속 돌면서 ① 게시물 폴더를 읽어 AI 캡션과 함께 대시보드 대기열에 올리고, ② 정해진 시각에 Aside 전용 프로필로 인스타그램·X에 게시하고, ③ 하루 1번 성과 숫자를 읽어 성과데스크에 보낸다.

## 준비 (처음 한 번, 20분)
1. **대시보드 설치를 먼저 끝낸다** (`../SETUP.md`). `RUNNER_TOKEN` 값을 알아 둔다.
2. **Aside 설치** → Aside에서 이 일만 하는 **전용 프로필**을 하나 만든다 → 그 프로필에서 instagram.com(@korearills), x.com(@yamichan12khu0)에 로그인해 둔다(비밀번호는 Aside가 보관).
3. 터미널에서 `aside --version`이 나오는지 확인한다(안 나오면 Aside 설정에서 CLI 설치). `aside host profiles`로 전용 프로필 ID를 확인한다.
4. 터미널에서 `python3 --version`이 나오는지 확인한다(안 나오면 `xcode-select --install`).
5. 이 `runner` 폴더를 맥의 원하는 곳(예: `~/TAP-SNS/runner`)에 둔다.

## 설정
`config.example.json`을 `config.json`으로 복사하고 채운다.

| 항목 | 값 |
|---|---|
| `dashboard` | `https://tap-sns-dashboard.vercel.app` |
| `runner_token` | Vercel 환경변수 `RUNNER_TOKEN`과 같은 값 |
| `dgrid_key` | 포키 DGrid API 키 (이 맥에만 저장) |
| `folder` | 게시물을 넣을 폴더. 기본 `~/TAP-SNS/게시물` |
| `aside_profile` | 3번에서 확인한 전용 프로필 ID |
| `collect_time` | 성과 수집 시각(기본 09:00) |
| `dry_run` | 처음엔 `true`: 게시 직전까지만 하고 공유는 누르지 않는다. 확인 끝나면 `false` |

## 실행
```bash
cd ~/TAP-SNS/runner
python3 runner.py --check     # 점검: 대시보드·Aside·AI·폴더
bash install_mac.sh           # 로그인할 때 자동 실행 + 잠자기 방지 등록
```
- 기록: `runner.log` · 멈추기/지우기: `bash install_mac.sh uninstall`
- 맥 **시스템 설정 → 배터리/에너지**에서 "디스플레이가 꺼져도 잠자기 방지"를 켜 두면 더 안전하다. 덮개를 닫으면 멈춘다.

## 게시물 넣는 법
```
~/TAP-SNS/게시물/
  20261210_서울야경/     ← 폴더 1개 = 게시물 1개, 이름순이 처음 순서
    clip.mp4            ← 영상 1개 = 릴스
    (또는 01.jpg 02.jpg …  사진 1장 = 사진, 2~20장 = 캐러셀. X에는 앞 4장)
    memo.txt            ← (선택) 한두 줄 설명. AI 캡션이 훨씬 좋아진다
```
- 몇 분 안에 대시보드 대기열에 썸네일·캡션과 함께 뜬다. 게시가 끝난 폴더는 `게시물/완료/`로 옮겨진다.
- 영상과 사진을 한 폴더에 섞으면 올리지 않고 텔레그램으로 알린다.

## 문제가 생기면
- **로그인 만료/다른 계정**: 게시를 멈추고 알림이 온다. 전용 프로필에서 다시 로그인하면 다음 확인 때 이어서 한다.
- **게시 실패**: 대시보드에서 '다시 시도'. 이미 올라간 쪽(인스타 또는 X)은 다시 올리지 않는다.
- **실행기가 게시 중에 꺼짐**: 다시 켜지면 그 항목을 실패로 돌린다. 계정에 올라갔는지 확인한 뒤 '다시 시도'.
