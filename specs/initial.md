# Torrent Manager — Specification (v0.2)

## 1. Overview

A system for managing a local TV series library that:
- Scans an existing on-disk library into a structured database (the **Collection**).
- Tracks which series the user wants to keep downloading (**Watchlist**) and how far they've watched (**Progress Tracking**).
- Automatically searches for and downloads new episodes via a **Torznab** API (aggregated through **Prowlarr**).
- Uses **TMDB** as the source of truth for series/episode metadata (including future/unaired episodes).

---

## 2. Data Model (Schema)

> Notation: `PK` = primary key, `FK` = foreign key, `UQ` = unique constraint. Types are illustrative (Postgres assumed).

### 2.1 `series`

| Column | Type | Notes |
|---|---|---|
| `id` | PK, integer/uuid | |
| `tmdb_id` | integer | `UQ`. External ID from TMDB. Stable identity, independent of on-disk folder naming. |
| `name` | text | Display name (from TMDB). |
| `root_path` | text, nullable | Root folder on disk for this series (e.g. `/media/TV/Severance/`). Nullable until the series has at least one location on disk (e.g. watchlist-only series with nothing downloaded yet). |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### 2.2 `episode`

| Column | Type | Notes |
|---|---|---|
| `id` | PK | |
| `series_id` | FK → `series.id` | |
| `tmdb_id` | integer | External TMDB episode ID. |
| `season_number` | integer | No separate `season` table (see §2.6 note). |
| `episode_number` | integer | |
| `title` | text, nullable | From TMDB. |
| `air_date` | date, nullable | From TMDB. Used to know if an episode has aired yet (relevant for Automated Search — don't search for unaired episodes). |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

`UQ (series_id, season_number, episode_number)` — one row per real episode.

### 2.3 `release`

| Column | Type | Notes |
|---|---|---|
| `id` | PK | |
| `episode_id` | FK → `episode.id` | `UQ`. **One Release per Episode, max.** No season-level Release exists — see §2.5. |
| `file_path` | text, nullable | Path to the release folder/file. **Always a real path — never a symlink**, whether the Release came from a single-episode Torrent or was matched from inside a season pack. Symlinking, when it happens, occurs at the Torrent level, not here (see `torrent.container_path` below). |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

A Release can exist with **zero** linked Torrents (see `release_torrent` below) — e.g. discovered via a disk scan where the originating torrent was never tracked.

### 2.4 `torrent`

| Column | Type | Notes |
|---|---|---|
| `id` | PK | |
| `series_id` | FK → `series.id` | Torrent is scoped to series+season, not directly to one Episode — covers both single-episode and season-pack torrents uniformly. |
| `season_number` | integer | |
| `name` | text | Release/scene name exactly as advertised by the indexer/Torznab result (e.g. `Silo.S03E01.1080p.WEB.h264-ETHEL`, or `Severance.S01.1080p.BluRay.x264-BORDURE` for a pack). |
| `magnet_or_url` | text | Magnet link or `.torrent` URL, as returned by Torznab search. |
| `indexer` | text, nullable | Which indexer (via Prowlarr) this result came from. |
| `is_season_pack` | boolean, default `false` | Set at search time — was this result found/returned as a season-level result rather than a single-episode result? |
| `container_path` | text, nullable | Path to the **outer** downloaded/seeding folder as seen by the torrent client. For a single-episode torrent, this is the real download location (equal to that Release's `file_path`). For a season pack, this is the pack's own top-level folder — **which may itself be a symlink** (see `is_container_symlinked`). |
| `is_container_symlinked` | boolean, default `false` | Only relevant for season-pack Torrents. `true` when all of the pack's episodes already exist as real, individually-downloaded Releases in the library — in that case `container_path` is made a **symlink pointing at the existing series/season folder**, so the torrent client can seed the pack against files that already exist, without duplicating storage. Each Release's own `file_path` remains a real path regardless (§2.3) — only the client-facing `container_path` is symlinked. |
| `match_status` | enum: `pending`, `matched`, `failed` | default `pending`. Tracks whether the downloaded content has been scanned and its inner episode(s) matched/linked to Release(s) yet. See §6.2. |
| `download_status` | enum: `queued`, `downloading`, `completed`, `failed` | default `queued`. Tracks the actual download client status (see §9, open — client TBD). |
| `created_at` | timestamp | |
| `updated_at` | timestamp | |

### 2.5 `release_torrent` (join table)

Because a season-pack Torrent can fulfill **multiple** Releases, and a single Release can be found via **multiple** Torrents (e.g. the same episode released by different groups, or found on multiple indexers), the Release↔Torrent relationship is many-to-many.

| Column | Type | Notes |
|---|---|---|
| `release_id` | FK → `release.id` | |
| `torrent_id` | FK → `torrent.id` | |

`PK (release_id, torrent_id)`

**Season-pack symlink dedup:** if all of a season-pack Torrent's episodes already exist as real, individually-downloaded Releases, the pack's `container_path` is created as a **symlink pointing at the existing series/season folder** (`is_container_symlinked = true`, see §2.4) — letting the torrent client seed the pack without duplicating any storage. Each episode inside still gets linked to this Torrent via `release_torrent` as usual, since the real, already-existing Torrent/Release pairing remains the authoritative source — selection rule TBD, §10.

### 2.6 `season` — intentionally omitted

No `season` table. `season_number` lives directly as a plain integer field on `episode` and `torrent`. Promote to a full entity later only if per-season metadata (air dates, poster, episode counts) or per-season monitoring state (e.g. "only monitor from Season 3 onward") becomes necessary — nothing in the current spec requires it.

### 2.7 `watchlist`

| Column | Type | Notes |
|---|---|---|
| `id` | PK | |
| `series_id` | FK → `series.id` | `UQ`. |
| `is_active` | boolean, default `true` | Allows pausing a series without deleting the watchlist entry. |
| `created_at` | timestamp | |

Only series present in this table are considered by Automated Search (§6). A series can exist in `series`/have Releases without being on the Watchlist (e.g. old library content you don't want to keep chasing new episodes for).

### 2.8 `watch_progress`

| Column | Type | Notes |
|---|---|---|
| `id` | PK | |
| `series_id` | FK → `series.id` | `UQ`. |
| `last_watched_episode_id` | FK → `episode.id`, nullable | Null = nothing watched yet for this series. |
| `updated_at` | timestamp | |

"Next unwatched episode" for a series = smallest `(season_number, episode_number)` greater than `last_watched_episode_id`'s position, among that series' Episodes.

---

## 3. Collection

- The Collection is **not a separate table** — it is simply the set of all rows in `release`.
- A Release only exists once something concrete has surfaced for that Episode (found on disk, or produced by a downloaded Torrent). Episodes with no Release are "known but not obtained" (this is exactly what TMDB-sourced future/unaired episodes look like too).

### 3.1 Initial Library Scan (populates Collection from existing disk state)

1. Walk the configured library root recursively.
2. For each folder found at the "release" level (i.e. a leaf folder containing media/rar/nfo/etc., not a series or season folder), parse the folder name for: series name, season number, episode number (or season-pack indicator).
3. **Resolve Series**: look up an existing `series` row matching the parsed name; if none exists, look it up against TMDB (§8) to create one, storing `tmdb_id` and `root_path`.
4. **Resolve Episode(s)**:
   - Single-episode folder → match to the existing `episode` row (via `series_id + season_number + episode_number`, populated already from TMDB — see §8).
   - Season-pack folder → iterate inner per-episode subfolders, matching each the same way (see §6.2 Season-Pack Matching, which applies identically whether triggered by a fresh download or found already-extracted on disk during a scan).
5. For each matched Episode with no existing `release` row, create one with `file_path` set to the discovered folder.
6. If a `torrent`-identifying detail can't be recovered from a plain disk scan (no tracked source), the resulting Release simply has zero rows in `release_torrent` — this is valid (§2.3).

---

## 4. Watchlist

- CRUD on the `watchlist` table.
- Adding a series to the Watchlist that doesn't exist in `series` yet triggers a TMDB lookup/creation (§8) — the user should be able to add a series before ever having downloaded anything for it.
- Removing/deactivating (`is_active = false`) simply excludes it from Automated Search (§6); does not delete existing Releases.

---

## 5. Progress Tracking

- `watch_progress.last_watched_episode_id` is updated whenever the user marks an episode as watched (exact trigger/UI mechanism TBD — e.g. explicit "mark watched" action, or integration with a media server's watch state, if one is added later — see §10).
- Used exclusively to compute "next unwatched episode" for Automated Search.

---

## 6. Automated Search

### 6.1 Search Loop

Runs on a schedule (interval TBD — e.g. every N hours):

```
for each watchlist row where is_active = true:
    series = watchlist.series
    next_episode = first Episode for series (ordered by season_number, episode_number)
                   where episode is after watch_progress.last_watched_episode
                   and episode.air_date <= today (skip unaired episodes)
                   and episode has no existing Release

    if next_episode exists:
        query Torznab (via Prowlarr) for: series.name + next_episode.season_number + next_episode.episode_number
        also query for a season-pack covering next_episode.season_number (optional secondary query)
        create `torrent` rows for each usable result (is_season_pack flag set appropriately)
        selection among multiple results: TBD (see §10 — quality/release-group preference rules not yet specified)
        queue the selected torrent for download (see §9 — download client integration not yet specified)
```

### 6.2 Season-Pack Matching

Triggered once a `torrent` with `is_season_pack = true` finishes downloading (`download_status = completed`), or is discovered already-extracted during a disk scan:

```
1. Set torrent.container_path to the outer folder.
2. Scan container_path for inner subfolders that look like individual episode releases
   (parse each subfolder name for season/episode number).
3. For each inner subfolder found:
     a. Match against an existing `episode` row (series_id + season_number + episode_number).
     b. If that Episode already has a Release:
          - link this torrent to the existing release via `release_torrent`.
            No distinction is made between sources — `release_torrent` is a plain many-to-many
            link; multiple legitimate Torrents can back the same Release (§2.5).
     c. If that Episode has no Release yet:
          - create a new `release` row, file_path = the inner subfolder path.
          - link it to this torrent via `release_torrent`
4. If every episode found in step 3 already had an existing Release (i.e. no new Release rows were created) —
   this pack is fully redundant with content already in the library. Its container_path may be (re)pointed
   as a symlink to the existing series/season folder, and torrent.is_container_symlinked = true (§2.4),
   so the client can seed without duplicating storage.
5. Set torrent.match_status = 'matched' (or 'failed' if inner folders couldn't be parsed/matched).
```

---

## 7. Release File Layout (Reference)

A scene-style single-episode release folder typically looks like:

```
Silo.S03E01.1080p.WEB.h264-ETHEL/
├── Sample/
│   └── silo.s03e01.1080p.web.h264-ethel.sample.mkv
├── silo.s03e01.1080p.web.h264-ethel.nfo
├── silo.s03e01.1080p.web.h264-ethel.r00 ... .r15
├── silo.s03e01.1080p.web.h264-ethel.rar
└── silo.s03e01.1080p.web.h264-ethel.sfv
```

- The video is typically split across a multi-part RAR archive (`.r00`–`.rNN` + `.rar`). **This is left as-is — never extracted or modified by this system.**
- `.nfo`, `.sfv`, and `Sample/` are inert extra files; not treated specially.

A genuine season-pack container holds multiple such folders inside it, one per episode, each independently named exactly like the single-episode case above:

```
Severance.S01.1080p.BluRay.x264-BORDURE/          <- torrent.container_path
├── Severance.S01E01.1080p.BluRay.x264-BORDURE/   <- release.file_path (Episode 1)
│   ├── Proof/
│   ├── Sample/
│   └── severance.s01e01.1080p.bluray.x264-bordure.rar
├── Severance.S01E02.1080p.BluRay.x264-BORDURE/   <- release.file_path (Episode 2)
│   └── ...
└── ...
```

A season **folder** on disk is not necessarily a season pack — it can simply be a container directory holding independently-downloaded single-episode releases from different groups, side by side (this is a plain filesystem grouping, not a `torrent`/`container_path` relationship). Example: two different sources both attempting to fulfill the same Episode (one complete, one incomplete) — this is one `release` row with two `torrent` rows linked via `release_torrent`.

---

## 8. Metadata Provider (TMDB)

- TMDB is the source of truth for `series` and `episode` rows — not just what's parsed off disk.
- **Series creation/matching**: when a series is first encountered (via scan or manual Watchlist add), search TMDB by parsed/given name, disambiguate (e.g. by year, if multiple matches) — exact matching UX TBD — and store the resulting `tmdb_id`.
- **Episode population**: once a Series has a `tmdb_id`, pull its **full episode list** (all seasons, including future/unaired) from TMDB and upsert into `episode`. This is what allows Automated Search to know an episode exists (and whether it's aired yet) before any Release exists for it.
- **Refresh**: periodically re-sync each Series' episode list from TMDB (interval TBD) to pick up newly-announced episodes/air dates.
- **Reconciling scans**: when a scan or season-pack match parses a season/episode number off a folder name, it matches against the existing `episode` row (`series_id + season_number + episode_number`) rather than creating a new one — the Episode should already exist from the TMDB sync.

---

## 9. Torznab / Prowlarr Integration

- All torrent search goes through a single **Torznab-compatible API endpoint exposed by Prowlarr**, which aggregates the user's configured indexers behind one interface.
- Search queries are built from `series.name` + `season_number` (+ `episode_number` for single-episode searches).
- Torznab returns candidate results (name, magnet/torrent URL, indexer, seeders, size, etc.) — these become `torrent` rows.

---

## 10. Open Questions / Not Yet Specified

These are real gaps, not implementation details to improvise silently — flagged explicitly so nothing gets assumed silently downstream:

- **Download client integration**: which client (qBittorrent, Deluge, etc.), and how `torrent.download_status` gets updated (polling vs. webhook).
- **Torrent selection rule**: when multiple candidate Torrents exist for the same Episode, what decides which one gets queued for download first (seeders? preferred release group list?
- **Approval flow**: fully automatic download once found, or a manual review/approval step before committing to a download.
- **"Mark as watched" trigger**: manual UI action, or integration with an external media server (Plex/Jellyfin/Kodi watch state)?
- **Notification system**: whether/how the user is notified of new downloads.
- **Tech stack**: language, framework, hosting/deployment target — not yet chosen.
