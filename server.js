const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3001);
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 2 * 1024 * 1024;
const MAX_ROWS = 1000;

let active = null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

function send(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('Request body too large (max 2 MB)'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function quoteIdent(name, q) {
  return q + String(name).replaceAll(q, q + q) + q;
}

function hasSqlCode(text) {
  const stripped = text
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
  return stripped.length > 0;
}

function splitStatements(sql) {
  const statements = [];
  let current = '';
  let i = 0;
  let line = 1;
  let startLine = 1;
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (ch === '\n') {
      line++;
      if (inLineComment) inLineComment = false;
    }
    if (inLineComment) {
      current += ch;
      i++;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        current += '*/';
        i += 2;
        continue;
      }
      current += ch;
      i++;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) {
        if (next === quote) {
          current += next;
          i += 2;
          continue;
        }
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === '-' && next === '-') {
      inLineComment = true;
      current += '--';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      current += '/*';
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      i++;
      continue;
    }
    if (ch === ';') {
      const trimmed = current.trim();
      if (hasSqlCode(trimmed)) statements.push({ sql: trimmed, line: startLine });
      current = '';
      startLine = line;
      i++;
      continue;
    }
    if (!current.trim() && /\s/.test(ch)) startLine = line;
    current += ch;
    i++;
  }
  const trimmed = current.trim();
  if (hasSqlCode(trimmed)) statements.push({ sql: trimmed, line: startLine });
  return statements;
}

function normalizeRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'bigint') {
      const num = Number(value);
      out[key] = Number.isSafeInteger(num) ? num : value.toString();
    } else if (value instanceof Uint8Array) {
      out[key] = `[BLOB ${value.length} bytes]`;
    } else if (value === undefined) {
      out[key] = null;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function errorLocation(sql, message) {
  const near = String(message || '').match(/near\s+"([^"]+)"/i);
  let index = -1;
  if (near) {
    const escaped = near[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(^|[^A-Za-z0-9_])(${escaped})(?=$|[^A-Za-z0-9_])`, 'i');
    const match = re.exec(sql);
    index = match ? match.index + match[1].length : -1;
    if (index === -1) index = sql.toLowerCase().indexOf(near[1].toLowerCase());
  }
  if (index === -1) return { lineOffset: 0, column: 1, start: 0, end: 0 };
  const before = sql.slice(0, index);
  const lineOffset = before.split('\n').length - 1;
  const column = index - before.lastIndexOf('\n');
  return { lineOffset, column, start: index, end: index + near[1].length };
}

function statementType(sql) {
  const cleaned = sql.replace(/^\s+/, '').replace(/^(?:--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)+/, '');
  const first = cleaned.match(/^[A-Za-z_]+/);
  const verb = first ? first[0].toUpperCase() : '';
  if (['SELECT', 'WITH', 'PRAGMA', 'EXPLAIN', 'VALUES', 'SHOW', 'DESCRIBE', 'DESC'].includes(verb)) return 'query';
  if (['INSERT', 'UPDATE', 'DELETE', 'REPLACE', 'MERGE', 'UPSERT'].includes(verb)) return 'write';
  if (['CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'RENAME'].includes(verb)) return 'ddl';
  if (['BEGIN', 'COMMIT', 'ROLLBACK', 'SET', 'USE', 'GRANT', 'REVOKE'].includes(verb)) return 'command';
  return 'command';
}

async function connect(body) {
  const engine = String(body.engine || 'sqlite').toLowerCase();
  await closeActive();

  if (engine === 'sqlite') {
    let filePath = String(body.sqlitePath || 'app.db').trim();
    if (!filePath) throw new Error('Database file path is required');
    if (filePath !== ':memory:' && !path.isAbsolute(filePath)) {
      filePath = path.resolve(__dirname, filePath);
    }
    const db = new DatabaseSync(filePath);
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('SELECT 1');
    active = { engine, db, label: filePath };
    return { engine, database: filePath, label: path.basename(filePath) };
  }

  if (engine === 'mysql' || engine === 'postgres') {
    const host = String(body.host || '127.0.0.1').trim();
    const port = Number(body.port || (engine === 'mysql' ? 3306 : 5432));
    const user = String(body.user || '').trim();
    const password = String(body.password || '');
    const database = String(body.database || '').trim();
    if (!user) throw new Error('User is required');

    if (engine === 'mysql') {
      let mysql;
      try {
        mysql = require('mysql2/promise');
      } catch {
        throw new Error('MySQL driver not installed. Run: npm install mysql2');
      }
      const conn = await mysql.createConnection({ host, port, user, password, database: database || undefined });
      await conn.query('SELECT 1');
      active = { engine, client: conn, label: `${database || '(no db)'} @ ${host}:${port}` };
      return { engine, database, label: active.label };
    }

    let pg;
    try {
      pg = require('pg');
    } catch {
      throw new Error('PostgreSQL driver not installed. Run: npm install pg');
    }
    const client = new pg.Client({ host, port, user, password, database: database || undefined });
    await client.connect();
    active = { engine, client, label: `${database || user} @ ${host}:${port}` };
    return { engine, database, label: active.label };
  }

  throw new Error(`Unsupported engine: ${engine}`);
}

async function closeActive() {
  if (!active) return;
  const current = active;
  active = null;
  try {
    if (current.engine === 'sqlite') current.db.close();
    else if (current.client && typeof current.client.end === 'function') await current.client.end();
  } catch {}
}

async function executeSqlite(statement) {
  const started = performance.now();
  const stmt = active.db.prepare(statement.sql);
  const columns = stmt.columns().map((c) => c.name);
  if (columns.length > 0) {
    const rows = [];
    let truncated = false;
    for (const row of stmt.iterate()) {
      if (rows.length >= MAX_ROWS) {
        truncated = true;
        break;
      }
      rows.push(normalizeRow(row));
    }
    return {
      columns,
      rows,
      rowCount: rows.length,
      truncated,
      type: statementType(statement.sql),
      line: statement.line,
      statement: statement.sql,
      durationMs: Math.round((performance.now() - started) * 100) / 100
    };
  }
  const info = stmt.run();
  const type = statementType(statement.sql);
  return {
    columns: [],
    rows: [],
    rowCount: 0,
    affectedRows: Number(info.changes) || 0,
    lastInsertRowid: type === 'write' && info.lastInsertRowid !== undefined ? String(info.lastInsertRowid) : null,
    type,
    line: statement.line,
    statement: statement.sql,
    durationMs: Math.round((performance.now() - started) * 100) / 100
  };
}

async function executeMysql(statement) {
  const started = performance.now();
  const [raw, fields] = await active.client.query(statement.sql);
  const durationMs = Math.round((performance.now() - started) * 100) / 100;
  if (Array.isArray(raw)) {
    const rows = raw.slice(0, MAX_ROWS).map((r) => normalizeRow({ ...r }));
    return {
      columns: fields ? fields.map((f) => f.name) : Object.keys(rows[0] || {}),
      rows,
      rowCount: rows.length,
      totalRows: raw.length,
      truncated: raw.length > MAX_ROWS,
      type: statementType(statement.sql),
      line: statement.line,
      statement: statement.sql,
      durationMs
    };
  }
  return {
    columns: [],
    rows: [],
    rowCount: 0,
    affectedRows: Number(raw.affectedRows) || 0,
    lastInsertRowid: raw.insertId ? String(raw.insertId) : null,
    type: statementType(statement.sql),
    line: statement.line,
    statement: statement.sql,
    durationMs
  };
}

async function executePostgres(statement) {
  const started = performance.now();
  const result = await active.client.query(statement.sql);
  const durationMs = Math.round((performance.now() - started) * 100) / 100;
  if (Array.isArray(result.rows)) {
    const rows = result.rows.slice(0, MAX_ROWS).map((r) => normalizeRow(r));
    return {
      columns: result.fields ? result.fields.map((f) => f.name) : Object.keys(rows[0] || {}),
      rows,
      rowCount: rows.length,
      truncated: result.rows.length > MAX_ROWS,
      type: statementType(statement.sql),
      line: statement.line,
      statement: statement.sql,
      durationMs
    };
  }
  return {
    columns: [],
    rows: [],
    rowCount: 0,
    affectedRows: Number(result.rowCount) || 0,
    type: statementType(statement.sql),
    line: statement.line,
    statement: statement.sql,
    durationMs
  };
}

async function getSchema() {
  if (!active) throw new Error('Not connected to a database');
  if (active.engine === 'sqlite') {
    const objects = active.db
      .prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name")
      .all();
    return objects.map((obj) => {
      const cols = active.db.prepare(`PRAGMA table_info(${quoteIdent(obj.name, '`')})`).all();
      return {
        name: obj.name,
        type: obj.type,
        columns: cols.map((c) => ({
          name: c.name,
          type: c.type || '',
          nullable: !c.notnull,
          pk: Boolean(c.pk),
          default: c.dflt_value
        }))
      };
    });
  }
  if (active.engine === 'mysql') {
    const [tables] = await active.client.query('SHOW FULL TABLES');
    const result = [];
    for (const row of tables) {
      const values = Object.values(row);
      const name = String(values[0]);
      const type = String(values[1] || '').toUpperCase().includes('VIEW') ? 'view' : 'table';
      const [cols] = await active.client.query(`SHOW COLUMNS FROM ${quoteIdent(name, '`')}`);
      result.push({
        name,
        type,
        columns: cols.map((c) => ({
          name: c.Field,
          type: c.Type,
          nullable: c.Null === 'YES',
          pk: c.Key === 'PRI',
          default: c.Default
        }))
      });
    }
    return result;
  }
  const tables = await active.client.query(
    "SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name"
  );
  const result = [];
  for (const t of tables.rows) {
    const cols = await active.client.query(
      "SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position",
      [t.table_name]
    );
    result.push({
      name: t.table_name,
      type: t.table_type === 'VIEW' ? 'view' : 'table',
      columns: cols.rows.map((c) => ({
        name: c.column_name,
        type: c.data_type,
        nullable: c.is_nullable === 'YES',
        pk: false,
        default: c.column_default
      }))
    });
  }
  return result;
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/status') {
      let mysql = false;
      let postgres = false;
      try { require.resolve('mysql2/promise'); mysql = true; } catch {}
      try { require.resolve('pg'); postgres = true; } catch {}
      return send(res, 200, {
        ok: true,
        service: 'Offline SQL Editor Server',
        node: process.version,
        pid: process.pid,
        engines: { sqlite: true, mysql, postgres },
        connected: active ? { engine: active.engine, label: active.label } : null
      });
    }

    if (req.method === 'POST' && pathname === '/api/connect') {
      const body = await readBody(req);
      const info = await connect(body);
      return send(res, 200, { ok: true, ...info });
    }

    if (req.method === 'POST' && pathname === '/api/disconnect') {
      await closeActive();
      return send(res, 200, { ok: true });
    }

    if (req.method === 'GET' && pathname === '/api/schema') {
      return send(res, 200, { ok: true, tables: await getSchema() });
    }

    if (req.method === 'POST' && pathname === '/api/query') {
      if (!active) throw new Error('Not connected. Connect to a database first.');
      const body = await readBody(req);
      const sql = String(body.sql || '');
      const statements = splitStatements(sql);
      if (statements.length === 0) throw new Error('No SQL statement to run');
      const started = performance.now();
      const executor = active.engine === 'sqlite' ? executeSqlite : active.engine === 'mysql' ? executeMysql : executePostgres;
      const results = [];
      for (const statement of statements) {
        try {
          results.push(await executor(statement));
        } catch (err) {
          const loc = errorLocation(statement.sql, err.message);
          return send(res, 400, {
            ok: false,
            error: err && err.message ? err.message : String(err),
            code: err && err.code ? String(err.code) : undefined,
            line: statement.line + loc.lineOffset,
            column: loc.column,
            statement: statement.sql,
            partialResults: results
          });
        }
      }
      return send(res, 200, {
        ok: true,
        results,
        statements: statements.length,
        durationMs: Math.round((performance.now() - started) * 100) / 100
      });
    }

    if (pathname.startsWith('/api/')) {
      return send(res, 404, { ok: false, error: 'API endpoint not found' });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res, pathname);
    }

    send(res, 405, { ok: false, error: 'Method not allowed' });
  } catch (err) {
    send(res, 400, {
      ok: false,
      error: err && err.message ? err.message : String(err),
      code: err && err.code ? String(err.code) : undefined
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  Offline SQL Editor server running`);
  console.log(`  Local:  http://${HOST}:${PORT}`);
  console.log(`  Engine: SQLite (built-in), optional MySQL / PostgreSQL`);
  console.log(`  Press Ctrl+C to stop\n`);
});
