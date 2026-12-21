# Paper Balloon website

[Paper Balloon](https://paperballoon.games) is a set of party games played on
one shared screen, with phones as the controllers. This is its website: the
home page, a contact form, the legal pages, and the feedback service the games
share. The phone app is
[Paper Balloon Controller](https://github.com/tim4724/PaperBalloon-Controller).

## How it works

Plain HTML, CSS and JavaScript on Apache with PHP 8.6 (Hetzner Webhosting).
The PHP endpoints use `mbstring` and `posix`. The site needs no build step.

- The controller apps fetch `games-manifest.json` on every launch. Give changed
  images new filenames and use the 1280px cover in the manifest. Update both
  homepages, including their responsive images and link previews. Keep the
  previous manifest's cover and icon available for apps with a cached catalog.
  Check that a new trailer URL serves the new video before publishing it.
  Run `python3 tools/check-catalog.py` and update the
  [controller's offline catalog](https://github.com/tim4724/PaperBalloon-Controller#where-things-live).
- A TV app gets a button on its home page card only once anyone can open its
  store listing: production or an open test, never a closed one. The buttons
  link the same pages as the manifest's `tvStores`.
- The privacy policy describes what the PHP endpoints store. Change them
  together.

## Local preview

The preview and endpoint tests both build from `tools/Dockerfile`. Update
its PHP version when changing the version in konsoleH.

```sh
docker build -t paperballoon-php - < tools/Dockerfile
docker run --rm -p 8000:80 -v "$PWD":/var/www/html:ro paperballoon-php
```

The contact form can't send mail there; `tools/test-endpoints.sh` tests the
endpoints, mail included.

To try the test controller in the app, open
<https://test.paperballoon.games/PBTEST> on the phone. Debug builds also take a
page from your LAN:

```sh
qrencode -t ANSIUTF8 "http://$(ipconfig getifaddr en0):8080/controller-test.html"
python3 -m http.server 8080
```

## Deploying

Push a bare-semver tag, or run Deploy from the Actions tab. The deploy adds
`?v=` to the CSS and JS links, so don't add one by hand.

`.well-known/mta-sts.txt` keeps CRLF line endings. Every change to it needs a
new `id` in the `_mta-sts` TXT record at Cloudflare. Before mail moves off
Hetzner, add the new MX host to `mx:` (or set `mode: none`), wait out the
current `max_age`, then switch the MX. Failures are reported daily to tlsrpt@.

### Scheduled cleanup

Deploy uploads `tools/paperballoon-cleanup.php` to the SFTP home, beside
`public_html`. After the first deployment, add one job in
[konsoleH → Cronjobs → Hinzufügen](https://docs.hetzner.com/de/managed/administration-on-konsoleh/cronmanager/).
Replace `<login>` with the main hosting account's SFTP username.

| Field | Value |
| --- | --- |
| Interpreter | PHP (`/usr/bin/php`, the version set in konsoleH) |
| Skript (absoluter Pfad) | `/usr/home/<login>/paperballoon-cleanup.php` |
| Ausführungszeiten → Freitext | `0 * * * *` |
| Exklusive Ausführung | Checked |

Check **Logdatei anzeigen** after the next full hour. The script runs silently
on success and exits with an error if cleanup fails. The script and the
endpoints share the retention periods in [api/lib.php](api/lib.php).
`KEEP_MONTHS` includes the current UTC month of feedback and `KEEP_LOG_DAYS`
includes today’s UTC log. The endpoints also clean up if a run is missed.
