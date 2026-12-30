# Offline SQL Editor

> **Motto:** *A full-featured SQL workbench that lives completely on your machine — no internet, no accounts, no cloud, no setup headache.*

Offline SQL Editor is an offline-first SQL IDE with a classic sharp-edged, 3D beveled desktop look. Its main feature is a standalone in-browser SQLite engine, so you can write and run real SQL immediately by opening a single HTML file. An optional local Node.js server adds file-based SQLite, MySQL and PostgreSQL connections when you need them.

## Why this project exists

- **Learn and practice SQL offline** — create tables, insert rows, run joins, aggregates, CTEs and window functions with instant feedback.
- **Work with your own data locally** — open/save real `.db` SQLite files or `.sql` scripts on your computer.
- **Understand your mistakes** — an error tracker underlines the offending token in red, shows the line/column, and lets you jump straight to it.
- **No dependencies to get started** — SQLite WASM is bundled inside the app; no CDN, no `npm install`, no running server required for the main feature.

## Quick start

**Standalone mode (default, main feature)**

Open `public/index.html` directly in any modern browser. That's it — you already have a working SQLite editor.

**Optional local server mode**

```powershell
npm start
```

Then open `http://127.0.0.1:3001`. Requires **Node.js 22.5+** (uses built-in `node:sqlite`). No packages are installed by default.

## Features

### SQL execution
- **Standalone SQLite** via bundled `sql.js` 1.17.0 inline WASM (`public/vendor/sql-wasm-inline.js`) — works from `file://` with no server.
- **Multi-statement execution** with per-statement result tabs, statement type, affected rows, last insert id, and duration in ms.
- **Optional Node.js server** for SQLite database files, plus MySQL and PostgreSQL (install drivers manually: `npm install mysql2` or `npm install pg`).

### Error tracker
- Red wavy underline directly on the offending SQL token + highlighted gutter line number.
- **Errors** tab with line, column, error code, message, statement snippet, and click-to-jump.
- Error strip above results with a **Go to line** button.
- Partial results from statements that succeeded before the error are kept.

### Workbench-style output
- Row-numbered result grid with `NULL` and numeric formatting, sticky sortable headers (click to sort asc/desc), cell selection, and double-click a cell to copy its value.
- **Row filter** (`Filter rows...`) to search displayed results.
- **Copy** as tab-separated text, **Export** as CSV, JSON, or `INSERT` statements (`.sql`).
- **Results / Messages / Errors / History** tabs with badges, plus query history you can click to reload into the editor.

### Editor tools
- **File menu:** New Query Tab, Open `.sql`, Save (`Ctrl+S`), Save As, Open/Save Database `.db`, Export CSV.
- **Query menu:** Run Selection, Explain Query Plan, Format SQL, Uppercase Keywords, Toggle Comment, Find in SQL, Autocomplete, Clear Results, Clear History.
- **Find bar** (`Ctrl+F`) with next/previous match and match counter.
- **Autocomplete** (`Ctrl+Space`) for keywords, table names and column names.
- **Schema sidebar:** filterable table/column tree with types and primary keys; double-click a table to insert `SELECT *`, click a column to insert its name, or right-click a table for a context menu (`SELECT *`, `INSERT` template, Copy name, `DROP TABLE`).
- **Built-in Guide** (16 topics): what SQL is, command categories, data types, constraints, DDL/DML/DQL/DCL/TCL, joins, functions, transactions, and SQLite/editor usage, with search and one-click **Insert** examples.

### Saving and persistence
- **Save / Save As** asks for a filename and downloads the SQL query to your computer as a `.sql` file.
- **Open `.sql`** loads a script from disk into a new tab.
- **Open / Save Database `.db`** loads or downloads the local SQLite database file.
- Unsaved tabs show a `*` marker, prompt **Save / Don't Save / Cancel** when closing, and guard against accidental browser close.
- Query tabs, connection settings and the local SQLite database are also autosaved in browser `localStorage` (keys prefixed `sqlEditor.`).

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Enter` | Run SQL |
| `Ctrl+Shift+Enter` | Run selected SQL |
| `Ctrl+S` | Save query (asks for filename if new) |
| `Ctrl+O` | Open `.sql` file |
| `Ctrl+F` | Find in SQL |
| `Ctrl+Space` | Autocomplete |
| `Ctrl+Shift+F` | Format SQL |
| `Ctrl+/` | Toggle line comment |
| `Esc` | Close dialogs / menus / find bar |
| `Tab` | Insert two spaces |

## Project structure

```text
Offline_SQL_Editor/
├── package.json                    # npm start script, Node engine requirement
├── server.js                       # Optional local SQL server (node:sqlite, MySQL, Postgres)
├── README.md                       # This guide
└── public/
    ├── index.html                  # UI layout
    ├── styles.css                  # Retro 3D beveled, sharp-edged white/blue theme
    ├── app.js                      # Editor, SQLite engine, error tracker, results, saving
    ├── guide.js                    # Built-in offline SQL reference (16 topics)
    └── vendor/
        └── sql-wasm-inline.js      # Bundled sql.js + inline SQLite WASM (offline)
```

## API (optional server mode)

- `GET /api/status` — server status and available engines
- `POST /api/connect` — connect to SQLite file, MySQL or PostgreSQL
- `POST /api/disconnect` — close active connection
- `GET /api/schema` — list tables, columns, types and primary keys
- `POST /api/query` — execute SQL (returns results or line/column error info)

Requests accept `Content-Type: application/json` and CORS is enabled so `public/index.html` opened via `file://` can reach `http://127.0.0.1:3001`.

## Troubleshooting

- **Port already in use (`EADDRINUSE`)** — another instance is running on port 3001; close it or start with a different port: `$env:PORT=3002; npm start`.
- **"Driver not installed on the server"** — run `npm install mysql2` (MySQL) or `npm install pg` (PostgreSQL) in the project folder, then reconnect.
- **Node version error** — `node:sqlite` needs Node.js 22.5 or newer (`node --version`). Standalone mode does not need Node at all.
- **Local DB not persisting** — browser `localStorage` stores the SQLite file if it is under ~3.5 MB; for larger databases use **Save Database .db...** to write it to disk.

## Privacy

Everything runs locally. No SQL, credentials, or data are sent anywhere unless you explicitly start the optional Node.js server and connect it to your own database.
