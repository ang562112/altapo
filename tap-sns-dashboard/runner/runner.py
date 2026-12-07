#!/usr/bin/env python3
"""TAP SNS 실행기 — 포키 맥에서 계속 돌면서
1) 게시물 폴더를 읽어 썸네일·AI 캡션을 만들어 대시보드 대기열에 올리고
2) 게시할 시간이 된 항목을 Aside 전용 프로필로 인스타그램·X에 올리고
3) 하루 1번 두 계정의 성과 숫자를 읽어 대시보드에 보낸다.

표준 라이브러리만 쓴다(Python 3.9+). 설정은 config.json(같은 폴더, config.example.json 참고).
  python3 runner.py            # 계속 실행(몇 분마다 확인)
  python3 runner.py --once     # 한 번만 확인하고 끝
  python3 runner.py --check    # 설정·연결 점검만
  python3 runner.py --collect  # 성과 수집만 지금 실행
"""
import argparse
import base64
import datetime as dt
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(os.environ.get("TAP_RUNNER_DIR") or Path(__file__).resolve().parent)  # 설정·상태·기록 위치
KST = dt.timezone(dt.timedelta(hours=9))
VIDEO = {".mp4", ".mov", ".m4v"}
IMAGE = {".jpg", ".jpeg", ".png", ".webp", ".heic"}
DONE_DIR = "완료"
HOOKS = ["공감", "결과 먼저", "숫자 약속", "질문", "반전", "기타"]
UA = "tap-sns-runner/1.0"

CFG = {}
STATE = {}


# ---------------------------------------------------------------- 공통
def now_kst():
    return dt.datetime.now(KST)


def log(msg):
    line = now_kst().strftime("%Y-%m-%d %H:%M:%S") + " " + msg
    print(line, flush=True)
    p = HERE / "runner.log"
    try:
        if p.exists() and p.stat().st_size > 2_000_000:
            p.replace(HERE / "runner.log.old")
        with p.open("a", encoding="utf-8") as f:
            f.write(line + "\n")
    except OSError:
        pass


def load_config():
    p = HERE / "config.json"
    if not p.exists():
        sys.exit("config.json이 없습니다. config.example.json을 복사해 config.json으로 만들고 값을 채워 주세요.")
    c = json.loads(p.read_text(encoding="utf-8"))
    c.setdefault("poll_minutes", 5)
    c.setdefault("collect_time", "09:00")
    c.setdefault("dry_run", False)
    c.setdefault("dgrid_model", "anthropic/claude-sonnet-5.5")
    c.setdefault("aside_profile", "")
    c.setdefault("aside_bin", "")
    c["dgrid_key"] = os.environ.get("TAP_DGRID_KEY") or c.get("dgrid_key", "")
    c["dashboard"] = c["dashboard"].rstrip("/")
    c["folder"] = str(Path(os.path.expanduser(c["folder"])))
    for k in ("dashboard", "runner_token", "dgrid_key", "folder"):
        if not c.get(k) or "여기에" in str(c.get(k)):
            sys.exit(f"config.json의 {k} 값을 채워 주세요.")
    return c


def load_state():
    p = HERE / "state.json"
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"seen": {}, "posted": {}, "inflight": None, "last_collect": "", "alerts": {}}


def save_state():
    p = HERE / "state.json"
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(STATE, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(p)


def http(method, url, body=None, headers=None, timeout=60):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    h = {"Content-Type": "application/json", "User-Agent": UA}
    h.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode("utf-8") or "{}")
        except ValueError:
            return e.code, {}


def api(method, action, body=None):
    """대시보드 실행기 API 호출. 실패하면 예외."""
    st, j = http(method, f"{CFG['dashboard']}/api/runner?action={action}", body, {"x-runner-token": CFG["runner_token"]})
    if st >= 400:
        raise RuntimeError(f"대시보드 {action} 실패({st}): {j.get('error', '')}")
    return j


def alert(text, key=None):
    """대시보드를 거쳐 팀 텔레그램으로 알림. 같은 알림은 6시간에 한 번만."""
    key = key or text[:60]
    last = STATE.setdefault("alerts", {}).get(key, 0)
    if time.time() - last < 6 * 3600:
        return
    STATE["alerts"][key] = time.time()
    save_state()
    try:
        api("POST", "alert", {"text": text[:500]})
    except Exception as e:  # 알림 실패는 기록만
        log(f"ALERT_FAIL {e}")


# ---------------------------------------------------------------- 폴더 읽기
def media_files(folder):
    files = sorted([p for p in folder.iterdir() if p.is_file() and not p.name.startswith(".")], key=lambda p: p.name)
    vids = [p for p in files if p.suffix.lower() in VIDEO]
    imgs = [p for p in files if p.suffix.lower() in IMAGE]
    return vids, imgs


def classify(folder):
    """폴더 1개 → (kind, files, error)"""
    vids, imgs = media_files(folder)
    if vids and imgs:
        return None, [], "영상과 사진이 한 폴더에 섞여 있습니다(폴더 1개 = 게시물 1개)"
    if len(vids) > 1:
        return None, [], "영상은 폴더당 1개만 넣어 주세요"
    if vids:
        return "reel", vids, None
    if len(imgs) == 1:
        return "photo", imgs, None
    if 2 <= len(imgs) <= 20:
        return "carousel", imgs, None
    if len(imgs) > 20:
        return None, [], "사진은 20장까지 올릴 수 있습니다"
    return None, [], None  # 빈 폴더는 조용히 건너뜀


def signature(folder, files):
    h = hashlib.sha1()
    for p in files:
        s = p.stat()
        h.update(f"{p.name}|{s.st_size}|{int(s.st_mtime)}".encode())
    memo = folder / "memo.txt"
    if memo.exists():
        h.update(memo.read_bytes())
    return h.hexdigest()[:16]


def read_memo(folder):
    p = folder / "memo.txt"
    try:
        return p.read_text(encoding="utf-8").strip()[:800] if p.exists() else ""
    except OSError:
        return ""


def scan():
    root = Path(CFG["folder"])
    root.mkdir(parents=True, exist_ok=True)
    (root / DONE_DIR).mkdir(exist_ok=True)
    out = []
    for d in sorted(root.iterdir(), key=lambda p: p.name):
        if not d.is_dir() or d.name == DONE_DIR or d.name.startswith("."):
            continue
        kind, files, err = classify(d)
        out.append({"folder": d.name, "path": d, "kind": kind, "files": files, "error": err})
    return out


# ---------------------------------------------------------------- 이미지 도구(맥: sips/qlmanage, 그 밖: ffmpeg)
def have(cmd):
    return shutil.which(cmd) is not None


def run(cmd, timeout=120):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def to_small_jpeg(src, dst, size):
    """사진 한 장을 긴 변 size px JPEG로."""
    if have("sips"):
        r = run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "70", "-Z", str(size), str(src), "--out", str(dst)])
        return r.returncode == 0 and dst.exists()
    if have("ffmpeg"):
        r = run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(src), "-vf", f"scale='min({size},iw)':-2", "-frames:v", "1", "-q:v", "6", str(dst)])
        return r.returncode == 0 and dst.exists()
    return False


def video_frames(src, tmp, count=3):
    """영상에서 장면 몇 장(JPEG). 맥은 Quick Look 대표 장면 1장, ffmpeg가 있으면 여러 장."""
    frames = []
    if have("ffmpeg") and have("ffprobe"):
        r = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(src)])
        try:
            dur = float(r.stdout.strip())
        except ValueError:
            dur = 0
        for i in range(count):
            t = dur * (0.08 + 0.84 * i / max(1, count - 1)) if dur else i
            f = tmp / f"frame{i}.jpg"
            run(["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{t:.2f}", "-i", str(src), "-frames:v", "1", "-vf", "scale=-2:720", "-q:v", "5", str(f)])
            if f.exists():
                frames.append(f)
    elif have("qlmanage"):
        run(["qlmanage", "-t", "-s", "720", "-o", str(tmp), str(src)], timeout=60)
        pngs = list(tmp.glob(src.name + "*.png"))
        if pngs:
            f = tmp / "frame0.jpg"
            if to_small_jpeg(pngs[0], f, 720):
                frames.append(f)
    return frames


def data_url(p):
    return "data:image/jpeg;base64," + base64.b64encode(p.read_bytes()).decode()


def prepare_images(item, tmp):
    """AI에 보낼 이미지(최대 4장)와 대시보드 썸네일(작은 JPEG data URL)."""
    if item["kind"] == "reel":
        srcs = video_frames(item["files"][0], tmp)
    else:
        srcs = []
        for i, p in enumerate(item["files"][:4]):
            f = tmp / f"img{i}.jpg"
            if to_small_jpeg(p, f, 1024):
                srcs.append(f)
            elif p.suffix.lower() in (".jpg", ".jpeg") and p.stat().st_size < 1_500_000:
                srcs.append(p)
    thumb = ""
    if srcs:
        t = tmp / "thumb.jpg"
        if to_small_jpeg(srcs[0] if item["kind"] != "reel" else srcs[len(srcs) // 2], t, 240):
            u = data_url(t)
            if len(u) < 60000:
                thumb = u
    return srcs, thumb


# ---------------------------------------------------------------- AI(DGrid, OpenAI 호환)
def dgrid(messages, max_tokens=1200):
    st, j = http("POST", "https://api.dgrid.ai/v1/chat/completions",
                 {"model": CFG["dgrid_model"], "max_tokens": max_tokens, "messages": messages},
                 {"Authorization": "Bearer " + CFG["dgrid_key"]}, timeout=180)
    if st >= 400 or not j.get("choices"):
        raise RuntimeError(f"AI 호출 실패({st}): {str(j)[:200]}")
    return j["choices"][0]["message"]["content"]


def parse_json(text):
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        raise ValueError("JSON 없음")
    return json.loads(m.group(0))


LANG = {"ko": "한국어만", "en": "영어만", "ko+en": "한국어 문단 다음에 같은 뜻의 영어 문단"}


def x_len(s):
    """X 글자 수(한글·한자·이모지 등은 2, 영문·숫자는 1로 근사)."""
    return sum(1 if ord(ch) < 0x1100 else 2 for ch in s)


def fit_x(text, limit=270):
    text = text.strip()
    if x_len(text) <= limit:
        return text
    tags = " ".join(re.findall(r"#\S+", text)[:2])
    body = re.sub(r"\s*#\S+", "", text).strip()
    room = limit - x_len(tags) - 2
    out = ""
    for ch in body:
        if x_len(out + ch) > room:
            break
        out += ch
    return (out.rstrip() + "…" + ("\n" + tags if tags else "")).strip()


def finish_caption(text, cap, platform_key):
    text = (text or "").strip()
    for w in cap.get("bannedWords", []):
        if w:
            text = re.sub(re.escape(w), "", text, flags=re.I)
    if platform_key == "ig":
        if cap.get("fixedLine"):
            text += "\n\n" + cap["fixedLine"]
        have_tags = set(t.lower() for t in re.findall(r"#\S+", text))
        extra = [t for t in cap.get("fixedTags", []) if t.lower() not in have_tags]
        if extra:
            text += ("\n" if re.search(r"#\S+\s*$", text) else "\n\n") + " ".join(extra)
        return text[:2200]
    return fit_x(text)


def make_captions(item, images, settings):
    cap = settings["caption"]
    memo = read_memo(item["path"])
    kind_ko = {"reel": "릴스(세로 영상)", "photo": "사진 1장", "carousel": f"캐러셀(사진 {len(item['files'])}장)"}[item["kind"]]
    prompt = f"""너는 한국 여행·문화 SNS 계정의 카피라이터다. 첨부한 {'영상 장면' if item['kind'] == 'reel' else '사진'}을 보고 게시물 캡션을 써라.
- 게시물 종류: {kind_ko}
- 폴더 이름(참고): {item['folder']}
- 올린 사람 메모: {memo or '(없음)'}
- 말투: {cap.get('tone') or '친근하고 가볍게'} / 이모지: {cap.get('emoji', '보통')}
- 인스타그램 캡션 언어: {LANG.get(cap['ig']['lang'], '한국어만')}. 해시태그 {cap.get('hashtagCount', 5)}개를 맨 끝에.
- X 캡션 언어: {LANG.get(cap['x']['lang'], '영어만')}. 짧게(한글 기준 120자 이내), 해시태그 1~2개.
- 금지어(절대 쓰지 말 것): {', '.join(cap.get('bannedWords', [])) or '없음'}
- 사진에 없는 사실(가격, 영업시간, 순위 등)은 지어내지 말 것.
- topic: 이 게시물의 주제를 2~4글자 한국어 한 단어로(예: 여행, 음식, 문화, 일상, 쇼핑).
- hook: {'릴스 첫 장면의 훅 유형을 다음 중 하나로: ' + ', '.join(HOOKS) if item['kind'] == 'reel' else '빈 문자열'}
JSON 한 개만 답하라: {{"ig": "...", "x": "...", "topic": "...", "hook": "..."}}"""
    content = [{"type": "text", "text": prompt}] + [{"type": "image_url", "image_url": {"url": data_url(p)}} for p in images[:4]]
    last = None
    for _ in range(3):
        raw = ""
        try:
            raw = dgrid([{"role": "user", "content": content}])
            j = parse_json(raw)
            hook = j.get("hook", "") if item["kind"] == "reel" else ""
            return {
                "ig": finish_caption(j.get("ig", ""), cap, "ig"),
                "x": finish_caption(j.get("x", ""), cap, "x"),
                "topic": str(j.get("topic", "")).strip()[:10],
                "hook": hook if hook in HOOKS else ("기타" if item["kind"] == "reel" else ""),
            }
        except Exception as e:
            last = e
            log(f"CAPTION_RETRY {item['folder']}: {e} / 답 앞부분: {raw[:120]!r}")
            time.sleep(3)
    raise RuntimeError(f"캡션 생성 실패: {last}")


# ---------------------------------------------------------------- Aside
def aside_bin():
    if CFG.get("aside_bin"):
        return CFG["aside_bin"]
    for c in (shutil.which("aside"), str(Path.home() / ".aside" / "bin" / "aside"),
              str(Path(os.environ.get("LOCALAPPDATA", "")) / "Aside" / "CLI" / "current" / "aside.exe")):
        if c and Path(c).exists():
            return c
    raise RuntimeError("Aside CLI(aside)를 찾지 못했습니다. config.json의 aside_bin에 경로를 적어 주세요.")


def aside(prompt, title, timeout_min=20):
    """Aside 에이전트에게 일을 맡기고 마지막 JSON 답을 돌려준다."""
    cmd = [aside_bin(), "exec", "--json", "--agent", "other", "--title", title,
           "--permission", "full-access", "--timeout", f"{timeout_min}m"]
    if CFG.get("aside_profile"):
        cmd += ["--profile", CFG["aside_profile"]]
    cmd.append(prompt)
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout_min * 60 + 120)
    out = r.stdout.strip()
    try:
        wrap = json.loads(out)
        answer = wrap.get("answer") or wrap.get("result") or ""
    except ValueError:
        answer = out
    if not answer:
        raise RuntimeError(f"Aside 응답 없음(종료코드 {r.returncode}): {(r.stderr or '')[-300:]}")
    return parse_json(answer if isinstance(answer, str) else json.dumps(answer))


def copy_media(files, tmp):
    """Aside가 읽을 수 있게 영문 이름으로 복사(HEIC는 JPEG로 변환)."""
    out = []
    for i, p in enumerate(files):
        ext = p.suffix.lower()
        dst = tmp / f"tap_{i + 1:02d}{'.jpg' if ext == '.heic' else ext}"
        if ext == ".heic":
            if not to_small_jpeg(p, dst, 3000):
                raise RuntimeError(f"HEIC 변환 실패: {p.name}")
        else:
            shutil.copy2(p, dst)
        out.append(str(dst))
    return out


RESULT_RULE = """
마지막 답은 JSON 한 개만: {"status": "ok" | "dry_run" | "already_posted" | "account_mismatch" | "not_logged_in" | "error", "url": "게시물 주소", "error": "실패 이유(한국어 한 줄)"}"""


def post_instagram(item, paths, caption, handle):
    crop = "9:16" if item["kind"] == "reel" else "4:5"
    final = ("공유 버튼은 누르지 말고(시험 실행) 창을 닫은 뒤 status를 dry_run으로 답해 주세요."
             if CFG["dry_run"] else "공유를 누르고 '공유되었습니다'가 뜰 때까지(10~40초) 기다린 뒤, 프로필에서 방금 올린 게시물 주소를 확인해 주세요.")
    return aside(f"""instagram.com에 게시물을 올려 주세요.
1. 왼쪽 사이드바 프로필 사진 alt("<아이디>님의 프로필 사진")로 로그인 계정이 정확히 @{handle} 인지 확인하세요. 로그인이 안 되어 있으면 not_logged_in, 다른 계정이면 account_mismatch로 답하고 아무것도 바꾸지 마세요(로그아웃·계정 전환 금지).
2. 중복 확인: https://www.instagram.com/{handle}/ 최근 게시물 3개 중 캡션 첫 줄이 아래 캡션 첫 줄과 같은 것이 있으면 올리지 말고 already_posted와 그 주소로 답하세요.
3. 만들기 → 아래 파일을 순서대로 업로드(파일 선택 창이 세션 폴더 밖 경로를 거부하면 세션 임시 폴더로 복사해서 올리세요):
{json.dumps(paths, ensure_ascii=False)}
4. 자르기 비율 {crop}, 다음 → 다음. 필터·음악·위치·사람 태그는 넣지 마세요. 영상 커버는 기본값 그대로 두세요.
5. 캡션 칸에 아래 캡션을 줄바꿈 그대로 넣고, 넣은 뒤 줄바꿈이 유지됐는지 확인하세요:
{json.dumps(caption, ensure_ascii=False)}
6. {final}
{RESULT_RULE}""", f"인스타 게시: {item['folder']}")


def post_x(item, paths, caption, handle):
    if item["kind"] == "carousel":
        paths = paths[:4]
    final = ("게시하기 버튼은 누르지 말고(시험 실행) 작성 창을 닫고 임시저장하지 말고 status를 dry_run으로 답해 주세요."
             if CFG["dry_run"] else "게시하기를 누르고 업로드가 끝날 때까지 기다린 뒤, 프로필에서 방금 올린 글 주소(https://x.com/.../status/...)를 확인해 주세요.")
    return aside(f"""x.com에 글을 올려 주세요.
1. 왼쪽 아래 계정 버튼에서 로그인 계정이 정확히 @{handle} 인지 확인하세요. 로그인이 안 되어 있으면 not_logged_in, 다른 계정이면 account_mismatch로 답하고 아무것도 바꾸지 마세요.
2. 중복 확인: https://x.com/{handle} 최근 글 3개 중 본문 첫 줄이 아래 글 첫 줄과 같은 것이 있으면 올리지 말고 already_posted와 그 주소로 답하세요.
3. 새 글 작성 창에서 아래 파일을 첨부하세요(파일 선택 창이 세션 폴더 밖 경로를 거부하면 세션 임시 폴더로 복사해서 올리세요):
{json.dumps(paths, ensure_ascii=False)}
4. 본문에 아래 글을 그대로 넣으세요:
{json.dumps(caption, ensure_ascii=False)}
5. {final}
{RESULT_RULE}""", f"X 게시: {item['folder']}")


# ---------------------------------------------------------------- 대기열 올리기
def sync_folders(server_folders, settings):
    on_server = {f["folder"] for f in server_folders}
    for it in scan():
        name = it["folder"]
        if it["error"]:
            if STATE["seen"].get(name, {}).get("error") != it["error"]:
                log(f"SKIP {name}: {it['error']}")
                alert(f"[TAP SNS] 게시물 폴더 '{name}'을 올리지 못했어요: {it['error']}", "folder:" + name)
                STATE["seen"][name] = {"error": it["error"]}
                save_state()
            continue
        if not it["kind"]:
            continue
        sig = signature(it["path"], it["files"])
        seen = STATE["seen"].get(name, {})
        if seen.get("sig") == sig and name in on_server:
            continue
        with tempfile.TemporaryDirectory() as td:
            imgs, thumb = prepare_images(it, Path(td))
            if seen.get("sig") == sig and seen.get("captions"):
                caps = seen["captions"]  # 서버만 비었으면 저장해 둔 캡션을 다시 쓴다
            else:
                log(f"CAPTION {name} ({it['kind']}, 이미지 {len(imgs)}장)")
                caps = make_captions(it, imgs, settings)
        body = {"folder": name, "kind": it["kind"], "count": len(it["files"]), "thumb": thumb,
                "captions": {"ig": caps["ig"], "x": caps["x"]}, "topic": caps["topic"], "hook": caps["hook"]}
        r = api("POST", "upsert", body)
        STATE["seen"][name] = {"sig": sig, "captions": caps, "id": r.get("id")}
        save_state()
        log(f"UPSERT {name} -> {r.get('id')}{' (이미 진행됨)' if r.get('skipped') else ''}")


# ---------------------------------------------------------------- 게시
LOGIN_FAIL = {"account_mismatch": "다른 계정으로 로그인되어 있어요", "not_logged_in": "로그인이 풀렸어요"}


def publish(due, settings):
    name = due["folder"]
    folder = Path(CFG["folder"]) / name
    kind, files, err = classify(folder) if folder.exists() else (None, [], "폴더가 없습니다(이름이 바뀌었거나 지워짐)")
    if CFG["dry_run"]:
        if due["id"] in STATE.setdefault("dry", []):
            return None  # 시험 실행은 항목마다 한 번만
        STATE["dry"].append(due["id"])
        save_state()
        log(f"DRY_RUN {name}")
    else:
        api("POST", "start", {"id": due["id"]})
        STATE["inflight"] = due["id"]
        save_state()
    done = STATE["posted"].setdefault(due["id"], {"folder": name})
    res = {"ig": {"ok": False}, "x": {"ok": False}}
    login = {}
    if err or not kind:
        res["ig"]["error"] = res["x"]["error"] = err or "올릴 파일이 없습니다"
    else:
        handles = {"ig": settings["accounts"]["ig"]["handle"], "x": settings["accounts"]["x"]["handle"]}
        with tempfile.TemporaryDirectory() as td:
            paths = copy_media(files, Path(td))
            for key, fn in (("ig", post_instagram), ("x", post_x)):
                if done.get(key, {}).get("ok"):  # 다시 시도할 때 이미 올라간 쪽은 건너뜀
                    res[key] = done[key]
                    continue
                if not handles[key]:
                    res[key] = {"ok": False, "error": "대시보드에 아이디가 없습니다"}
                    continue
                try:
                    r = fn({"folder": name, "kind": kind}, paths, due["captions"][key], handles[key])
                except Exception as e:
                    r = {"status": "error", "error": str(e)[:200]}
                st = r.get("status")
                log(f"POST {key} {name}: {st} {r.get('url', '')} {r.get('error', '')}")
                if st in ("ok", "already_posted"):
                    res[key] = {"ok": True, "url": r.get("url", "")}
                    login[key] = "ok"
                elif st == "dry_run":
                    res[key] = {"ok": True, "url": "", "dry": True}
                else:
                    res[key] = {"ok": False, "error": LOGIN_FAIL.get(st) or r.get("error") or "알 수 없는 오류"}
                    if st in LOGIN_FAIL:
                        login[key] = "expired"
                if not CFG["dry_run"]:
                    done[key] = res[key]
                    save_state()
    if login and not CFG["dry_run"]:
        try:
            api("POST", "login", login)
        except Exception as e:
            log(f"LOGIN_REPORT_FAIL {e}")
    if CFG["dry_run"]:
        log(f"DRY_RUN_RESULT {json.dumps(res, ensure_ascii=False)}")
        return res
    out = api("POST", "result", {"id": due["id"], "ig": res["ig"], "x": res["x"]})
    STATE["inflight"] = None
    if res["ig"]["ok"] and res["x"]["ok"]:
        done.update({"date": int(time.time() * 1000), "topic": due.get("topic", ""), "hook": due.get("hook", ""), "kind": kind})
        dst = Path(CFG["folder"]) / DONE_DIR / name
        if folder.exists():
            if dst.exists():
                dst = dst.with_name(name + "_" + now_kst().strftime("%H%M%S"))
            folder.replace(dst)
    save_state()
    log(f"RESULT {name}: {out.get('status')} 카운트 {out.get('auto', {}).get('streak')}")
    return res


def recover_inflight():
    """게시 도중 꺼졌던 항목은 실패로 돌려 사람이 '다시 시도'를 누르게 한다(이미 올라간 쪽은 다시 올리지 않음)."""
    iid = STATE.get("inflight")
    if not iid:
        return
    done = STATE["posted"].get(iid, {})
    body = {"id": iid}
    for k in ("ig", "x"):
        body[k] = done.get(k) if done.get(k, {}).get("ok") else {"ok": False, "error": "실행기가 게시 중에 멈췄습니다. 계정에 올라갔는지 확인 후 다시 시도해 주세요."}
    try:
        api("POST", "result", body)
    except Exception as e:
        log(f"RECOVER_FAIL {e}")
        return
    STATE["inflight"] = None
    save_state()


# ---------------------------------------------------------------- 성과 수집
def collect(settings):
    ig, xh = settings["accounts"]["ig"]["handle"], settings["accounts"]["x"]["handle"]
    known = {}
    for v in STATE["posted"].values():
        for k in ("ig", "x"):
            u = (v.get(k) or {}).get("url")
            if u:
                known[u.rstrip("/")] = v
    posts, account, login = [], {}, {}
    if ig:
        try:
            r = aside(f"""instagram.com에서 @{ig} 계정의 성과 숫자를 읽어 주세요(읽기 전용, 아무것도 바꾸지 말 것).
1. 로그인 계정이 @{ig}인지 먼저 확인하세요. 아니면 status를 account_mismatch 또는 not_logged_in으로 답하세요.
2. 프로필에서 팔로워 수를 읽으세요. 프로페셔널 대시보드(인사이트)에서 최근 30일 조회수·도달 계정 수와 30일 전 팔로워 수를 읽을 수 있으면 읽으세요.
3. 최근 90일 게시물(최대 40개)마다 게시물의 '인사이트 보기'를 열어 다음을 읽으세요: 게시 날짜, 종류(reel/carousel/photo), 캡션 첫 줄, 주소, 도달, 조회, 좋아요, 댓글, 저장, 공유, 릴스면 평균 시청 시간(초)과 넘김률(%) — 화면에 없는 값은 null.
마지막 답은 JSON 한 개만:
{{"status":"ok","account":{{"followers":0,"followersPrev":null,"views30":null,"reach30":null}},
 "posts":[{{"date":"YYYY-MM-DD","format":"reel","title":"캡션 첫 줄","url":"https://www.instagram.com/p/...","reach":0,"views":0,"likes":0,"comments":0,"saves":0,"shares":0,"avgWatch":null,"skipRate":null}}]}}""", "인스타 성과 수집", 40)
            if r.get("status") in LOGIN_FAIL:
                login["ig"] = "expired"
            else:
                login["ig"] = "ok"
                account["ig"] = r.get("account") or {}
                posts += [norm_post(p, "ig", known) for p in r.get("posts", [])]
        except Exception as e:
            log(f"COLLECT_IG_FAIL {e}")
    if xh:
        try:
            r = aside(f"""x.com에서 @{xh} 계정의 공개 숫자를 읽어 주세요(읽기 전용, 아무것도 바꾸지 말 것).
1. https://x.com/{xh} 에서 팔로워 수를 읽으세요.
2. 최근 90일 글(최대 40개, 리포스트 제외)마다 날짜, 본문 첫 줄, 주소, 첨부 종류(video/photo/none), 조회수, 좋아요, 리포스트, 답글 수를 읽으세요.
마지막 답은 JSON 한 개만:
{{"status":"ok","account":{{"followers":0}},"posts":[{{"date":"YYYY-MM-DD","format":"photo","title":"본문 첫 줄","url":"https://x.com/{xh}/status/...","views":0,"likes":0,"reposts":0,"replies":0}}]}}""", "X 성과 수집", 30)
            account["x"] = r.get("account") or {}
            posts += [norm_post(p, "x", known) for p in r.get("posts", [])]
        except Exception as e:
            log(f"COLLECT_X_FAIL {e}")
    if login:
        try:
            api("POST", "login", login)
        except Exception as e:
            log(f"LOGIN_REPORT_FAIL {e}")
    posts = [p for p in posts if p]
    if not posts:
        alert("[TAP SNS] 오늘 성과 수집에 실패했어요. 맥이 켜져 있는지, Aside 로그인이 유지되는지 확인해 주세요.", "collect")
        return False
    prev = STATE.get("followers_hist", {})
    today = now_kst().strftime("%Y-%m-%d")
    for k in ("ig", "x"):
        a = account.get(k) or {}
        if a.get("followers") is not None:
            hist = prev.setdefault(k, {})
            hist[today] = a["followers"]
            old = sorted(d for d in hist if d <= (now_kst() - dt.timedelta(days=30)).strftime("%Y-%m-%d"))
            if a.get("followersPrev") is None and old:
                a["followersPrev"] = hist[old[-1]]
            for d in sorted(hist)[:-120]:
                hist.pop(d)
    STATE["followers_hist"] = prev
    insights = make_insights(posts)
    api("POST", "perf", {"account": account, "posts": posts, "insights": insights})
    log(f"COLLECT ok: 게시물 {len(posts)}개, 가설 {len(insights)}개")
    return True


def num(v):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        return v
    s = str(v).replace(",", "").strip()
    m = re.match(r"^([\d.]+)\s*([천만KkMm]?)", s)
    if not m:
        return None
    mult = {"천": 1e3, "만": 1e4, "K": 1e3, "k": 1e3, "M": 1e6, "m": 1e6}.get(m.group(2), 1)
    return round(float(m.group(1)) * mult)


def norm_post(p, plat, known):
    try:
        d = dt.datetime.strptime(str(p.get("date"))[:10], "%Y-%m-%d").replace(hour=12, tzinfo=KST)
    except ValueError:
        return None
    url = str(p.get("url") or "").rstrip("/")
    meta = known.get(url, {})
    fmt = p.get("format") if p.get("format") in ("reel", "carousel", "photo") else ("reel" if p.get("format") == "video" else "photo")
    skip = num(p.get("skipRate"))
    out = {"id": plat + ":" + (url.rsplit("/", 1)[-1] or str(p.get("title"))[:20]), "platform": plat, "date": int(d.timestamp() * 1000),
           "format": meta.get("kind") or fmt, "topic": meta.get("topic", ""), "hook": meta.get("hook", ""),
           "title": str(p.get("title") or "")[:80], "url": url,
           "reach": num(p.get("reach")), "views": num(p.get("views")), "likes": num(p.get("likes")), "comments": num(p.get("comments")),
           "saves": num(p.get("saves")), "shares": num(p.get("shares")), "reposts": num(p.get("reposts")), "replies": num(p.get("replies")),
           "avgWatch": num(p.get("avgWatch")), "skipRate": (skip / 100 if skip is not None and skip > 1 else skip)}
    return out


def make_insights(posts):
    ig = [p for p in posts if p["platform"] == "ig" and p.get("reach")]
    if len(ig) < 3:
        return []
    rows = [{k: p.get(k) for k in ("date", "format", "topic", "hook", "title", "reach", "saves", "shares", "skipRate", "avgWatch")} for p in ig[:40]]
    try:
        j = parse_json(dgrid([{"role": "user", "content": f"""인스타그램 게시물 성과 표다(JSON). 다음 기획에 도움이 될 분석을 써라.
규칙: 원인을 단정하지 말고 '~일 가능성이 있어요'처럼 쓴다. 표본이 적으면 그렇다고 밝힌다. 표에 없는 사실은 지어내지 않는다.
JSON 한 개만: {{"hypotheses": ["가설 3개"], "experiments": ["다음 실험 2개"]}}
{json.dumps(rows, ensure_ascii=False)}"""}], 900))
        return ([{"kind": "hypothesis", "text": str(t)[:200]} for t in j.get("hypotheses", [])[:3]]
                + [{"kind": "experiment", "text": str(t)[:200]} for t in j.get("experiments", [])[:2]])
    except Exception as e:
        log(f"INSIGHT_FAIL {e}")
        return []


# ---------------------------------------------------------------- 실행
def tick():
    d = api("GET", "due")
    settings = d["settings"]
    sync_folders(d.get("folders", []), settings)
    if d.get("blocked"):
        log("BLOCKED 로그인 만료 상태라 게시를 멈춥니다(포키 맥 Aside 전용 프로필에서 다시 로그인)")
    elif d.get("due"):
        publish(d["due"], settings)
    hhmm = CFG["collect_time"]
    today = now_kst().strftime("%Y-%m-%d")
    if STATE.get("last_collect") != today and now_kst().strftime("%H:%M") >= hhmm:
        STATE["last_collect"] = today
        save_state()
        collect(settings)


def check():
    print("설정 파일: OK")
    print("게시물 폴더:", CFG["folder"])
    try:
        d = api("GET", "due")
        print("대시보드 연결: OK (아이디 인스타 @%s / X @%s)" % (d["settings"]["accounts"]["ig"]["handle"] or "-", d["settings"]["accounts"]["x"]["handle"] or "-"))
    except Exception as e:
        print("대시보드 연결: 실패 -", e)
    try:
        print("Aside CLI:", aside_bin())
    except Exception as e:
        print("Aside CLI: 없음 -", e)
    print("썸네일 도구:", "sips/qlmanage(맥 기본)" if have("sips") else ("ffmpeg" if have("ffmpeg") else "없음(썸네일 없이 진행)"))
    try:
        t = dgrid([{"role": "user", "content": "한 단어로만 답해: 안녕"}], 20)
        print("AI(DGrid): OK -", t.strip()[:20])
    except Exception as e:
        print("AI(DGrid): 실패 -", e)
    for it in scan():
        print(" 폴더", it["folder"], "→", it["kind"] or "-", len(it["files"]), "개", it["error"] or "")
    print("시험 실행(dry_run):", CFG["dry_run"])


def main():
    global CFG, STATE
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--collect", action="store_true")
    a = ap.parse_args()
    CFG = load_config()
    STATE = load_state()
    if a.check:
        return check()
    if a.collect:
        d = api("GET", "due")
        return collect(d["settings"])
    log(f"START {platform.system()} 폴더={CFG['folder']} 시험실행={CFG['dry_run']}")
    recover_inflight()
    fails = 0
    while True:
        try:
            tick()
            fails = 0
        except Exception as e:
            fails += 1
            log(f"TICK_FAIL {type(e).__name__}: {e}")
            if fails >= 3:
                log(traceback.format_exc()[-800:])
                alert(f"[TAP SNS] 실행기에 문제가 계속 생기고 있어요: {str(e)[:150]}", "tick")
        if a.once:
            break
        time.sleep(max(1, int(CFG["poll_minutes"])) * 60)


if __name__ == "__main__":
    main()
