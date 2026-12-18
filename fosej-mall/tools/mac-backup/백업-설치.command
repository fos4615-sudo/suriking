#!/bin/bash
# FOSEJ 매일 23시 백업 설치 — 한 번만 실행하면 됩니다.
cd "$(dirname "$0")" || exit 1
export VOLTA_HOME="$HOME/.volta"; export PATH="$VOLTA_HOME/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
NODE="$(node -p 'process.execPath' 2>/dev/null)"
if [ -z "$NODE" ]; then echo "Node.js를 찾지 못했습니다."; read -r -p "Enter 키로 닫기"; exit 1; fi
DEST="$HOME/FOSEJ-Backup"; KEYDIR="$HOME/.fosej-backup"; PLIST="$HOME/Library/LaunchAgents/kr.suriking.fosej-backup.plist"
mkdir -p "$DEST" "$KEYDIR" "$HOME/Library/LaunchAgents"; chmod 700 "$DEST" "$KEYDIR"
cp fosej-backup.mjs "$DEST/fosej-backup.mjs"; chmod 600 "$DEST/fosej-backup.mjs"
if [ ! -s "$KEYDIR/token" ]; then
  ( umask 077; "$NODE" -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64url'))" > "$KEYDIR/token" )
  echo "새 백업 키를 만들었습니다(이 노트북에만 저장)."
fi
chmod 600 "$KEYDIR/token"
HASH="$("$NODE" -e "const fs=require('fs');process.stdout.write(require('crypto').createHash('sha256').update(fs.readFileSync(process.argv[1],'utf8').trim()).digest('hex'))" "$KEYDIR/token")"
echo "$HASH" > "백업키-해시.txt"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
 <key>Label</key><string>kr.suriking.fosej-backup</string>
 <key>ProgramArguments</key><array><string>$NODE</string><string>$DEST/fosej-backup.mjs</string></array>
 <key>StartCalendarInterval</key><dict><key>Hour</key><integer>23</integer><key>Minute</key><integer>0</integer></dict>
 <key>StandardOutPath</key><string>$DEST/logs/launchd.out</string>
 <key>StandardErrorPath</key><string>$DEST/logs/launchd.err</string>
</dict></plist>
PL
mkdir -p "$DEST/logs"
WPLIST="$HOME/Library/LaunchAgents/kr.suriking.fosej-witness.plist"
cat > "$WPLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
 <key>Label</key><string>kr.suriking.fosej-witness</string>
 <key>ProgramArguments</key><array><string>$NODE</string><string>$DEST/fosej-backup.mjs</string><string>--witness</string></array>
 <key>StartCalendarInterval</key><dict><key>Hour</key><integer>0</integer><key>Minute</key><integer>5</integer></dict>
 <key>StandardOutPath</key><string>$DEST/logs/witness.out</string>
 <key>StandardErrorPath</key><string>$DEST/logs/witness.err</string>
</dict></plist>
PL
launchctl bootout "gui/$(id -u)/kr.suriking.fosej-witness" 2>/dev/null
launchctl bootstrap "gui/$(id -u)" "$WPLIST" && echo "매일 00:05(하루 마감 직후) 거래 증명 메일을 등록했습니다." || echo "거래 증명 메일 등록에 실패했습니다."
launchctl bootout "gui/$(id -u)/kr.suriking.fosej-backup" 2>/dev/null
launchctl bootstrap "gui/$(id -u)" "$PLIST" && echo "매일 23:00 자동 백업을 등록했습니다." || echo "자동 실행 등록에 실패했습니다."
echo "설치 완료 · 백업 위치: $DEST"
echo "설치 결과: $(date '+%F %T') 백업 23:00 · 증명메일 00:05 등록됨, node=$NODE" > "설치-결과.txt"
read -r -p "Enter 키로 닫기"
