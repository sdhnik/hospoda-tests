#!/usr/bin/env bash
# Навчальні кандидати Комори: опублікована версія з блокуванням публікації (good) і вона ж зламана (bad).
# Коміти існують лише на цій машині; дати сталі, тож SHA завжди ті самі. $1 — папка для репозиторіїв.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1"; cd "$1"
for r in komora pich bezmin; do git clone --quiet "https://github.com/sdhnik/$r"; done
cd komora; git config commit.gpgsign false
export GIT_AUTHOR_NAME=drill GIT_AUTHOR_EMAIL=drill@example.invalid GIT_COMMITTER_NAME=drill GIT_COMMITTER_EMAIL=drill@example.invalid
export GIT_AUTHOR_DATE='2026-12-27T12:00:00Z' GIT_COMMITTER_DATE='2026-12-27T12:00:00Z'
git checkout --quiet -b good 081adbc1256e; git apply "$here/komora.patch"; git add -A; git commit --quiet -m good
git checkout --quiet -b bad
grep -q 'u.amount - have' src/core/planStock.js
sed -i 's/u.amount - have/u.amount - have - 60/' src/core/planStock.js; git commit --quiet -am bad
git rev-parse good bad
