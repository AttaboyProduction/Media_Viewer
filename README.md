# MediaViewer Viewer

Local Windows app: scrape configured gallery sources (or link local folders), store files + SQLite metadata, and browse them in a viewer with tags, ratings, and duplicate review.

## Features

- `Run.bat` installs missing deps, starts the server, opens the viewer, and keeps a tray icon (`Open viewer` / `Quit`). Use `Restart.bat` (or `Run.bat restart` / in-app **Reload**) to kill and relaunch without a second viewer — it does not pull from GitHub.
- Scrape from the UI: **Source** defaults to **Local**; gallery sites appear only after you install an adapter. Site sources use a scraper agent plus filters (tags with AND/OR, date/time, URLs, media type), exclude tags, gallery sort Oldest/Latest before the download limit (listing clicks stay on the gallery if a popunder fires). **Local** links folders/files on disk without copying into `media/` (hashes for duplicates, no tags). **Sync folders** re-scans those folders for new media and, when finished, asks whether to delete library rows whose files are gone from disk (scrollable path list). Limit counts successful downloads and is skipped when any URL filter is used; the scrape also stops when the gallery has no more unseen posts. Gallery finds and extension links go through **Queue to scrape** before download. **Never auto-run scrape** defaults off. Retrying **Skipped** does not raise the progress total, and a failed retry does not stop the job. After Reload / restart, progress and **Downloaded previously** (this session) clear; `processed` is 0 and `total` is the leftover Queue + Skipped + Cancelled count. The Scrape page shows sibling source panels under the Source/filter form (Local, each site, Unsupported) — only the selected Source; Unsupported also stays while it is incomplete (`processed < total`) or has Queue to scrape. Each has its own Run / Stop / Clear queues, a Clear on each of Skipped, Cancelled, and Queue to scrape, and Retry on Skipped for only those files and errors. Then the same **Never auto-run scrape** checkbox as Settings, status line and Skipped / Cancelled / Queue lists; there is still one live job. **Downloaded previously** defaults to this session (optional show-all); Select on the page for bulk discard, permanent delete, or **Download**, **Share**, or **Add tags** to the selection.
- Half-star ratings `0.5`–`5` (partial fill on averages); local user.
- Exact byte duplicates skipped by SHA-256 (tags and URL copied onto the kept row). Near-identical pictures (pHash Hamming 0–1) and videos with the same four sampled frames go to **Identical** for merge. Looser picture matches (Hamming 2–sensitivity: crops, watermarks) go to **Similar**. Pairs that share a collection are treated as resolved. A file in a collection can still be reviewed against a match outside that collection. **Skip identical** (Settings and the Scrape page, off by default) drops a new identical download and copies its tags and URL onto the kept file. Media detail can hand-mark another post or database id as identical or similar. Review uses **Keep all** and **Keep selected, discard the rest**. **Resolve similar files** (Settings → Other → Tags & duplicates, or Viewer when matches exist) walks groups one by one with ← / →; identical can **Auto-resolve (keep larger)** via merge after confirmation.
- **Spaces** are named tabs above the Viewer filters, separate from tag groups and collections. Toggle any combination of Space tabs to browse their combined files without duplicates. All media clears the Space selection. New Space after the tabs creates a manual Space from the Viewer. **Select all files** selects all matching files across pages. Use **Move to**, or turn on **Keep in other Spaces** to **Copy to** without duplicating files. **Remove from** lists Spaces that contain selected files and changes memberships only. Moving from selected Spaces removes their memberships and keeps memberships outside the selection; moving from All media replaces existing memberships for files newly added to the destination. Existing destination memberships are skipped. All media still includes every file allowed by the Viewer filters. Space tabs start hidden in a browser with no saved visibility preference. The **Settings → Spaces** panel starts expanded and manages all and individual tab visibility and creation, renaming, or deletion of Spaces. Turning off Show Spaces hides the entire tab bar, including All media, and opens the full library. Viewer selection controls still manage membership. In Settings, Space membership can be Manual or Dynamic. A Dynamic Space shows files matching any configured library tag or tag group, and the criteria can be copied from another Space. Dynamic Spaces are not valid targets for Move to, Copy to, or Remove from. Switching back to Manual restores saved manual assignments. The Custom Spaces list and its individual entries start collapsed in Settings. Closing the list preserves the open state of individual entries. Tags and aliases stay shared, while tag search defaults to tags used in the active Space. Search all library tags is available below Tag search in the Viewer. With it on, selected tags search the whole library. Clearing the tags returns to the active Space.
- **Collections** group separate files that are viewed together (like a progressing story on rule34). **Make collection** in the similar review card (Select mode → **Make collection** in the bulk bar also works) collects every non-discarded file in the card, ordered as shown on the card; the first file is the anchor and the card's position (grid badge `· collection N/M`) follows it, so the group sorts with the anchor's listing position. One file may join several collections; in the list it renders in its lowest-id collection, and the similar review hides a pair once the files share any collection. **Add to collection** follows **Add related files** in the media detail actions. New collections in the Viewer suggest up to six nearby files in browse order, with Added after and Added before controls to switch sides. Search by tags and select files to create a collection with the open file first, or choose an existing collection and add the open file and any selected files. The **Collections** menu follows the sort control and remembers both checkbox choices in this browser. Clicking outside closes the menu. The Viewer page size counts visible cards in every collection mode. If filters hide a collection cover, its first matching file takes its place. **Collections only** filters the library, and **Collection covers only** labels the visible cover **Collection**. Detail navigation follows the collection order before moving to the next grid entry. **Rename collection** in the detail strip saves a name. The Collections section collapses as a whole. Each time it opens, the first collection expands and the rest start collapsed. Inside it, expanded collections appear above the wrapping row of closed collection buttons. The actions beside the collection name include Delete collection, which asks for confirmation and keeps the files in the library. The detail strip lets you search by comma-separated tags and add files, or sort oldest first by source date with a scrape-date fallback. The detail modal shows a collapsed **Collection** strip per collection (thumbnails, drag a file by its handle, choose a numbered position, or use ‹ / › to move one step, × removes a file — a collection drops below 2 members and auto-dissolves). Files show `· collection {position}/{total}` on cards; deleting/merging/discarding a member removes it from its collections.
- Card grids load a cached square preview fitted to the card instead of the original file (rebuilt when that file’s size or timestamp changes, and dropped when the row is deleted; the browser HTTP-caches each preview about a day), and keep `PREVIEW_PAGE_RADIUS` pages before and after decoded (default 2, in `frontend/src/utils/previewPageWindow.ts`). Viewer grid with tag filters (**AND** / **OR**; search uses the full tag list, not only tags on the current page); hide tags/groups and **Show discarded** persist in settings across reload. Paging uses a frozen `cursor` (media id) so later pages stay put when new files are scraped; page 1 / sort / filter changes refresh to newest. **Hide content** (Settings → Tags, separate from hidden tags) can match individual tags or entire tag groups, including group-only rules, and blurs matching previews on viewer, detail, scrape, related, and duplicates without removing items from lists; unlock via **Show hidden content** (Viewer toolbar, after the hidden-tags control) or tap blur, with optional per-rule messages. In Select mode, tapping a blurred card selects it instead of opening the reveal dialog. Current-page tag chips/sidebar omit tags that appear only on still-blurred files. The sidebar retains the last tag you deselected, and its badge shows library-wide usage. With a tag filter active, still-blurred files are left out of the result list until unlocked. Settings can **Hide again** per rule or **Hide all content again**. Detail modal: Fit/Fill/zoom/pan, ←/→ across the full filtered list (not only the current page), bottom-left **File N of total**, bottom-right ← / Full view / → then Download / rotate / ⋮ Share… (OS sheet on desktop/Android/iOS when the page is a secure context; otherwise downloads with a Files/Downloads hint) / Copy full file / Save As (overlays; media uses full height); multi-URL sources, rescrape, refresh tags, delete; keys **1–5** rate (second key within 2s for `.5`). Esc closes nested panels before the modal.
- Tags and groups: rename, multi-group assign, merge/alias (link or unlink aliases directly from the Tags list Aliases column or via Tag settings), drag reorder (order islands), palette colors, and per-tag **keybinds**: on the Tags page each row has a **Set key** button that captures a key or modifier chord (digits, Numpad 0–9, symbols like `+`, named keys like `Enter` / `Space`; Ctrl/Shift/Alt chords unlock reserved keys, bare `1`–`5` / `Num1`–`5` / viewer shortcut keys are refused as reserved, duplicates get a 409). In the media detail, pressing the key toggles that tag on/off with a centered flash message naming the tag.
- Settings groups: **General** (theme, display), **Tags** (aliases, hidden tags, hide-content blur rules, recalculate counts), **Viewer** (chip or left-sidebar tag layout, plus viewer options), **Other** (scrape). Browser tab or native app window (WebView2 title bar). In window mode there is one viewer window: tray **Open viewer** and `Run.bat` bring it to the front instead of opening another, and tray **Quit** / **Exit** close it. The first `Run.bat` install writes `MediaViewer.exe` in the project folder. **Launch on startup** adds a Startup shortcut to that exe (Task Manager shows MediaViewer, not pythonw). That program and `Run.bat` open the viewer when the app is already running, instead of starting a second tray icon. Scrape browser Auto / Obscura / Playwright lives under Other → Scrape (with limit, sort, exclude tags, skip identical, and **Never auto-run scrape**, which defaults off) and is hidden while **Hide Scrape page** is on; nav **Reload** / **Exit**.
- The Scrape page is on by default. You can hide it with **Hide Scrape page** (Settings → Other → Scrape). While hidden, settings below that checkbox stay hidden, the app does not check, download or update browsers, and media detail hides **Rescrape** and **Update tags from URLs**.

## Setup and run

### Download (no git)

[Download ZIP](https://github.com/AttaboyProduction/Media_Viewer/archive/refs/heads/main.zip) of the latest `main` branch, unpack it, then double-click `Run.bat`.

Or on GitHub: **Code** → **Download ZIP**. Private repos only work for signed-in users with access.

### Clone

```bash
git clone https://github.com/AttaboyProduction/Media_Viewer.git
cd Media_Viewer
```

Then double-click `Run.bat` (needs network on a fresh Windows PC).

On first run it will, as needed:

1. Install **Python 3.12** via `winget` (needs [App Installer](https://apps.microsoft.com/detail/9nblggh4nns1) / winget)
2. Create `.venv` and install Python packages
3. Install **Node.js LTS** via winget and build the viewer if `frontend/dist` is missing or stale
4. Write `MediaViewer.exe` next to `Run.bat` (opens the app; if it is already running, only opens the viewer)
5. Start the server, open the viewer, show a tray icon

Scrape browsers are not downloaded at setup. With the Scrape page visible (default; or after turning off **Hide Scrape page**), the Scrape page and Settings offer **Download** for **Obscura** (stealth build, into `data/browsers/obscura/`) and **Playwright Chromium** (~300 MB). While the Scrape page is on, each start checks installed browsers for updates at most once a day, unless **Check for updates on start** is off. That checkbox starts off when Windows reports a metered connection, and on otherwise.

Later runs reuse `.venv` and skip installs. A broken `.venv` (for example copied from another PC whose Python path no longer exists) is detected and recreated automatically.

### Updating

Double-click **`Update.bat`**: it downloads a fresh ZIP of `main` from GitHub and merges files into this folder (keeps `data/`, `media/`, `.venv/`, etc.). It does **not** use git and does **not** start or restart the app. A file that is open (so Windows will not overwrite it) is renamed aside and replaced; if that also fails, the update stops and names the file. Run `Run.bat` when you want to launch; the version gate below decides whether to rebuild.

Private repo: ZIP download needs a public repo, or download the ZIP while signed in via the GitHub UI.

### App version gate

Tracked `VERSION` is compared to local `data/installed_version` on every `Run.bat` / `MediaViewer.exe` launch (including after `Update.bat`):

- **Mismatch or missing stamp** — stop a running app if needed, force `pip` + frontend rebuild, recreate the exe stub if missing, then stamp `data/installed_version` and start the server.
- **Match** — light checks only (rebuild when requirements/UI mtimes require it). If the server is already healthy, only open the viewer; otherwise start the server.

Bump `VERSION` by hand when recipients should rebuild after an update (do not commit `frontend/dist/`). First successful update path stamps `0.1`.

After local code changes without a version bump, use `Restart.bat`, `Run.bat restart`, or the in-app **Reload** button (same kill + start via `pythonw launcher.py --restart`, without flashing PowerShell consoles). Rebuild the UI first with `cd frontend && npm run build` when you changed frontend source and `VERSION` did not bump. Reload keeps the current tab and only refreshes it after `/api/health` returns a new `boot_id` (so it does not reload against the dying process). Both use `data/.skip_open_viewer` + `--no-open-viewer` so relaunch does not open a second viewer; use the tray **Open viewer** item or a normal `Run.bat` when the app is already up if you want another tab. If an install/build step fails on relaunch, the dialog includes the command and recent output; full detail is appended to `data/launcher.log`.

Then:

1. Server at http://127.0.0.1:8000
2. Browser or app window (see Settings → Display)
3. Tray icon for reopen / quit

If `winget` is unavailable, install Python 3.11+ manually from https://www.python.org/downloads/, then run `Run.bat` again.

## UI pages

| Page | Path | Purpose |
|------|------|---------|
| Viewer | `/` | Browse media, filters, tag chips for current page |
| Tags | `/tags` | Browse and edit tags; group filter |
| Add tags | `/tags/add` | Create tags |
| Tag groups | `/tags/groups` | Create/order groups, colors, default group |
| Tag settings | `/tags/settings` | Merge tags, aliases, reset tag order |
| Tag group settings | `/tags/groups/settings` | Merge groups, reset group order |
| Scrape | `/scrape` | Run scrapes, previously downloaded media, review similar files |
| Settings | `/settings` | Theme, display, hidden tags, viewer/scrape defaults; Viewer/Tags panels edit page-size option lists (live size still beside each list) |

## Development

UI with hot reload:

```bash
pip install -r requirements.txt
playwright install chromium
cd frontend
npm install
npm run dev
```

API server:

```bash
uvicorn backend.app.main:app --reload
```

### Auto-tests (order / tags / viewer list)

After changes to island ordering, tag/group reorder UI, or the viewer media list:

```bat
scripts\run_order_tests.bat
```

Covers `tests/test_order_islands.py`, `tests/test_media_list.py`, and the frontend mirrors `rowReorder.selftest.ts` / `pagination.selftest.ts`.

Dev UI: http://localhost:5173 · Built UI + API: http://127.0.0.1:8000

### Site adapters

Gallery site metadata is not built into the core catalog. The repo tracks only [`adapters/example/`](adapters/example/) (copy and change the JSON fields for a real site). Other packages under `adapters/` are gitignored. On the Scrape page use **Install …** or **Load adapters folder…** to copy into `data/adapters/` (gitignored). Until then Source is **Local** only. Sites with `"profile": "gelbooru"` (gelbooru.com, rule34.xxx, safebooru.org, xbooru.com, tbib.org, hypnohub.net, …) share one scraper named Gelbooru. Each of those sites is its own selectable Source, listed under Gelbooru. That profile lists by tag or the whole gallery and downloads the original file. That run keeps one browser context and clears the site checkbox page before the next list page or image. Other sites keep the rule34.xyz downloader. Sites that set `"requires_api_auth": true` (e.g. rule34.xxx) need an API User ID and API key under Settings → Other → Scrape → **Source API credentials**; values live in `data/adapters/<id>/secrets.json` (kept across reinstall) and are never committed. The Scrape page shows a short hint when that Source is selected and credentials are still empty.

The queue gives failed or unavailable files up to three attempts per run, including failures while opening a file worker session. With **Never auto-run scrape** on, **Auto-retry failed downloads** (on by default) controls whether a manually started run retries. Turn it off to try each file once. Stop interrupts retries. Use Retry on Skipped, Errors, or Cancelled, and Run on Queue to scrape.

Under **Skipped → Already in library**, use **Download anyway** to save an individual post skipped as identical, or **Download all identicals anyway** to retry every visually identical post in that source's list. Exact byte deduplication still applies.

Gallery discovery prefers the site API. Gelbooru-compatible sites accept DAPI JSON and XML. Rule34.xyz uses its search API for Newest galleries and reads file formats, hosts, dates, and tags from post metadata. Browser listing remains available as a fallback and for Rule34.xyz Oldest. An optional `scraper.json` beside each manifest selects the protocol and page size. Complete API listing records and resolved tag categories are reused within the job. The browser starts on demand.

CLI scrape (URL must match an *installed* adapter site):

```bash
python -m backend.scraper.pipeline --url "https://example.com/gallery" --limit 10 --sort date_desc
```

### Browser extension (Chrome / Opera)

[`extension/`](extension/) is one plain-JS Manifest V3 extension for Chrome and Opera (no build step). It sends posts from supported gallery sites to the running app. The app downloads them with the normal scrape pipeline (tags, SHA-256 / similar checks, **Downloaded previously**).

- **Install:** `chrome://extensions` or `opera://extensions` → Developer mode → **Load unpacked** → pick the `extension/` folder.
- **Supported sites** come from the adapter: a site in `adapter.json` gets browser support by adding an `extension` block. The same entry is the Scrape page **Source**. The app tells the extension which page URLs it can scrape (`post_id_patterns`):

  ```json
  "extension": {
    "page_matches": ["https://example.com/*", "https://cdn.example.com/*"],
    "post_id_patterns": ["^https?://example\\.com/post/(\\d+)", "^https?://cdn\\.example\\.com/posts/\\d+/(\\d+)/"],
    "post_url_template": "https://example.com/post/{id}",
    "file_matches": ["https://example.com/post/*", "https://cdn.example.com/posts/*"]
  }
  ```

  `post_id_patterns` match a page or element URL with the post id in group 1 (shared Python/JS regex subset: no `(?P<name>)`, no inline flags). The extension reads installed sites from the app, caches them, and syncs every 5 minutes. It strips the query and fragment, then sends that URL. A post page is scraped as that URL. A CDN preview the pattern recognizes is scraped as the post page, so the file is full size. `post_url_template` must contain `{id}`. `file_matches` are Chrome match patterns for the right-click **Download this file** item (a post link or a CDN file on a listing).
- **Use:** the toolbar icon is **green** on any page of a supported site (including the front page) and **yellow** elsewhere (`off` on the badge means the app is not running). A top-left corner dot is **red** while the post is in any download queue and **blue** once it is fully in the library (keyed by the page URL, including query-string posts). Default shortcuts are **Insert** (file) and **Home** (page); Extension settings Capture can bind Ctrl/Shift/Alt/Meta chords too. When the file shortcut saves media file URL(s) that are not the page itself, only the largest file is kept and tied to that page for the dot. Re-adding a URL moves it to the target queue (one copy only). `processed` counts every settled file (downloads, skips, errors, and cancels), so a finished run shows `processed/total` complete (for example 58/58, downloaded 57, skipped 1). `total` includes those files plus the queue; already-have, filter, and identical skips stay in it. Starting a run again takes retried skipped and error URLs back out of `processed` until they settle, and a successful download clears that file's old error from Skipped, the error list, and stored leftovers without counting it twice. The popup shows **Looking up library status…** on open. The popup scrape line shows that page's source panel (site or Unsupported). On a supported post page it also shows a short media status (In library / In Queue to scrape / Skipped / …). On a supported site, right-click **Download this page** sends every post or picture URL on the page, and right-click **Download this file** on a matching link or image sends that one. On the front page, the popup has the same filters as the Scrape page (tags, match mode, exclude, dates, media type, sort, max files) and runs that site. One queued file shows as `1/1` on the Scrape page; the next file grows that to `1/2` instead of starting over. A post that already finished, failed, or was cancelled can be queued again. The popup Download buttons stay on a supported site while the app is closed. Those links wait in the extension and are sent when MediaViewer is running. Files that fail, are stopped, or are still open when the app closes stay in Skipped. Extension links and gallery finds go through **Queue to scrape**. **Never auto-run scrape** defaults off: with it off, a queued link may start downloading immediately; with it on, links wait in **Queue to scrape** until you press **Run scrape**. Retrying Skipped does not add those files on top of the current total, and a failed retry does not stop the job. Queue to scrape increases the total. Download this file on a post already saved at full quality reports that it is in the library; a smaller video encode is replaced when the original file exists. **Insert** (default) queues this post (or the post under the pointer on a listing). **Home** queues that one post when you are on a post page, and every supported URL on a listing. Extension settings can rebind either action to any key (including uncommon ones) or mouse button (left/middle/right/back/forward), with an optional second binding each. Shortcuts still work when a video player has focus (including iframe players); they skip only real text fields so typed letters stay normal. There is no Allow button. The extension checks scrape status about every 5 seconds while a scrape is running. When idle or disconnected, the background checks about once a minute to detect new scrapes and retry offline downloads. The open popup shares status requests with the background and refreshes about every 30 seconds when idle. Opening or switching tabs can check whether that page is in the library. Repeated tab events for the same URL share that lookup for 30 seconds. The tooltip, progress bar, and popup keep the latest counts after a job finishes. Skipped on that line is the Skipped list only; cancelled URLs are counted beside it. While a job runs, the toolbar icon shows a red busy mark. Failed files are listed under Skipped with the error text. Videos fall back to `.mov720.mp4` / `.mov480.mp4` when `.mov.mp4` is missing. **Stop** ends the job and counts every file still left as skipped. After a Stop, the Scrape progress line shows `cancelled N` and a Cancelled URL list for the rest of the session. Off a supported site, right-click a picture and choose **Download this file (site not supported)** — the app saves that file with no tags and stores the picture URL. Needs the Scrape page on (Settings → Hide Scrape page off). Reload the unpacked extension after an update.

## Configuration

### `backend/app/config.py`

Paths and scrape knobs only (no site URLs; no tag blacklist). Installed site catalogs load from `data/adapters/`; session selection is in `data/session_settings.json`.

| Setting | Description |
|---------|-------------|
| `media_dir` / `database_url` / `data_dir` | File and SQLite paths |
| `frontend_dist` | Built UI directory served by FastAPI |
| `phash_threshold` | Hamming distance for similar-image detection (default 8). Identical uses 0–1 within this cap; Similar is 2…threshold. Videos match identical only, from four frame hashes. |
| `scrape_pause_seconds` / `scrape_navigation_retries` | Scrape pacing and retries. **Downloads at once** is Settings → Other → Scrape (`scrape_concurrency`, default 2, range 1–6) |

### `data/app_settings.json`

Created/updated when you change app settings in the UI. Notable fields: `display_mode` (`browser` / `window`), viewer/scrape defaults, `never_auto_run_scrape` (defaults false), hidden tags/groups, tag-group color palette, `tags_untyped_group` (`unknown`|`default` for site tags without a type), `tags_sort_mode` (`name`|`order` for within-group tag listing), and `tags_auto_order_mode` (`by_name`|`end` for new tags/groups without an explicit order).

## Project structure

```
Run.bat                 Launch (`Run.bat`) or restart (`Run.bat restart`)
Restart.bat             Same as `Run.bat restart` (no GitHub download; keeps local files)
RunLan.bat              Stop the tray app; serve on `0.0.0.0:8000` for phone/LAN access (console stays open)
Update.bat              Download ZIP of latest main and merge (does not launch the app)
MediaViewer.exe      Windows launcher written by the first Run.bat install (gitignored)
VERSION                 Tracked app version (bump to force rebuild after update)
versioning.py           VERSION vs data/installed_version helpers
launcher.py             Install deps, uvicorn, tray, open viewer
adapters/               Dev site adapter packages (install into data/adapters/)
extension/              Chrome / Opera MV3 extension (Load unpacked)
backend/                FastAPI, SQLite, scraper
frontend/               React viewer and settings UI
media/                  Downloaded files (gitignored)
data/app.db             SQLite database (gitignored)
data/adapters/          Installed site adapters (gitignored)
data/app_settings.json  UI app settings (gitignored)
data/server.log         Server log from launcher (gitignored)
```

## Database

SQLite file: `data/app.db`. Schema is created/updated on server startup via `init_db()` (`create_all` + lightweight column backfills).

### `tag_groups`

Tag categories (Copyright, Meta, AI, etc.) used for colors and sorting in the UI. Artist/Character are created when needed by a scrape, not on first install.

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `key` | string(64) | Stable identifier (e.g. `artist`, `ai`); unique |
| `label` | string(128) | Display name |
| `default_color` | string(16) | Hex color for tags in this group |
| `sort_order` | integer | Order in tag filter lists (lower = first; `unknown` defaults to 999) |
| `is_default` | boolean | Default group for new tags without an explicit group |

Seeded groups: artist, character, copyright, meta, system, ai, general, unknown.

### `tags`

Canonical tag names attached to media.

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `name` | string(256) | Normalized tag name; unique |
| `group_id` | integer FK → `tag_groups` | Primary group (first linked group; used for default color) |
| `color_override` | string(16) | Optional hex override |
| `is_deleted` | boolean | Soft delete (hidden from lists; name retained) |
| `keybind` | string | Optional tag shortcut (`Ctrl+Shift+K`, `Num6`, `+`), NULL when unset; cleared on soft delete, merge, and revive |

### `tag_group_links`

Many-to-many: a tag can belong to multiple groups (e.g. AI + meta).

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `tag_id` | integer FK → `tags` | Tag |
| `group_id` | integer FK → `tag_groups` | Group |

Unique on (`tag_id`, `group_id`). Viewer hiding is settings-driven (`viewer_exclude_tags` / `viewer_exclude_tag_groups`), not a hardcoded AI filter.

### `tag_aliases`

Maps alias tags to a canonical tag (merged display and filtering).

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `alias_tag_id` | integer FK → `tags` | Alias tag; unique |
| `canonical_tag_id` | integer FK → `tags` | Canonical tag |

### `media_items`

One row per scraped (or imported) file.

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `source_post_id` | string(32) | Site post ID; unique |
| `source_url` | string(512) | Primary source post URL |
| `local_path` | string(1024) | Managed: relative under project root (e.g. `media/image/123.pic.jpg`). Linked: absolute PC path |
| `storage_kind` | string(16) | `managed` (copied under `media/`) or `linked` (original file left in place) |
| `media_type` | string(16) | `image`, `gif`, or `video` |
| `is_discarded` | boolean | Hidden from default viewer lists |
| `content_hash` | string(64) | SHA-256 of file bytes |
| `phash` | string(64) | Perceptual hash for similarity |
| `file_size` | integer | Bytes |
| `source_posted_at` | datetime | Post date from source site when available |
| `duplicate_of_id` | integer FK → `media_items` | Similar-file link (not exact duplicate) |
| `scraped_at` | datetime | When this row was created/updated |

### `media_source_urls`

Each source link in media detail opens the URL displayed in the list.

Additional post URLs for the same file (different sites or mirrors).

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `media_id` | integer FK → `media_items` | Media row |
| `url` | string(512) | Full post URL |

Unique on (`media_id`, `url`). Primary URL is also stored on `media_items.source_url`.

### `media_groups` / `media_group_items`

Ordered collections of media viewed together (item 42).

`media_groups`: plain `id` PK. `media_group_items`:

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `group_id` | integer FK → `media_groups` | Owning collection, deleted with it |
| `media_id` | integer FK → `media_items` | Member row; unique |
| `sort_order` | integer | Position inside the collection; lowest is the anchor |

### `media_tags`

Tags assigned to media (from scrape or manual edit).

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `media_id` | integer FK → `media_items` | Media row |
| `tag_id` | integer FK → `tags` | Tag |
| `is_manual` | boolean | `true` if added in UI; manual tags are not removed on re-scrape |

Unique on (`media_id`, `tag_id`).

### `users`

Rating authors (single local user seeded by default).

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `name` | string(128) | Username; unique |
| `is_local_default` | boolean | Local viewer user for star ratings |

### `ratings`

Per-user scores per media item.

| Column | Type | Description |
|--------|------|-------------|
| `id` | integer | Primary key |
| `media_id` | integer FK → `media_items` | Media row |
| `user_id` | integer FK → `users` | User |
| `score` | float | Half-star rating 0.5–5 |
| `updated_at` | datetime | Last change |

Unique on (`media_id`, `user_id`).

## API

Base URL: `http://127.0.0.1:8000/api`

### Health

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | `{ "status": "ok", "boot_id": "…" }` (new id each process start) |

### App

| Method | Path | Description |
|--------|------|-------------|
| GET | `/app/settings` | Display mode and app settings |
| PATCH | `/app/settings` | Update settings (`display_mode`) |
| GET | `/app/adapters` | Installed vs project adapter packages (Scrape page on) |
| POST | `/app/adapters/install` | Install adapter (`from_project` id or folder `path`) into `data/adapters/` |
| GET | `/app/adapters/site-auth` | Sites with `requires_api_auth` and their local User ID / API key (Scrape page on) |
| PUT | `/app/adapters/site-auth/{site_id}` | Save User ID / API key into that adapter’s `secrets.json` |
| POST | `/app/restart` | Restart via detached `pythonw launcher.py --restart` (same as `Run.bat restart`; no console flash; skips opening a new viewer so in-app Reload can reuse the current window) |
| POST | `/app/shutdown` | Stop server and launcher |
| GET | `/app/info` | Paths and display mode |

### Media

| Method | Path | Description |
|--------|------|-------------|
| GET | `/media` | List/filter (`tags`, `tag_mode` `and`\|`or` default `and`, `exclude_tags`, `exclude_tag_groups`, `exclude_id`, `media_type`, `min_rating`, `sort`, `include_discarded`, `cursor`, pagination). Optional `cursor` freezes `id <= cursor` for stable pages; response echoes `cursor`. Group keys are expanded server-side (aliases of hidden tags hide their media too); sorting and paging happen in SQL |
| GET | `/media/{id}` | Single item with tags, URLs, rating |
| PATCH | `/media/{id}/tags` | Add/remove tags (`add`, `remove` name lists) |
| PATCH | `/media/{id}/urls` | Add/remove source URLs |
| POST | `/media/{id}/refresh-tags` | Fetch tags from linked URLs (JSON API: curl_cffi→httpx→curl→Playwright, then HTML; no file re-download) |
| POST | `/media/{id}/rescrape` | Re-download file and metadata from primary URL |
| GET | `/media/{id}/file` | Serve file bytes by id (linked local files; also works for managed) |
| DELETE | `/media/{id}` | Delete library row; unlinks managed files only (linked PC files stay on disk) |
| DELETE | `/media/{id}/local-file` | Linked only: copy into the library, then delete the folder file |
| PATCH | `/media/{id}/discard` | Soft hide/restore |
| PUT | `/media/{id}/rating` | Set half-star rating (0.5–5) |
| GET | `/media/duplicates` | Identical and similar groups for review |
| POST | `/media/duplicates/merge` | Merge identical or similar files into the selected file. Tags and URLs are combined, and the other files are discarded. Similar groups require confirmation in the review UI. |
| POST | `/media/duplicates/keep` | Unlink `keep_ids` and discard the other ids in `scope_ids` |
| GET | `/media/{id}/duplicate-group` | Related files for the media detail panel |
| POST | `/media/{id}/related` | Mark local database ids as identical or similar to this file |
| POST | `/media/duplicates/mark` | Link selected ids as identical or similar (earliest id stays primary) |
| POST | `/media/bulk` | Bulk `discard` or `delete` (`ids`, 1–500) |
| POST | `/media/bulk-tags` | Add the same tag names to many media (`ids`, `add`) |
| POST | `/media/{id}/duplicate` | Discard a member, or unlink one child (`keep_both`) |

### Media collections

A media may belong to several collections at once; within one collection each id appears at most once (adding an existing member leaves order and count unchanged). In the media list a shared file renders in its lowest-id collection only. Positions are normalized from 0 on read; the anchor is the member with the lowest `sort_order`.

| Method | Path | Description |
|--------|------|-------------|
| GET | `/media/groups` | List all collections with members |
| POST | `/media/groups` | Create a collection from `ids` in that order (min 2, none discarded) |
| GET | `/media/groups/{group_id}` | One collection with ordered members |
| POST | `/media/groups/{group_id}/items` | Add `ids` (position optional) |
| PUT | `/media/groups/{group_id}/order` | Set full member order (`ids` = all member ids in new order) |
| POST | `/media/groups/{group_id}/items/{media_id}/move` | Move one member `direction` `earlier`/`later` |
| DELETE | `/media/groups/{group_id}` | Delete the collection (members keep their files) |
| GET | `/media/{id}/groups` | Every collection of one media (404 when none) |
| DELETE | `/media/{id}/groups/{group_id}` | Remove this media from one collection (auto-dissolves below 2 members) |

### Tags

| Method | Path | Description |
|--------|------|-------------|
| GET | `/tags` | List tags with groups and usage counts (`?raw=true` returns every stored tag row as itself instead of collapsing alias rows into their canonical tag — the **Display tag aliases** setting, default off) |
| POST | `/tags` | Create tag (`name`, optional `group_ids`) |
| PATCH | `/tags/{id}` | `group_id`, `add_group_ids`, `remove_group_ids`, `color_override` |
| DELETE | `/tags/{id}` | Soft delete |
| POST | `/tags/merge` | Merge tags into target |
| POST | `/tags/rename` | Rename tag |
| POST | `/tags/alias` | Set alias → canonical |
| POST | `/tags/alias-batch` | Set multiple aliases → one canonical |
| DELETE | `/tags/alias/{alias_id}` | Unlink alias; both tags remain |

### Tag groups

| Method | Path | Description |
|--------|------|-------------|
| GET | `/tag-groups` | List groups (sorted by `sort_order`) |
| POST | `/tag-groups` | Create group (`key`, `label`, `default_color`, `sort_order`) |
| POST | `/tag-groups/merge` | Merge source groups into target (moves tags, deletes sources) |
| POST | `/tag-groups/reindex-order` | Reset group `sort_order` alphabetically by label |
| PATCH | `/tag-groups/{id}` | Update label, color, sort order, default |
| DELETE | `/tag-groups/{id}` | Delete group (not `unknown`); tags stay |

### Scrape

| Method | Path | Description |
|--------|------|-------------|
| GET | `/scrape/session` | Selected source (site \| Local) + scraper agent, catalogs |
| PATCH | `/scrape/session` | Set source/site/scraper and/or Local `local_import_folders` / `local_import_files` / `local_import_recursive` |
| POST | `/scrape/run` | Start background scrape job |
| POST | `/scrape/import/pick-folder` | Native folder dialog → absolute paths |
| POST | `/scrape/import/pick-files` | Native multi-file dialog → absolute paths |
| POST | `/scrape/import/run` | Link local paths into the library (`paths`, `recursive`) |
| POST | `/scrape/cancel` | Cancel running scrape or local import |
| GET | `/scrape/status` | Progress, errors, hash backfill status, `recent_media_ids`, `source_key` / `source_label` of the live job and `sources[]` (per-source panel numbers + lists) |
| GET | `/scrape/recent-media` | Paged summaries (`scope=session` default or `scope=all` by `scraped_at`; optional `tags` with `tag_mode` `and`\|`or`, default `and`) |
| POST | `/scrape/clear-recent` | Clear session recent-media id list |
| POST | `/scrape/clear-queues` | Empty Queue to scrape, Skipped, and Cancelled (stored + live status). Optional `?source=<key>` clears one panel only; optional `?which=queue\|skipped\|cancelled` clears one list; 409 while that source's job runs; keeps session downloads |
| POST | `/scrape/retry?source=<key>` | Run only that panel's skipped and error files. Queue to scrape and Cancelled stay. 409 while a job runs |

### Browser extension

| Method | Path | Description |
|--------|------|-------------|
| GET | `/extension/sites` | Per installed adapter: `page_matches`, post `url_patterns`, `file_matches`, plus `scrape_enabled` |
| POST | `/extension/enqueue` | `{urls}` (1–500, query strings ignored) from one site → add them to the running scrape queue (total grows, counters are not reset) or start a URL-filter scrape. 409 if another job is running or the Scrape page is hidden |
| POST | `/extension/scrape` | Popup filters (`site_id`, tags, `tag_mode`, `exclude_tags`, `date_from`/`date_to`, `media_type`, `sort`, `limit`) → start that site's gallery scrape |
| POST | `/extension/save-file` | `{url, page_url?}` from an unsupported site. `page_url` is the primary source URL; the file URL is an extra. A second file while this download is running increases the total. The saved row is added to this session's Downloaded previously list |

Static files: `/media/...` (downloads), `/assets/...` (built UI).
