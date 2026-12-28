"""Check the controller catalog against both static homepages before publishing."""
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit


class Homepage(HTMLParser):
    """Keep the links on each game card separate so swaps can't go unnoticed."""

    def __init__(self, path):
        super().__init__()
        self.path = path
        self.images = set()
        self.cards = {}
        self.card = None
        self.reading_players = False
        self.feed(path.read_text(encoding="utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = attrs.get("class", "").split()
        if tag == "img":
            self.images.add(attrs["src"])
            for candidate in attrs.get("srcset", "").split(","):
                if candidate.strip():
                    self.images.add(candidate.split()[0])
        if tag == "meta" and attrs.get("property") == "og:image":
            self.images.add(urlsplit(attrs["content"]).path)

        if tag == "li" and "game" in classes:
            game = next((c.removeprefix("game--") for c in classes if c.startswith("game--")), None)
            if not game or game in self.cards:
                raise SystemExit(f"{self.path}: missing or duplicate game card id {game!r}")
            self.card = self.cards[game] = {"actions": [], "trailers": []}
        if self.card is not None:
            if "game__act" in classes:
                self.card["actions"].append(attrs["href"])
            if "game__play" in classes:
                self.card["trailers"].append(attrs["href"])
            if tag == "span" and attrs.get("role") == "img":
                self.card["player label"] = re.findall(r"\d+", attrs.get("aria-label", ""))
                self.reading_players = True

    def handle_data(self, text):
        if self.reading_players:
            self.card["players"] = re.findall(r"\d+", text)

    def handle_endtag(self, tag):
        if tag == "span":
            self.reading_players = False
        if tag == "li":
            self.card = None


root = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]
games = json.loads((root / "games-manifest.json").read_text(encoding="utf-8"))["games"]
if not games:
    raise SystemExit("Empty game catalog")

files = set()
ids = set()
for game in games:
    game_id = game.get("id")
    if not all(isinstance(game.get(k), str) and game[k].strip() for k in ("id", "name")) or game_id in ids:
        raise SystemExit(f"Invalid or duplicate catalog entry {game_id!r}")
    ids.add(game_id)
    # Both controller apps reject the entire catalog for a malformed host list.
    hosts = game.get("hosts", [])
    if not isinstance(hosts, list) or not all(isinstance(host, str) and host.strip() for host in hosts):
        raise SystemExit(f"{game_id}: hosts must be a list of nonblank strings")
    if "controllerBaseUrl" in game:
        url = urlsplit(game["controllerBaseUrl"])
        if url.scheme != "https" or url.hostname not in hosts:
            raise SystemExit(f"{game_id}: controllerBaseUrl needs an HTTPS host listed in hosts")
    for key in ("art", "icon"):
        if key in game:
            files.add(game[key])

for page in ("index.html", "de/index.html"):
    home = Homepage(root / page)
    files.update(home.images)
    if home.cards.keys() != ids:
        raise SystemExit(f"{page}: game cards differ from catalog for {sorted(ids ^ home.cards.keys())}")
    for game in games:
        card = home.cards[game["id"]]
        # Match the button order on both pages, independent of JSON key order.
        actions = [game["controllerBaseUrl"]] if "controllerBaseUrl" in game else []
        stores = game.get("tvStores", {})
        platforms = ("appletv", "androidtv")
        if not isinstance(stores, dict) or stores.keys() - set(platforms):
            raise SystemExit(f"{game['id']}: tvStores must map TV platforms to URLs")
        actions.extend(stores[key] for key in platforms if key in stores)
        trailers = [game["video"]] if "video" in game else []
        players = [str(game["minPlayers"]), str(game["maxPlayers"])]
        expected = {"actions": actions, "trailers": trailers, "players": players, "player label": players}
        for key, value in expected.items():
            if card.get(key) != value:
                raise SystemExit(f"{page}: {game['id']} {key} {card.get(key)} differ from catalog {value}")
        if "art" in game and game["art"] not in home.images:
            raise SystemExit(f"{page} does not show {game['art']}")

for url in sorted(files):
    if not re.fullmatch(r"/assets/artwork/[\w.-]+", url) or not (root / url[1:]).is_file():
        raise SystemExit(f"Missing artwork {url}")
print(f"Verified {len(games)} games and {len(files)} images on both homepages")
