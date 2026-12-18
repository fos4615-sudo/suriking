#!/bin/bash
# 23시를 기다리지 않고 지금 한 번 백업합니다.
launchctl kickstart "gui/$(id -u)/kr.suriking.fosej-backup" 2>/dev/null && sleep 8
tail -5 "$HOME/FOSEJ-Backup/logs/backup.log" 2>/dev/null | tee "$(dirname "$0")/최근-백업-기록.txt"
open "$HOME/FOSEJ-Backup"
read -r -p "Enter 키로 닫기"
