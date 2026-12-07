#!/bin/bash
# TAP SNS 실행기를 맥 로그인 때 자동 실행되게 등록한다(launchd). 실행 중에는 잠자기를 막는다(caffeinate).
#   설치:  bash install_mac.sh
#   제거:  bash install_mac.sh uninstall
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
LABEL="kr.tap.sns-runner"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PY="$(command -v python3 || true)"

if [ "${1:-}" = "uninstall" ]; then
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "제거했습니다."
  exit 0
fi

[ -n "$PY" ] || { echo "python3가 없습니다. 터미널에서 'xcode-select --install'을 먼저 실행해 주세요."; exit 1; }
[ -f "$DIR/config.json" ] || { echo "config.json이 없습니다. config.example.json을 복사해 값을 채운 뒤 다시 실행해 주세요."; exit 1; }

"$PY" "$DIR/runner.py" --check

mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/caffeinate</string><string>-is</string>
    <string>$PY</string><string>$DIR/runner.py</string>
  </array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:$HOME/.aside/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>StandardOutPath</key><string>$DIR/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$DIR/launchd.err.log</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "등록했습니다. 기록은 $DIR/runner.log 에서 볼 수 있어요."
