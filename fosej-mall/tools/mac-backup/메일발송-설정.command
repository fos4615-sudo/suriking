#!/bin/bash
# 거래 증명 메일 발송 설정 — Gmail 앱 비밀번호를 이 맥북에만 저장합니다(화면에 보이지 않음).
cd "$(dirname "$0")" || exit 1
export VOLTA_HOME="$HOME/.volta"; export PATH="$VOLTA_HOME/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
KEYDIR="$HOME/.fosej-backup"; mkdir -p "$KEYDIR"; chmod 700 "$KEYDIR"
read -r -p "보내는 Gmail 주소 [fos4615@gmail.com]: " FROM; FROM="${FROM:-fos4615@gmail.com}"
echo "Google 계정 > 보안 > 앱 비밀번호에서 만든 16자리 비밀번호를 붙여 넣고 Enter (화면에는 보이지 않습니다):"
read -r -s PW; echo
PW="$(printf '%s' "$PW" | tr -d ' ')"
if [ ${#PW} -lt 16 ]; then echo "비밀번호가 짧습니다. 다시 실행해 주세요."; read -r -p "Enter 키로 닫기"; exit 1; fi
( umask 077; printf 'machine smtp.gmail.com login %s password %s\n' "$FROM" "$PW" > "$KEYDIR/smtp.netrc" )
unset PW; chmod 600 "$KEYDIR/smtp.netrc"
cp fosej-backup.mjs "$HOME/FOSEJ-Backup/fosej-backup.mjs"; chmod 600 "$HOME/FOSEJ-Backup/fosej-backup.mjs"
echo "저장했습니다. 시험 메일을 $FROM 로 보냅니다..."
node "$HOME/FOSEJ-Backup/fosej-backup.mjs" --test-mail && echo "시험 메일 발송 성공 · 받은편지함을 확인해 주세요." || echo "시험 메일 발송 실패 · 앱 비밀번호를 확인해 주세요."
tail -1 "$HOME/FOSEJ-Backup/logs/backup.log" > "메일발송-설정-결과.txt"
read -r -p "Enter 키로 닫기"
