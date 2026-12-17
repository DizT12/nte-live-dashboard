#!/bin/bash
# Scrape live + push state.json ke GitHub (Vercel deploy otomatis)
set -u
cd /root/nte-live-dashboard || exit 1
LOG=/var/log/nte-scrape.log
echo "=== $(date -Is) scrape start" >> "$LOG"
timeout 240 node scrape.mjs --once >> "$LOG" 2>&1 || { echo "scrape gagal" >> "$LOG"; exit 0; }
git add state.json
if git -c user.email="rexdev@users.noreply.github.com" -c user.name="DizT12" commit -m "chore: update scraped state" >> "$LOG" 2>&1; then
  git push origin main -q >> "$LOG" 2>&1 && echo "pushed" >> "$LOG" || echo "push gagal" >> "$LOG"
else
  echo "tidak ada perubahan" >> "$LOG"
fi
