"""Check the controller catalog against both static homepages before publishing."""
import json
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
games = json.loads((root / "games-manifest.json").read_text())["games"]
if not games:
    raise SystemExit("Empty game catalog")

files = set()
for game in games:
    for key in ("art", "icon"):
        if key in game:
            files.add(game[key])

for page in ("index.html", "de/index.html"):
    html = (root / page).read_text()
    # Includes the hero, srcset candidates, card images and social preview.
    images = set(re.findall(r'/assets/artwork/[^"\s,]+', html))
    files.update(images)
    for game in games:
        if "art" in game and game["art"] not in images:
            raise SystemExit(f"{page} does not show {game['art']}")
        for url in game.get("tvStores", {}).values():
            if f'href="{url}"' not in html:
                raise SystemExit(f"{page} is missing {url}")
        if "video" in game and f'href="{game["video"]}"' not in html:
            raise SystemExit(f"{page} does not play {game['video']}")

for url in sorted(files):
    if not url.startswith("/assets/artwork/") or not (root / url[1:]).is_file():
        raise SystemExit(f"Missing artwork {url}")
print(f"Verified {len(games)} games and {len(files)} images")
