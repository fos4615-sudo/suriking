#!/bin/bash
# 매일 자동 백업을 멈춥니다(이미 받은 백업 파일은 그대로 둡니다).
launchctl bootout "gui/$(id -u)/kr.suriking.fosej-backup" 2>/dev/null
mv "$HOME/Library/LaunchAgents/kr.suriking.fosej-backup.plist" "$HOME/FOSEJ-Backup/해제된-설정.plist" 2>/dev/null
echo "자동 백업을 멈췄습니다. 백업 파일은 ~/FOSEJ-Backup 에 그대로 있습니다."; read -r -p "Enter 키로 닫기"
