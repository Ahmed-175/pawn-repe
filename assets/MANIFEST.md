# Pawn asset manifest

All assets are bundled locally; the application works fully offline.

| Path | Origin | License / notes |
| --- | --- | --- |
| `stockfish/stockfish-windows-x86-64-universal.exe` (+ `src/`, docs) | Stockfish chess engine (stockfishchess.org), version 19 | GPLv3 — see `stockfish/Copying.txt`. Source included in `stockfish/src/` per GPL terms. |
| `piece/alpha/*.svg` | User-supplied piece set ("alpha") | Supplied by the project owner for use in Pawn. |
| `piece/cooke/*.svg` | User-supplied piece set ("cooke") | Supplied by the project owner for use in Pawn. |
| `standard/*.mp3`, `standard/*.ogg` | User-supplied sound set ("standard", Lichess-style sounds) | Supplied by the project owner. Note: several files in this folder are empty placeholders (a few bytes); Pawn substitutes a synthesized tone for those. Only Move/Capture/Error/Confirmation/Select are wired up. |
| `screenshots/*.png` | Reference screenshots (Chess.com analysis UI) | Design reference only. No Chess.com branding, logos, or proprietary assets are copied into the app. |

Runtime copies used by the packaged app live in `public/pieces/` and
`public/sounds/` (mirrors of the folders above) and are declared as
electron-builder `extraResources`. `assets/` remains the source-of-truth
drop folder: refresh `public/` from it when swapping assets.
