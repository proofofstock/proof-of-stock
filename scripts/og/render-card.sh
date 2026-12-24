#!/usr/bin/env bash
# scripts/og/render-card.sh: a 1200×675 PNG of the landing's side-by-side ("identity check or trade simulation"), for a
# post. It photographs the site's own /compare-card page, which shows the answer the landing holds at that moment, so
# the picture carries real figures and is NOT kept in the repository: name a file outside it.
#
#   CHROME=/path/to/chrome bash scripts/og/render-card.sh https://<site>/compare-card /path/outside/the/repo/card.png
set -euo pipefail
url=${1:?the address of /compare-card}
out=${2:?the PNG to write, outside the repository}
chrome=${CHROME:-$(command -v chromium || command -v google-chrome || command -v chrome || echo chrome)}
# preferredColorScheme=0 is dark: the site's own look, whatever the machine is set to.
"$chrome" --headless=new --disable-features=AutofillAiWalletPrivatePasses,AutofillAmbientAutofill --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --virtual-time-budget=5000 \
  --blink-settings=preferredColorScheme=0 --window-size=1200,675 --screenshot="$out" "$url" >/dev/null 2>&1
echo "wrote $out"
