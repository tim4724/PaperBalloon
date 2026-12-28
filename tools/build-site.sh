#!/usr/bin/env bash
# Build the deploy bundle in a fresh directory, leaving the source untouched.
set -euo pipefail
bundle=${1:?Usage: tools/build-site.sh NEW_DIRECTORY}
mkdir "$bundle"
bundle=$(cd "$bundle" && pwd)
cd "$(dirname "$0")/.."

# Only tracked files. The cleanup job lives beside the document root.
git ls-files -z -- ':!.git*' ':!README.md' ':!tools' |
  rsync -a --from0 --files-from=- ./ "$bundle/site/"
cp tools/paperballoon-cleanup.php "$bundle/"
python3 tools/check-catalog.py "$bundle/site"

# Preserve the JS syntax level used by the launcher webviews.
cd "$bundle/site"
npx --yes esbuild@0.28.2 assets/*.js --minify --target=es5 --outdir=assets --allow-overwrite --log-level=warning
npx --yes esbuild@0.28.2 assets/*.css --minify --outdir=assets --allow-overwrite --log-level=warning

# Apache caches versioned links for a year. Stamp the minified bytes and
# fail on a missing file instead of publishing a broken link.
python3 - <<'PY'
import hashlib
import re
from pathlib import Path

versions = {
    "/" + str(path): hashlib.sha256(path.read_bytes()).hexdigest()[:10]
    for pattern in ("*.js", "*.css") for path in Path("assets").glob(pattern)
}

def stamp(match):
    url = match[1]
    if url not in versions:
        raise SystemExit(f"{page} links to missing asset {url}")
    return f"{url}?v={versions[url]}"

for page in Path(".").rglob("*.html"):
    html = page.read_text(encoding="utf-8")
    stamped = re.sub(r"""(/assets/[^'"\s?]+\.(?:css|js))(?:\?v=[^'"]*)?(?=['"])""", stamp, html)
    page.write_text(stamped, encoding="utf-8")
PY
