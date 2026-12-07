# 설치 안내 (포키 계정으로 처음 한 번)

대시보드, 저장소, 알림 봇, AI 키는 모두 포키 계정으로 만든다. 비밀값은 Vercel 환경변수에만 넣고 이 저장소(공개)에는 절대 올리지 않는다.

## 1. Vercel에 올리기 (5분)
1. https://vercel.com 에서 **GitHub으로 가입**한다(무료 Hobby).
2. **Add New → Project** → `altapo` 저장소 **Import**.
3. 설정 화면에서
   - Project Name: `tap-sns-dashboard` (주소가 `tap-sns-dashboard.vercel.app`이 된다)
   - **Root Directory: `tap-sns-dashboard`** (Edit 눌러 선택)
   - Framework Preset: Other
4. 아직 Deploy를 누르지 말고 2번으로 넘어가거나, 눌렀다면 환경변수를 넣은 뒤 **Redeploy**한다.

이후 GitHub `main`에 수정이 올라오면 자동으로 다시 배포된다.

## 2. 저장소(Redis) 연결 (3분)
1. Vercel 프로젝트 → **Storage** → **Upstash for Redis**(또는 Marketplace의 Upstash) → **Create**.
2. 요금제는 **Free**를 고른다. Free가 보이지 않으면 만들지 말고 https://upstash.com 에서 무료 Redis를 만든 뒤, REST URL과 Token을 3번의 `KV_REST_API_URL`, `KV_REST_API_TOKEN`에 직접 넣는다.
3. 지역은 도쿄(ap-northeast-1)를 권장한다.
4. 프로젝트에 연결(Connect)하면 `KV_REST_API_URL`, `KV_REST_API_TOKEN`이 자동으로 들어간다.

## 3. 환경변수 (Settings → Environment Variables, Production)
| 이름 | 값 |
|---|---|
| `SESSION_SECRET` | 아무도 모르는 긴 임의 문자열(40자 이상). 예: 비밀번호 생성기로 만든 값 |
| `SIGNUP_CODE` | 팀 가입 코드. 세 사람에게만 알려 준다 |
| `RUNNER_TOKEN` | 포키 PC 실행기 전용 임의 문자열(30자 이상). 실행기 설정에도 같은 값을 넣는다 |
| `DGRID_API_KEY` | 포키의 DGrid API 키 (AI 캡션, 3단계부터 사용) |
| `TG_BOT_TOKEN` | 4번에서 받은 봇 토큰 |
| `TG_BOT_USERNAME` | 봇 아이디(`@` 빼고) |
| `TG_WEBHOOK_SECRET` | 임의 문자열(영문·숫자 20자 이상) |

넣은 뒤 **Deployments → 최신 배포 → Redeploy**.

## 4. 텔레그램 알림 봇 (2분, 선택)
1. 텔레그램에서 `@BotFather` → `/newbot` → 이름과 아이디(예: `tap_sns_alert_bot`) 입력 → 토큰을 받는다.
2. 토큰과 아이디를 3번 표에 넣고 Redeploy.
3. 브라우저 주소창에 아래를 한 번 입력한다(`<...>` 부분을 바꿔서).
   ```
   https://api.telegram.org/bot<TG_BOT_TOKEN>/setWebhook?url=https://tap-sns-dashboard.vercel.app/api/telegram&secret_token=<TG_WEBHOOK_SECRET>
   ```
   `"ok":true`가 나오면 끝.
4. 대시보드 상단 **텔레그램 연결** → 봇 화면에서 **시작(Start)**. 알림 받을 사람마다 한 번씩 한다.

## 5. 첫 로그인
1. `https://tap-sns-dashboard.vercel.app` → **처음이면 가입하기** → 이름, 비밀번호(8자 이상), 팀 가입 코드.
2. 상단에 인스타그램·X 아이디를 입력하고 저장.
3. 설정 탭에서 캡션 언어, 말투, 해시태그 개수, 게시 시각을 정한다.

## 6. 포키 PC 준비 (2단계 이후 안내 추가 예정)
- Aside 설치 → 이 대시보드 전용 프로필 만들기 → 그 프로필에서 인스타그램과 X에 한 번 로그인(비밀번호는 Aside가 보관).
- PC는 켜 두고 잠자기 모드를 끈다.
