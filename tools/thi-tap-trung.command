#!/bin/bash
# CHE DO THI TAP TRUNG (macOS)
# 1. Ghi nho Zalo/Viber dang mo, roi thoat han.
# 2. Cho den khi bam Enter (thi xong) hoac het gio toi da.
# 3. Mo lai dung cac ung dung da tat.
# Bat "Khong lam phien" tren Mac: Control Center > Focus > Do Not Disturb > "For 1 hour" (tu tat sau 1 gio).

MAX_MINUTES=120
reopen=()

for app in Zalo Viber; do
  if pgrep -x "$app" >/dev/null; then
    reopen+=("$app")
    osascript -e "tell application \"$app\" to quit" >/dev/null 2>&1
    sleep 2
    pgrep -x "$app" >/dev/null && pkill -x "$app"
    echo "Da tat $app"
  fi
done
[ ${#reopen[@]} -eq 0 ] && echo "Khong thay Zalo/Viber dang chay."

echo ""
echo "=============================================================="
echo "  CHE DO THI DANG BAT. Hay mo trang thi va lam bai."
echo "  Thi xong: quay lai cua so nay va bam ENTER de khoi phuc."
echo "  (Tu dong khoi phuc sau $MAX_MINUTES phut neu quen.)"
echo "=============================================================="
read -r -t $((MAX_MINUTES * 60)) _

for app in "${reopen[@]}"; do
  open -a "$app" && echo "Da mo lai $app"
done
echo "Hoan tat."
