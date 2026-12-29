# Pawn

**Build your repertoire. Practice it from move one. Improve it whenever you learn something new.**

Pawn is a free, offline-first desktop application for learning and practicing chess opening repertoires. You build your openings as move trees, then train against a simulated opponent in full-coverage sessions that always start from the initial position. Everything — your repertoires and statistics — is stored locally on your computer. No accounts, no cloud, no internet required. (Optional Stockfish analysis uses a locally installed engine binary; see [Installation](#installation).)

![Repertoire library](docs/screenshots/library.jpg)

## Features

- **Repertoire builder** — play moves on an interactive board to grow a move tree. Playing a different move at any visited position creates a new branch; existing continuations are never overwritten. Navigate by clicking the tree, delete whole branches, and organize repertoires by opening and color.
- **Full-coverage training sessions** — each session includes *every* variation in scope (all repertoires, or one repertoire) exactly once, in shuffled order. A variation leaves the session only when you complete it correctly; missed variations return in a retry queue after the unseen ones. Sessions end with a completion summary and can be restarted immediately with a fresh shuffle — as many consecutive sessions as you like.
- **Move-by-move feedback** — any saved continuation at a position counts as correct. Legal-but-unsaved moves are rejected with an automatic retry (no button presses); illegal chess moves get a subtle inline notice and never count as failed attempts.
- **Edit during training** — pause mid-line, add a new branch at the current position, and resume the same session.
- **Statistics** — per-variation lifetime stats (appearances, correct completions, failures, accuracy, average response time) stored locally in SQLite, plus per-session counters and completion time. No spaced-repetition scheduling, no ratings — just coverage and honest numbers.
- **PGN import/export** — import standard PGN games *including variations*, merged into your move trees; export any repertoire as valid PGN with variations.
- **Stockfish analysis** — a local UCI engine (MultiPV 5) with evaluation bar, top-five moves, and adjustable depth. Open positions are analyzed live; nothing is ever saved to your repertoire unless you explicitly ask. The engine binary is not included in this repository — see Installation.
- **Offline-first** — SQLite on your disk, engine on your disk. Works with no network connection after installation.

![Build view with move tree](docs/screenshots/build-editor.jpg)

*Building a Sicilian Defense repertoire: the tree panel shows branches; click any node to jump.*

![Training session](docs/screenshots/training-session.jpg)

*A training session in progress — every variation in scope appears exactly once per session.*

![Analysis view](docs/screenshots/analysis.jpg)

*Analysis board with engine panel and an explicit “Save line” action. (Shown from the browser preview, which has no engine; in the desktop app with a locally installed Stockfish binary, the evaluation bar and top moves appear here.)*

## How training works

1. Choose a scope: **All repertoires** or a **specific repertoire** (optionally as White or Black).
2. Pawn collects every saved variation in that scope, shuffles them, and presents them one by one from the starting position.
3. The opponent plays its moves from the selected variation; you reply with your repertoire moves.
4. Complete a variation cleanly and it never repeats in that session. Miss it (mistake or reveal) and it returns later via the retry queue.
5. When every variation has been completed correctly at least once, the session completes with a summary. Start another session immediately — fresh shuffle, full coverage again.

Sessions persist locally: closing the app mid-session resumes where you left off.

## Technology

| Layer | Choice |
| --- | --- |
| Desktop shell | Electron |
| UI | React 19 + TypeScript + Vite |
| Chess rules | chess.js (custom PGN variation parser on top) |
| Persistence | SQLite via Node's built-in `node:sqlite` in the main process |
| Engine | Stockfish via UCI from the main process (binary installed locally by the user; not in this repo) |
| Packaging | electron-builder (NSIS installer for Windows) |
| Tests | Vitest (move trees, training rules, session queue, PGN round-trips, board geometry/animation identity) |

Architecture keeps concerns separate: pure domain logic (move tree/trie, training rules, session queue, PGN, statistics) in `src/domain/`, Electron main-process services (SQLite store, Stockfish UCI client) in `electron/`, and views/components in `src/views/` and `src/components/`.

## Installation

**From this repository (Windows):**

```powershell
git clone https://github.com/Ahmed-175/pawn-repe.git
cd pawn-repe
npm install
npm run dist
```

The installer is produced at `dist\Pawn Setup 1.0.0.exe`. Piece sets and sounds are bundled.

> **Engine binary (optional, not in this repository):** Stockfish binaries are intentionally excluded from Git. To enable the Analyze engine, download Stockfish for Windows (x86-64) from [stockfishchess.org](https://stockfishchess.org/download/) and place the executable at `assets/stockfish/stockfish-windows-x86-64-universal.exe`. The folder is git-ignored, so your copy stays local. Without it, Pawn runs normally and the Analyze view simply reports that the engine is unavailable. Analysis also requires the desktop app; the browser preview (`npm run dev:web`) runs the same UI with localStorage data but without the engine.

## Development

```powershell
npm install
npm run dev        # Vite + Electron desktop shell (SQLite + Stockfish)
npm run dev:web    # browser-only preview at http://localhost:5173 (no engine)
npm test           # Vitest suite
npm run build      # type-check + production web build
npm run dist       # packaged Windows installer into dist/
```

`npm run dev` picks a free port automatically, so a stale Vite server from an earlier session can never serve old code to the app window.

## Project structure

```
electron/        Main process: SQLite store (store.cjs), Stockfish UCI client (engine.cjs), IPC, dialogs
src/
  domain/        Pure chess/domain logic: move tree & trie, training rules, session queue, PGN, stats, board geometry
  views/         Library, Build, Train, Analyze screens
  components/    Chessboard (drag/click, highlights, promotion), eval bar, move list, tree view
  storage/       Renderer storage API (Electron IPC, with a browser localStorage fallback)
  engine/        Stockfish renderer wrapper (score conversion, PV → SAN)
assets/          User-supplied piece sets, sounds, reference screenshots (engine binaries excluded via .gitignore)
public/          Runtime copies bundled with the app (pieces, sounds)
docs/screenshots Application screenshots used in this README
tests/           Vitest suites
scripts/         Dev launcher (free-port aware)
```

Your data lives in a local SQLite database (`pawn.db` in the OS user-data folder, e.g. `%APPDATA%\pawn\` on Windows) and survives restarts. Settings (piece set, board theme, sound, engine display, depth) persist locally as well.

## Development status

Pawn v1 is feature-complete for its defined scope:

- Repertoire management, tree builder, PGN import/export ✔
- Full-coverage training sessions with retry queue, session summaries, and resumable sessions ✔
- Lifetime per-variation statistics ✔
- Stockfish analysis with eval bar and top-five moves (desktop app, requires a locally installed engine binary — not included in this repo) ✔
- Offline packaging as a Windows installer ✔

Not included (by design): accounts/cloud sync, online play, puzzles, ratings, spaced-repetition scheduling, or automatic repertoire generation.

## License

No license file has been added yet; all rights reserved by the author unless stated otherwise. Third-party components keep their own licenses — notably Stockfish (GPLv3; binary not distributed in this repository), chess.js (BSD-2-Clause), Electron/React/TypeScript/Vite (MIT). See `assets/MANIFEST.md` for the provenance of bundled assets.

## Development workflow

Changes land on `main` via pull requests: work happens on a dedicated branch, tests and build must pass, the diff is reviewed, and the PR is merged only when checks pass. Future engine support (separate download/install of engines such as Stockfish) is planned as its own piece of work and is intentionally not part of this repository today.
