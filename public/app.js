const $ = (id) => document.getElementById(id);

const KEYWORDS = new Set(`
SELECT FROM WHERE INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE VIEW INDEX DROP ALTER ADD COLUMN
PRAGMA JOIN INNER LEFT RIGHT FULL OUTER CROSS ON AS AND OR NOT NULL IS IN LIKE BETWEEN EXISTS GROUP BY
ORDER HAVING LIMIT OFFSET DISTINCT UNION ALL CASE WHEN THEN ELSE END ASC DESC PRIMARY KEY FOREIGN
REFERENCES AUTOINCREMENT DEFAULT UNIQUE CHECK CONSTRAINT BEGIN COMMIT ROLLBACK TRANSACTION WITH
RECURSIVE CAST COUNT SUM AVG MIN MAX COALESCE IFNULL EXPLAIN QUERY PLAN SHOW DESCRIBE USE DATABASE
SCHEMA REPLACE TRUNCATE RETURNING OVER PARTITION ROWS RANGE UNBOUNDED PRECEDING FOLLOWING CURRENT ROW
TRUE FALSE INTERVAL TO
`.trim().split(/\s+/));

const TOKEN_RE = /(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b|[=<>!+\-*/%,();.]+)/g;

const MAX_ROWS = 1000;

const state = {
  mode: localStorage.getItem('sqlEditor.mode') || 'local',
  baseUrl: localStorage.getItem('sqlEditor.baseUrl') || 'http://127.0.0.1:3001',
  engine: localStorage.getItem('sqlEditor.engine') || 'sqlite',
  sqlitePath: localStorage.getItem('sqlEditor.sqlitePath') || 'app.db',
  remote: JSON.parse(localStorage.getItem('sqlEditor.remote') || '{}'),
  sqlJs: null,
  localDb: null,
  localDbName: localStorage.getItem('sqlEditor.localDbName') || 'app.db',
  serverOnline: false,
  connected: false,
  connectionLabel: '',
  serverEngines: { sqlite: true, mysql: false, postgres: false },
  tables: [],
  tabs: [],
  activeTabId: 0,
  nextTabId: 1,
  history: [],
  snippets: [],
  resultFilter: '',
  saveDialogMode: 'save',
  saveCallback: null,
  findIndex: -1,
  contextTable: null
};

function createTab(title, sql = '', fileName = '') {
  return {
    id: state.nextTabId++,
    title,
    fileName,
    dirty: false,
    sql,
    results: [],
    activeResultSet: 0,
    messages: [],
    errors: [],
    errorRange: null,
    sort: null,
    durationMs: null,
    statements: 0
  };
}

function activeTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || state.tabs[0];
}

function loadSavedTabs() {
  try {
    const saved = JSON.parse(localStorage.getItem('sqlEditor.tabs') || '[]');
    if (Array.isArray(saved) && saved.length > 0) {
      state.tabs = saved.slice(0, 12).map((t) => createTab(String(t.title || 'Query'), String(t.sql || ''), String(t.fileName || '')));
      return;
    }
  } catch {}
  state.tabs = [createTab('Query 1', '-- Write SQL here\nSELECT sqlite_version() AS sqlite_version, date(\'now\') AS today;')];
}

function saveTabs() {
  try {
    localStorage.setItem('sqlEditor.tabs', JSON.stringify(state.tabs.map((t) => ({ title: t.title, sql: t.sql, fileName: t.fileName }))));
  } catch {}
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toast(message, isError = false) {
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('error', isError);
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(path, options = {}) {
  const base = state.baseUrl.replace(/\/+$/, '');
  const res = await fetch(base + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Unexpected response from server (HTTP ${res.status})`);
  }
  if (!res.ok || data.ok === false) {
    const error = new Error(data.error || `HTTP ${res.status}`);
    Object.assign(error, {
      code: data.code,
      line: data.line,
      column: data.column,
      statement: data.statement,
      partialResults: data.partialResults
    });
    throw error;
  }
  return data;
}

function hasSqlCode(text) {
  return text.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim().length > 0;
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

function statementType(sql) {
  const cleaned = sql.replace(/^\s+/, '').replace(/^(?:--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)+/, '');
  const first = cleaned.match(/^[A-Za-z_]+/);
  const verb = first ? first[0].toUpperCase() : '';
  if (['SELECT', 'WITH', 'PRAGMA', 'EXPLAIN', 'VALUES'].includes(verb)) return 'query';
  if (['INSERT', 'UPDATE', 'DELETE', 'REPLACE'].includes(verb)) return 'write';
  if (['CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'RENAME'].includes(verb)) return 'ddl';
  return 'command';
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
  if (index === -1) return { lineOffset: 0, column: 1 };
  const before = sql.slice(0, index);
  return {
    lineOffset: before.split('\n').length - 1,
    column: index - before.lastIndexOf('\n')
  };
}

function errorRangeFromError(err, sql) {
  if (!err || !err.line) return null;
  const lines = sql.split('\n');
  const lineIdx = err.line - 1;
  if (lineIdx < 0 || lineIdx >= lines.length) return null;
  let start = 0;
  for (let i = 0; i < lineIdx; i++) start += lines[i].length + 1;
  const line = lines[lineIdx];
  const colIdx = err.column && err.column > 0 ? Math.min(line.length, err.column - 1) : 0;
  let end = colIdx;
  while (end < line.length && /[A-Za-z0-9_"]/.test(line[end])) end++;
  if (end === colIdx) end = line.length;
  return { start: start + colIdx, end: start + end, line: err.line, column: colIdx + 1 };
}

function quoteBacktick(name) {
  return '`' + String(name).replaceAll('`', '``') + '`';
}

function normalizeLocalRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === 'bigint') {
      const num = Number(value);
      out[key] = Number.isSafeInteger(num) ? num : value.toString();
    } else if (value instanceof Uint8Array) {
      out[key] = `[BLOB ${value.length} bytes]`;
    } else {
      out[key] = value === undefined ? null : value;
    }
  }
  return out;
}

async function initLocalDb(bytes) {
  if (!state.sqlJs) {
    if (typeof initSqlJs !== 'function') throw new Error('Offline SQLite engine failed to load');
    state.sqlJs = await initSqlJs();
  }
  if (state.localDb) {
    try { state.localDb.close(); } catch {}
  }
  state.localDb = bytes && bytes.length ? new state.sqlJs.Database(new Uint8Array(bytes)) : new state.sqlJs.Database();
  state.localDb.run('PRAGMA foreign_keys = ON;');
}

function persistLocalDb() {
  try {
    if (!state.localDb) return;
    const bytes = state.localDb.export();
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    }
    const b64 = btoa(binary);
    if (b64.length < 3.5 * 1024 * 1024) localStorage.setItem('sqlEditor.localDbBytes', b64);
    else localStorage.removeItem('sqlEditor.localDbBytes');
    localStorage.setItem('sqlEditor.localDbName', state.localDbName);
  } catch {}
}

async function restoreLocalDb() {
  const b64 = localStorage.getItem('sqlEditor.localDbBytes');
  let bytes = null;
  if (b64) {
    const binary = atob(b64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  }
  await initLocalDb(bytes);
}

function getLocalSchema() {
  if (!state.localDb) return [];
  const objects = state.localDb.exec(
    "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY type, name"
  );
  if (!objects.length) return [];
  return objects[0].values.map(([name, type]) => {
    const info = state.localDb.exec(`PRAGMA table_info(${quoteBacktick(name)})`);
    const columns = info.length
      ? info[0].values.map((c) => ({ name: c[1], type: c[2] || '', nullable: !c[3], pk: Boolean(c[5]), default: c[4] }))
      : [];
    return { name, type, columns };
  });
}

function executeLocal(sql) {
  if (!state.localDb) throw new Error('Offline SQLite engine is still loading');
  const statements = splitStatements(sql);
  if (statements.length === 0) throw new Error('No SQL statement to run');
  const started = performance.now();
  const results = [];
  for (const statement of statements) {
    const sStarted = performance.now();
    let stmt;
    try {
      stmt = state.localDb.prepare(statement.sql);
      const columns = stmt.getColumnNames();
      const type = statementType(statement.sql);
      if (columns.length > 0) {
        const rows = [];
        let truncated = false;
        while (stmt.step()) {
          if (rows.length >= MAX_ROWS) {
            truncated = true;
            break;
          }
          rows.push(normalizeLocalRow(stmt.getAsObject()));
        }
        results.push({
          columns,
          rows,
          rowCount: rows.length,
          truncated,
          type,
          line: statement.line,
          statement: statement.sql,
          durationMs: Math.round((performance.now() - sStarted) * 100) / 100
        });
      } else {
        stmt.step();
        const affectedRows = Number(state.localDb.getRowsModified()) || 0;
        let lastInsertRowid = null;
        if (type === 'write') {
          const id = state.localDb.exec('SELECT last_insert_rowid()');
          lastInsertRowid = id.length ? String(id[0].values[0][0]) : null;
        }
        results.push({
          columns: [],
          rows: [],
          rowCount: 0,
          affectedRows,
          lastInsertRowid,
          type,
          line: statement.line,
          statement: statement.sql,
          durationMs: Math.round((performance.now() - sStarted) * 100) / 100
        });
      }
    } catch (err) {
      const loc = errorLocation(statement.sql, err.message);
      err.line = statement.line + loc.lineOffset;
      err.column = loc.column;
      err.statement = statement.sql;
      err.partialResults = results;
      throw err;
    } finally {
      if (stmt) stmt.free();
    }
  }
  return {
    ok: true,
    results,
    statements: statements.length,
    durationMs: Math.round((performance.now() - started) * 100) / 100
  };
}

function setStatus(online, label) {
  state.serverOnline = online;
  const pill = $('serverStatus');
  pill.classList.toggle('connected', online);
  pill.classList.toggle('disconnected', !online);
  $('serverStatusText').textContent = state.mode === 'local'
    ? 'Standalone'
    : (online ? 'Server online' : 'Server offline');
  state.connected = Boolean(label);
  state.connectionLabel = label || '';
  $('connectionLabel').textContent = label || (online ? 'No database connected' : 'Run npm start to connect');
  renderConnectionInfo();
}

function highlightPlainSegment(text, offset, range) {
  if (!range || range.end <= offset || range.start >= offset + text.length) return escapeHtml(text);
  const a = Math.max(offset, range.start) - offset;
  const b = Math.min(offset + text.length, range.end) - offset;
  return escapeHtml(text.slice(0, a)) + '<span class="tok-error">' + escapeHtml(text.slice(a, b)) + '</span>' + escapeHtml(text.slice(b));
}

function highlightSql(sql, errorRange = null) {
  let html = '';
  let last = 0;
  TOKEN_RE.lastIndex = 0;
  let match;
  while ((match = TOKEN_RE.exec(sql)) !== null) {
    if (match.index > last) html += highlightPlainSegment(sql.slice(last, match.index), last, errorRange);
    const token = match[0];
    const firstChar = token[0];
    let cls = '';
    if (token.startsWith('--') || token.startsWith('/*')) {
      cls = 'tok-comment';
    } else if (firstChar === "'") {
      cls = 'tok-string';
    } else if (/^[A-Za-z_]/.test(firstChar)) {
      if (KEYWORDS.has(token.toUpperCase())) cls = 'tok-keyword';
      else if (sql[TOKEN_RE.lastIndex] === '(') cls = 'tok-function';
    } else if (/^\d/.test(firstChar)) {
      cls = 'tok-number';
    } else if (/^[=<>!+\-*/%,();.]+$/.test(token)) {
      cls = 'tok-operator';
    }
    let seg = cls ? `<span class="${cls}">${escapeHtml(token)}</span>` : escapeHtml(token);
    if (errorRange && errorRange.start < TOKEN_RE.lastIndex && errorRange.end > match.index) {
      seg = `<span class="tok-error">${seg}</span>`;
    }
    html += seg;
    last = TOKEN_RE.lastIndex;
  }
  if (last < sql.length) html += highlightPlainSegment(sql.slice(last), last, errorRange);
  return html + '\n ';
}

function updateGutter(sql, errorLine = null) {
  const lines = sql.split('\n').length;
  let html = '';
  for (let i = 1; i <= lines; i++) {
    html += `<span class="${i === errorLine ? 'gutter-line-error' : 'gutter-line-normal'}">${i}</span>`;
  }
  $('gutter').innerHTML = html;
}

function updateCursor() {
  const editor = $('editor');
  const pos = editor.selectionStart;
  const before = editor.value.slice(0, pos);
  const line = before.split('\n').length;
  const col = pos - before.lastIndexOf('\n');
  $('cursorPos').textContent = `Ln ${line}, Col ${col}`;
}

function syncEditorScroll() {
  const editor = $('editor');
  $('highlight').scrollTop = editor.scrollTop;
  $('highlight').scrollLeft = editor.scrollLeft;
  $('gutter').scrollTop = editor.scrollTop;
}

function renderEditor() {
  const tab = activeTab();
  const sql = tab.sql;
  const errorRange = errorRangeFromError(tab.errors[tab.errors.length - 1], sql);
  tab.errorRange = errorRange;
  $('editor').value = sql;
  $('highlight').innerHTML = highlightSql(sql, errorRange);
  updateGutter(sql, errorRange ? errorRange.line : null);
  updateCursor();
  syncEditorScroll();
  $('editorHint').textContent = state.mode === 'local'
    ? `Standalone SQLite · ${state.localDbName}`
    : `${state.engine.toUpperCase()} · Local Node.js server`;
}

function renderTabs() {
  const container = $('queryTabs');
  container.textContent = '';
  for (const tab of state.tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'query-tab' + (tab.id === state.activeTabId ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = (tab.dirty ? '* ' : '') + tab.title;
    btn.appendChild(label);
    if (state.tabs.length > 1) {
      const close = document.createElement('span');
      close.className = 'tab-close';
      close.textContent = '×';
      close.title = 'Close tab';
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(tab.id);
      });
      btn.appendChild(close);
    }
    btn.addEventListener('click', () => switchTab(tab.id));
    container.appendChild(btn);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'add-tab';
  add.textContent = '+';
  add.title = 'New query tab';
  add.addEventListener('click', () => {
    const tab = createTab(`Query ${state.nextTabId}`);
    state.tabs.push(tab);
    switchTab(tab.id);
  });
  container.appendChild(add);
}

function switchTab(id) {
  activeTab().sql = $('editor').value;
  saveTabs();
  state.activeTabId = id;
  renderTabs();
  renderEditor();
  renderResults();
  renderMessages();
  renderErrors();
  setView(currentView());
  updateResultInfo();
}

function closeTab(id, force = false) {
  if (state.tabs.length <= 1) return;
  const idx = state.tabs.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const tab = state.tabs[idx];
  if (tab.dirty && !force) {
    confirmUnsaved(tab.title, () => closeTab(id, true));
    return;
  }
  state.tabs.splice(idx, 1);
  if (state.activeTabId === id) state.activeTabId = state.tabs[Math.max(0, idx - 1)].id;
  saveTabs();
  renderTabs();
  renderEditor();
  renderResults();
  renderMessages();
  renderErrors();
  updateResultInfo();
}

function currentView() {
  const el = document.querySelector('.result-tab.active');
  return el ? el.dataset.view : 'results';
}

function setView(name) {
  document.querySelectorAll('.result-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === name);
  });
  document.querySelectorAll('.view').forEach((view) => {
    view.classList.toggle('active', view.id === `view-${name}`);
  });
  updateResultInfo();
  updateMessagesBadge();
  updateErrorsBadge();
}

function updateErrorsBadge() {
  const count = activeTab().errors.length;
  const badge = $('errorsBadge');
  badge.textContent = String(count);
  badge.classList.toggle('hidden', count === 0);
}

function renderErrors() {
  const body = $('errorsBody');
  body.textContent = '';
  const errors = activeTab().errors;
  const strip = $('errorStrip');
  const latest = errors[0];
  if (latest) {
    strip.innerHTML = `<span>Line ${latest.line}, Col ${latest.column}: ${escapeHtml(latest.message)}</span><button type="button">Go to line</button>`;
    strip.classList.remove('hidden');
    const go = $('errorStrip').querySelector('button');
    if (go) go.addEventListener('click', () => jumpToError(latest));
  } else {
    strip.classList.add('hidden');
  }
  if (errors.length === 0) {
    body.innerHTML = '<div class="empty-state">No SQL errors</div>';
    updateErrorsBadge();
    return;
  }
  for (const err of errors) {
    const item = document.createElement('div');
    item.className = 'error-item';
    const head = document.createElement('div');
    head.className = 'error-item-head';
    const loc = document.createElement('span');
    loc.className = 'error-loc';
    loc.textContent = `Line ${err.line || 1}, Col ${err.column || 1}`;
    head.appendChild(loc);
    if (err.code) {
      const code = document.createElement('span');
      code.className = 'error-code';
      code.textContent = err.code;
      head.appendChild(code);
    }
    const title = document.createElement('span');
    title.textContent = 'SQL Error';
    head.appendChild(title);
    const message = document.createElement('div');
    message.className = 'error-message';
    message.textContent = err.message;
    const snippet = document.createElement('div');
    snippet.className = 'error-snippet';
    const lines = String(err.statement || '').split('\n');
    const rel = Math.max(0, (err.line || 1) - (err.statementLine || 1));
    snippet.textContent = lines[rel] || lines[0] || '';
    item.append(head, message, snippet);
    item.addEventListener('click', () => jumpToError(err));
    body.appendChild(item);
  }
  updateErrorsBadge();
}

function jumpToError(err) {
  const lines = activeTab().sql.split('\n');
  const lineIdx = Math.max(0, Math.min(lines.length - 1, (err.line || 1) - 1));
  let start = 0;
  for (let i = 0; i < lineIdx; i++) start += lines[i].length + 1;
  const editor = $('editor');
  const pos = start + Math.max(0, Math.min(lines[lineIdx].length, (err.column || 1) - 1));
  editor.focus();
  editor.setSelectionRange(pos, pos);
  editor.scrollTop = Math.max(0, lineIdx * 22 - editor.clientHeight / 2);
  syncEditorScroll();
  updateCursor();
}

function recordError(err, sql) {
  const tab = activeTab();
  const message = err && err.message ? err.message : String(err);
  const entry = {
    message,
    code: err && err.code ? String(err.code) : '',
    line: err && err.line ? err.line : 1,
    column: err && err.column ? err.column : 1,
    statement: err && err.statement ? err.statement : sql,
    statementLine: err && err.statementLine ? err.statementLine : 1,
    time: new Date().toLocaleTimeString()
  };
  tab.errors.unshift(entry);
  if (tab.errors.length > 50) tab.errors.pop();
  addMessage('error', `Line ${entry.line}: ${message}`);
  renderErrors();
  renderEditor();
  setView('errors');
}

function selectedResult() {
  const tab = activeTab();
  return tab.results[tab.activeResultSet] || tab.results[0] || null;
}

function updateMessagesBadge() {
  const count = activeTab().messages.filter((m) => m.type === 'error').length;
  const badge = $('messagesBadge');
  badge.textContent = String(count);
  badge.classList.toggle('hidden', count === 0);
}

function addMessage(type, text) {
  activeTab().messages.unshift({ time: new Date().toLocaleTimeString(), type, text });
  if (activeTab().messages.length > 100) activeTab().messages.pop();
  renderMessages();
  updateMessagesBadge();
}

function renderMessages() {
  const body = $('messagesBody');
  body.textContent = '';
  const messages = activeTab().messages;
  if (messages.length === 0) {
    body.innerHTML = '<div class="empty-state">No messages yet</div>';
    return;
  }
  for (const msg of messages) {
    const item = document.createElement('div');
    item.className = `message-item ${msg.type}`;
    const time = document.createElement('span');
    time.className = 'msg-time';
    time.textContent = msg.time;
    const text = document.createElement('span');
    text.className = 'msg-text';
    text.textContent = msg.text;
    item.append(time, text);
    body.appendChild(item);
  }
}

function renderHistory() {
  const body = $('historyBody');
  body.textContent = '';
  if (state.history.length === 0) {
    body.innerHTML = '<div class="empty-state">No query history yet</div>';
    return;
  }
  for (const entry of state.history) {
    const item = document.createElement('div');
    item.className = 'history-item';
    const meta = document.createElement('div');
    meta.className = 'history-meta';
    const left = document.createElement('span');
    left.textContent = `${entry.ok ? 'Success' : 'Error'} · ${entry.time}` + (entry.durationMs != null ? ` · ${entry.durationMs} ms` : '');
    const right = document.createElement('span');
    right.textContent = entry.rows != null ? `${entry.rows} row(s)` : '';
    meta.append(left, right);
    const sql = document.createElement('div');
    sql.className = 'history-sql';
    sql.textContent = entry.sql.slice(0, 400) + (entry.sql.length > 400 ? ' ...' : '');
    item.append(meta, sql);
    item.addEventListener('click', () => {
      $('editor').value = entry.sql;
      activeTab().sql = entry.sql;
      activeTab().dirty = true;
      saveTabs();
      renderTabs();
      renderEditor();
      setView('results');
      toast('Query loaded into editor');
    });
    body.appendChild(item);
  }
}

function addHistory(sql, ok, durationMs, rows) {
  state.history.unshift({ sql, ok, durationMs, rows, time: new Date().toLocaleTimeString() });
  if (state.history.length > 50) state.history.pop();
  renderHistory();
  renderNavHistory();
}

function updateResultInfo() {
  const tab = activeTab();
  const result = selectedResult();
  let text = '';
  if (tab.durationMs != null) text = `${tab.statements} statement(s) · ${tab.durationMs} ms`;
  if (result && result.rowCount != null) {
    text += (text ? ' · ' : '') + `${result.rowCount} row${result.rowCount === 1 ? '' : 's'}`;
    if (result.truncated) text += ' (truncated)';
  }
  if (result && state.resultFilter.trim() && result.columns.length > 0) {
    const filter = state.resultFilter.trim().toLowerCase();
    const matched = result.rows.filter((row) => result.columns.map((c) => row[c] == null ? 'NULL' : String(row[c])).join(' ').toLowerCase().includes(filter)).length;
    text += (text ? ' · ' : '') + `${matched} of ${result.rows.length} shown`;
  }
  $('resultInfo').textContent = text;
  const canExport = currentView() === 'results' && result && result.columns.length > 0;
  $('exportBtn').disabled = !canExport;
  $('copyBtn').disabled = !canExport;
}

function compareValues(a, b) {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return -1;
  if (bNull) return 1;
  if (typeof a === 'number' && typeof b === 'number' && !Number.isNaN(a) && !Number.isNaN(b)) return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function renderResultTable(result) {
  const wrap = document.createElement('div');
  wrap.className = 'grid-wrap';
  const table = document.createElement('table');
  table.className = 'data-grid';
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  const numTh = document.createElement('th');
  numTh.className = 'row-num';
  numTh.textContent = '#';
  headRow.appendChild(numTh);

  const tab = activeTab();
  const sort = tab.sort;
  for (const col of result.columns) {
    const th = document.createElement('th');
    th.className = 'sortable';
    if (sort && sort.column === col) th.classList.add(sort.dir === 'asc' ? 'sort-asc' : 'sort-desc');
    th.textContent = col;
    th.title = `${col} · click to sort`;
    th.addEventListener('click', () => {
      tab.sort = !sort || sort.column !== col
        ? { column: col, dir: 'asc' }
        : { column: col, dir: sort.dir === 'asc' ? 'desc' : 'asc' };
      renderResults();
    });
    headRow.appendChild(th);
  }
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  const filter = state.resultFilter.trim().toLowerCase();
  const visible = [];
  result.rows.forEach((row, rowIndex) => {
    const hay = result.columns.map((c) => row[c] == null ? 'NULL' : String(row[c])).join(' ').toLowerCase();
    if (!filter || hay.includes(filter)) visible.push({ row, rowIndex });
  });
  if (sort && result.columns.includes(sort.column)) {
    visible.sort((a, b) => compareValues(a.row[sort.column], b.row[sort.column]) * (sort.dir === 'asc' ? 1 : -1));
  }
  visible.forEach(({ row, rowIndex }) => {
    const tr = document.createElement('tr');
    const num = document.createElement('td');
    num.className = 'row-num';
    num.textContent = String(rowIndex + 1);
    tr.appendChild(num);
    for (const col of result.columns) {
      const value = row[col];
      const td = document.createElement('td');
      if (value === null || value === undefined) {
        td.className = 'cell-null';
        td.textContent = 'NULL';
      } else if (typeof value === 'number' || typeof value === 'bigint') {
        td.className = 'cell-num';
        td.textContent = String(value);
        td.title = String(value);
      } else if (typeof value === 'object') {
        td.textContent = JSON.stringify(value);
        td.title = td.textContent;
      } else {
        td.textContent = String(value);
        td.title = td.textContent;
      }
      td.addEventListener('click', () => {
        tbody.querySelectorAll('.cell-selected').forEach((el) => el.classList.remove('cell-selected'));
        td.classList.add('cell-selected');
      });
      td.addEventListener('dblclick', () => copyText(td.textContent));
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  wrap.appendChild(table);
  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'result-summary';
    empty.textContent = filter ? `No rows match "${state.resultFilter.trim()}"` : 'No rows';
    wrap.appendChild(empty);
  }
  return wrap;
}

function renderResults() {
  const body = $('resultsBody');
  const subtabs = $('resultSubTabs');
  body.textContent = '';
  subtabs.textContent = '';
  const results = activeTab().results;

  if (results.length === 0) {
    subtabs.classList.add('hidden');
    const hint = state.mode === 'local' || state.serverOnline
      ? 'Run a query to see results'
      : 'Start the local server with npm start, then click Database';
    body.innerHTML = `<div class="empty-state">${escapeHtml(hint)}</div>`;
    updateResultInfo();
    return;
  }

  if (results.length > 1) {
    subtabs.classList.remove('hidden');
    results.forEach((r, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'subtab' + (i === activeTab().activeResultSet ? ' active' : '');
      btn.textContent = `Result ${i + 1} (${r.columns.length ? r.rowCount + ' rows' : r.type})`;
      btn.addEventListener('click', () => {
        activeTab().activeResultSet = i;
        renderResults();
      });
      subtabs.appendChild(btn);
    });
  } else {
    subtabs.classList.add('hidden');
  }

  const result = selectedResult();
  if (result.truncated) {
    const bar = document.createElement('div');
    bar.className = 'result-summary warn';
    bar.textContent = `Showing first ${result.rowCount} rows (result was truncated)`;
    body.appendChild(bar);
  }
  if (result.columns.length > 0) {
    body.appendChild(renderResultTable(result));
  } else {
    const bar = document.createElement('div');
    bar.className = 'result-summary';
    const affected = result.affectedRows != null ? `${result.affectedRows} row(s) affected` : 'Statement executed successfully';
    const insert = result.lastInsertRowid ? ` · Last insert id: ${result.lastInsertRowid}` : '';
    bar.textContent = `Query OK · ${affected}${insert} · ${result.durationMs} ms`;
    body.appendChild(bar);
  }
  updateResultInfo();
}

function toCsv(result) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [result.columns.map(cell).join(',')];
  for (const row of result.rows) lines.push(result.columns.map((c) => cell(row[c])).join(','));
  return lines.join('\r\n');
}

function toJson(result) {
  return JSON.stringify(result.rows.map((row) => {
    const obj = {};
    for (const col of result.columns) obj[col] = row[col] === undefined ? null : row[col];
    return obj;
  }), null, 2);
}

function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'object') v = JSON.stringify(v);
  return "'" + String(v).replaceAll("'", "''") + "'";
}

function toSqlInserts(result, tableName = 'exported_rows') {
  const cols = result.columns.map(quoteBacktick).join(', ');
  const lines = [];
  for (const row of result.rows) {
    const values = result.columns.map((c) => sqlLiteral(row[c])).join(', ');
    lines.push(`INSERT INTO ${quoteBacktick(tableName)} (${cols}) VALUES (${values});`);
  }
  return lines.join('\r\n');
}

function exportResult(format = 'csv') {
  const result = selectedResult();
  if (!result || result.columns.length === 0) return;
  const stamp = Date.now();
  let content, mime, ext;
  if (format === 'json') {
    content = toJson(result);
    mime = 'application/json;charset=utf-8';
    ext = 'json';
  } else if (format === 'sql') {
    const table = state.tables[0] ? state.tables[0].name : 'exported_rows';
    content = toSqlInserts(result, table);
    mime = 'text/sql;charset=utf-8';
    ext = 'sql';
  } else {
    content = '\ufeff' + toCsv(result);
    mime = 'text/csv;charset=utf-8';
    ext = 'csv';
  }
  downloadBlob(new Blob([content], { type: mime }), `query-result-${stamp}.${ext}`);
  toast(`Exported ${result.rows.length} row(s) as ${ext.toUpperCase()}`);
}

function exportCsv() {
  exportResult('csv');
}

function renderSchema() {
  const tree = $('schemaTree');
  tree.textContent = '';
  const filter = $('schemaSearch').value.trim().toLowerCase();
  const tables = state.tables.filter((t) => t.name.toLowerCase().includes(filter));
  $('schemaCount').textContent = String(state.tables.length);
  renderConnectionInfo();

  if (!state.connected) {
    const msg = state.mode === 'local' ? 'Standalone SQLite — write SQL to create tables' : 'Connect to a database to browse tables';
    tree.innerHTML = `<div class="sidebar-empty">${escapeHtml(msg)}</div>`;
    return;
  }
  if (tables.length === 0) {
    tree.innerHTML = `<div class="sidebar-empty">${filter ? 'No matching tables' : 'No tables in this database'}</div>`;
    return;
  }

  for (const table of tables) {
    const group = document.createElement('div');
    group.className = 'table-group';
    const row = document.createElement('div');
    row.className = 'table-row';
    row.title = 'Click to expand · Double-click to insert SELECT';

    const caret = document.createElement('span');
    caret.className = 'table-caret';
    caret.textContent = '▶';
    const name = document.createElement('span');
    name.className = 'table-name';
    name.textContent = table.name;
    const type = document.createElement('span');
    type.className = 'table-type';
    type.textContent = table.type;
    row.append(caret, name, type);

    row.addEventListener('click', () => group.classList.toggle('open'));
    row.addEventListener('dblclick', () => {
      const quoted = quoteIdentifier(table.name);
      insertAtCursor(`SELECT * FROM ${quoted} LIMIT 100;`);
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showSchemaContext(table, e.clientX, e.clientY);
    });

    const cols = document.createElement('div');
    cols.className = 'columns-list';
    for (const col of table.columns) {
      const colRow = document.createElement('div');
      colRow.className = 'column-row';
      colRow.title = 'Click to insert column name';
      const pk = document.createElement('span');
      pk.className = 'col-pk';
      pk.textContent = col.pk ? '◆' : '';
      const colName = document.createElement('span');
      colName.className = 'col-name';
      colName.textContent = col.name;
      const colType = document.createElement('span');
      colType.className = 'col-type';
      colType.textContent = col.type;
      colRow.append(pk, colName, colType);
      colRow.addEventListener('click', () => insertAtCursor(quoteIdentifier(col.name)));
      cols.appendChild(colRow);
    }
    group.append(row, cols);
    tree.appendChild(group);
  }
}

function quoteIdentifier(name) {
  return '"' + String(name).replaceAll('"', '""') + '"';
}

function insertAtCursor(text) {
  const editor = $('editor');
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  editor.setRangeText(text, start, end, 'end');
  editor.focus();
  activeTab().sql = editor.value;
  saveTabs();
  renderEditor();
  editor.selectionStart = editor.selectionEnd = start + text.length;
  updateCursor();
}

async function loadSchema() {
  if (state.mode === 'local') {
    state.tables = getLocalSchema();
    renderSchema();
    return;
  }
  if (!state.connected) {
    state.tables = [];
    renderSchema();
    return;
  }
  try {
    const data = await api('/api/schema');
    state.tables = data.tables || [];
    renderSchema();
  } catch (err) {
    state.tables = [];
    renderSchema();
    toast(`Schema: ${err.message}`, true);
  }
}

async function runQuery(sqlOverride = null) {
  if (state.running) return;
  if (state.mode === 'server' && !state.connected) {
    openModal('Connect to the local Node.js server first.');
    return;
  }
  const editorSql = $('editor').value;
  const override = typeof sqlOverride === 'string' ? sqlOverride : null;
  const sql = override == null ? editorSql : override;
  if (!sql.trim()) {
    toast('Enter a SQL query first', true);
    return;
  }
  activeTab().sql = editorSql;
  saveTabs();
  state.running = true;
  $('tbRunBtn').disabled = true;
  $('tbRunSelBtn').disabled = true;
  const started = performance.now();
  try {
    const data = state.mode === 'local'
      ? executeLocal(sql)
      : await api('/api/query', { method: 'POST', body: JSON.stringify({ sql }) });
    const tab = activeTab();
    tab.results = data.results;
    tab.activeResultSet = 0;
    tab.durationMs = data.durationMs;
    tab.statements = data.statements;
    tab.errors = [];
    tab.errorRange = null;
    $('errorStrip').classList.add('hidden');
    addMessage('ok', `${data.statements} statement(s) executed in ${data.durationMs} ms`);
    addHistory(sql.trim(), true, data.durationMs, data.results[data.results.length - 1]?.rowCount ?? null);
    if (state.mode === 'local') persistLocalDb();
    renderErrors();
    renderEditor();
    setView('results');
    renderResults();
    loadSchema();
  } catch (err) {
    const durationMs = Math.round(performance.now() - started);
    const tab = activeTab();
    if (err.partialResults && err.partialResults.length > 0) {
      tab.results = err.partialResults;
      tab.activeResultSet = 0;
      renderResults();
    }
    const statements = splitStatements(sql);
    const matched = statements.find((s) => err.statement && s.sql === err.statement);
    err.statementLine = matched ? matched.line : 1;
    if (!err.line) err.line = err.statementLine;
    recordError(err, sql);
    addHistory(sql.trim(), false, durationMs, null);
    toast(err.message, true);
  } finally {
    state.running = false;
    $('tbRunBtn').disabled = false;
    $('tbRunSelBtn').disabled = false;
  }
}

function syncModalMode() {
  const isLocal = state.mode === 'local';
  $('modeLocalBtn').classList.toggle('active', isLocal);
  $('modeServerBtn').classList.toggle('active', !isLocal);
  $('localFields').classList.toggle('hidden', !isLocal);
  $('serverFields').classList.toggle('hidden', isLocal);
  $('connectSubmitBtn').textContent = isLocal ? 'Done' : 'Connect';
  $('localDbName').textContent = state.localDbName;
}

function openModal(errorText = '') {
  $('serverUrl').value = state.baseUrl;
  $('engine').value = state.engine;
  $('sqlitePath').value = state.sqlitePath;
  $('dbHost').value = state.remote.host || '127.0.0.1';
  $('dbPort').value = state.remote.port || ($('engine').value === 'mysql' ? 3306 : 5432);
  $('dbUser').value = state.remote.user || '';
  $('dbPassword').value = state.remote.password || '';
  $('dbName').value = state.remote.database || '';
  syncModalMode();
  syncEngineFields();
  const err = $('connectionError');
  err.textContent = errorText;
  err.classList.toggle('hidden', !errorText);
  $('modalOverlay').classList.remove('hidden');
}

function closeModal() {
  $('modalOverlay').classList.add('hidden');
}

function syncEngineFields() {
  const engine = $('engine').value;
  $('sqliteFields').classList.toggle('hidden', engine !== 'sqlite');
  $('remoteFields').classList.toggle('hidden', engine === 'sqlite');
  if (engine !== 'sqlite') {
    $('dbPort').value = state.remote.port || (engine === 'mysql' ? 3306 : 5432);
    const available = state.serverEngines[engine];
    const hint = $('driverHint');
    hint.classList.toggle('hidden', available);
    hint.innerHTML = available
      ? ''
      : `Driver not installed on the server. Run <code>npm install ${engine === 'mysql' ? 'mysql2' : 'pg'}</code> in the editor folder.`;
  }
}

function connectionPayload() {
  const engine = $('engine').value;
  state.baseUrl = $('serverUrl').value.trim() || 'http://127.0.0.1:3001';
  state.engine = engine;
  localStorage.setItem('sqlEditor.baseUrl', state.baseUrl);
  localStorage.setItem('sqlEditor.engine', engine);
  if (engine === 'sqlite') {
    state.sqlitePath = $('sqlitePath').value.trim() || 'app.db';
    localStorage.setItem('sqlEditor.sqlitePath', state.sqlitePath);
    return { engine: 'sqlite', sqlitePath: state.sqlitePath };
  }
  state.remote = {
    host: $('dbHost').value.trim() || '127.0.0.1',
    port: Number($('dbPort').value) || (engine === 'mysql' ? 3306 : 5432),
    user: $('dbUser').value.trim(),
    password: $('dbPassword').value,
    database: $('dbName').value.trim()
  };
  localStorage.setItem('sqlEditor.remote', JSON.stringify(state.remote));
  return { engine, ...state.remote };
}

async function switchMode(mode) {
  state.mode = mode;
  localStorage.setItem('sqlEditor.mode', mode);
  syncModalMode();
  await bootstrap();
}

async function openLocalDbFile(file) {
  try {
    const buffer = await file.arrayBuffer();
    await initLocalDb(new Uint8Array(buffer));
    state.localDbName = file.name || 'app.db';
    persistLocalDb();
    setStatus(true, `Local SQLite · ${state.localDbName}`);
    renderEditor();
    await loadSchema();
    toast(`Opened ${state.localDbName}`);
  } catch (err) {
    toast(`Could not open database: ${err.message}`, true);
  }
}

function saveLocalDbFile() {
  if (!state.localDb) return;
  const bytes = state.localDb.export();
  const blob = new Blob([bytes], { type: 'application/x-sqlite3' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = state.localDbName || 'app.db';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  toast(`Saved ${link.download}`);
}

async function resetLocalDb() {
  await initLocalDb();
  state.localDbName = 'app.db';
  persistLocalDb();
  setStatus(true, `Local SQLite · ${state.localDbName}`);
  renderEditor();
  await loadSchema();
  toast('New empty SQLite database created');
}

async function bootstrap() {
  if (state.mode === 'local') {
    try {
      await restoreLocalDb();
      setStatus(true, `Local SQLite · ${state.localDbName}`);
      await loadSchema();
      renderEditor();
    } catch (err) {
      setStatus(false, '');
      toast(`SQLite engine: ${err.message}`, true);
    }
    return;
  }
  try {
    const status = await api('/api/status');
    state.serverEngines = status.engines || state.serverEngines;
    setStatus(true, status.connected ? `${status.connected.engine.toUpperCase()} · ${status.connected.label}` : '');
    if (status.connected) {
      state.engine = status.connected.engine;
      await loadSchema();
      return;
    }
    const payload = state.engine === 'sqlite'
      ? { engine: 'sqlite', sqlitePath: state.sqlitePath }
      : { engine: state.engine, ...state.remote };
    try {
      const info = await api('/api/connect', { method: 'POST', body: JSON.stringify(payload) });
      setStatus(true, `${info.engine.toUpperCase()} · ${info.label}`);
      await loadSchema();
    } catch (err) {
      setStatus(true, '');
      openModal(err.message);
    }
  } catch {
    setStatus(false, '');
    state.tables = [];
    renderSchema();
  }
}

function downloadBlob(blob, filename) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function sanitizeFileName(name) {
  return String(name || 'query').replace(/[\\/:*?"<>|]/g, '_').replace(/\.sql$/i, '').trim() || 'query';
}

function closeSaveDialog() {
  $('saveOverlay').classList.add('hidden');
  state.saveCallback = null;
}

function openSaveDialog(mode, tab, callback) {
  state.saveDialogMode = mode;
  state.saveCallback = callback || null;
  const unsaved = mode === 'unsaved';
  $('saveTitle').textContent = unsaved ? 'Save Changes?' : 'Save SQL Query';
  $('savePromptText').textContent = unsaved
    ? `Save changes to "${tab.title}" before closing?`
    : 'Save the SQL query to your computer as a .sql file:';
  $('saveNameField').classList.toggle('hidden', unsaved && Boolean(tab.fileName));
  $('saveFileName').value = `${sanitizeFileName(tab.fileName ? tab.fileName.replace(/\.sql$/i, '') : tab.title)}.sql`;
  $('saveDontBtn').classList.toggle('hidden', !unsaved);
  $('saveError').classList.add('hidden');
  $('saveOverlay').classList.remove('hidden');
  $('saveFileName').focus();
  $('saveFileName').select();
}

function performSave() {
  const tab = activeTab();
  let name = $('saveFileName').value.trim();
  if (!name) {
    $('saveError').textContent = 'Enter a file name';
    $('saveError').classList.remove('hidden');
    return;
  }
  name = sanitizeFileName(name);
  if (!name.toLowerCase().endsWith('.sql')) name += '.sql';
  downloadBlob(new Blob([tab.sql], { type: 'text/sql;charset=utf-8' }), name);
  tab.fileName = name;
  tab.title = name.replace(/\.sql$/i, '');
  tab.dirty = false;
  saveTabs();
  renderTabs();
  const callback = state.saveCallback;
  closeSaveDialog();
  toast(`Saved ${name}`);
  if (callback) callback();
}

function saveCurrentQuery(asNew = false) {
  const tab = activeTab();
  if (tab.fileName && !asNew) {
    downloadBlob(new Blob([tab.sql], { type: 'text/sql;charset=utf-8' }), tab.fileName);
    tab.dirty = false;
    saveTabs();
    renderTabs();
    toast(`Saved ${tab.fileName}`);
  } else {
    openSaveDialog('save', tab);
  }
}

function confirmUnsaved(tab, onContinue) {
  openSaveDialog('unsaved', tab, onContinue);
}

function openSqlFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const sql = String(reader.result || '');
    const tab = createTab(file.name.replace(/\.sql$/i, ''), sql, file.name);
    state.tabs.push(tab);
    switchTab(tab.id);
    toast(`Opened ${file.name}`);
  };
  reader.readAsText(file);
}

async function copyText(text, successMessage = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    toast(successMessage);
  } catch {
    toast('Clipboard unavailable', true);
  }
}

async function copyRows() {
  const result = selectedResult();
  if (!result || result.columns.length === 0) return;
  const lines = [result.columns.join('\t')];
  for (const row of result.rows) {
    lines.push(result.columns.map((c) => row[c] == null ? 'NULL' : String(row[c])).join('\t'));
  }
  await copyText(lines.join('\r\n'), `Copied ${result.rows.length} row(s)`);
}

function transformSqlTokens(sql, transform) {
  let out = '';
  let i = 0;
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inLineComment) {
      out += ch;
      i++;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') {
        out += '/';
        i += 2;
        inBlockComment = false;
      } else i++;
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (next === quote) { out += next; i += 2; continue; }
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === '-' && next === '-') { inLineComment = true; out += '--'; i += 2; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; out += '/*'; i += 2; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; out += ch; i++; continue; }
    const word = sql.slice(i).match(/^[A-Za-z_]+/);
    if (word) {
      out += transform(word[0]);
      i += word[0].length;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function uppercaseKeywords(sql) {
  return transformSqlTokens(sql, (word) => KEYWORDS.has(word.toUpperCase()) ? word.toUpperCase() : word);
}

function formatSql(sql) {
  const clauses = new Set([
    'SELECT', 'FROM', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET',
    'UNION', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'FULL', 'CROSS', 'ON', 'SET',
    'VALUES', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER', 'DROP', 'PRAGMA', 'EXPLAIN'
  ]);
  const joinModifiers = new Set(['LEFT', 'RIGHT', 'INNER', 'FULL', 'CROSS', 'OUTER']);
  let out = '';
  let i = 0;
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;
  let prevWord = '';
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (inLineComment) {
      out += ch;
      i++;
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      out += ch;
      if (ch === '*' && next === '/') { out += '/'; i += 2; inBlockComment = false; }
      else i++;
      continue;
    }
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (next === quote) { out += next; i += 2; continue; }
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === '-' && next === '-') { inLineComment = true; out += '--'; i += 2; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; out += '/*'; i += 2; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; out += ch; i++; continue; }
    const word = sql.slice(i).match(/^[A-Za-z_]+/);
    if (word) {
      const w = word[0];
      const upper = w.toUpperCase();
      const isClause = clauses.has(upper) && !(prevWord === 'GROUP' && upper === 'BY') && !(prevWord === 'ORDER' && upper === 'BY');
      const breakLine = isClause
        && !joinModifiers.has(prevWord)
        && out.trim()
        && !/[;(]\s*$/.test(out)
        && !out.endsWith('\n');
      if (breakLine) out = out.replace(/\s+$/, '') + '\n';
      out += KEYWORDS.has(upper) ? upper : w;
      prevWord = upper;
      i += w.length;
      continue;
    }
    if (ch === ';') {
      out = out.replace(/\s+$/, '') + ';\n\n';
      prevWord = '';
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      if (ch === '\n' || ch !== ' ') out += ch;
      else if (!/[ \n]$/.test(out)) out += ' ';
      i++;
      continue;
    }
    out += ch;
    prevWord = '';
    i++;
  }
  return out.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function replaceEditorText(text, selStart = 0, selEnd = null) {
  const editor = $('editor');
  const end = selEnd == null ? editor.value.length : selEnd;
  editor.setRangeText(text, selStart, end, 'end');
  activeTab().sql = editor.value;
  activeTab().dirty = true;
  saveTabs();
  renderTabs();
  renderEditor();
  editor.focus();
  editor.setSelectionRange(selStart, selStart + text.length);
  updateCursor();
}

function applySqlTransform(fn) {
  const editor = $('editor');
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const hasSelection = start !== end;
  const target = hasSelection ? editor.value.slice(start, end) : editor.value;
  const replaced = fn(target);
  replaceEditorText(replaced, hasSelection ? start : 0, hasSelection ? end : editor.value.length);
  toast('SQL updated');
}

function toggleComment() {
  const editor = $('editor');
  const value = editor.value;
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = value.indexOf('\n', end);
  const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
  const block = value.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const nonEmpty = lines.filter((l) => l.trim());
  const allCommented = nonEmpty.length > 0 && nonEmpty.every((l) => /^\s*--\s?/.test(l));
  const next = lines.map((l) => allCommented ? l.replace(/^(\s*)--\s?/, '$1') : (l.trim() ? '-- ' + l : l)).join('\n');
  replaceEditorText(next, lineStart, lineEnd);
}

function runSelection() {
  const editor = $('editor');
  const text = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  if (!text.trim()) {
    toast('Select SQL text to run', true);
    return;
  }
  runQuery(text);
}

function explainQuery() {
  const sql = $('editor').value;
  const statements = splitStatements(sql);
  if (statements.length === 0) {
    toast('Enter a SQL query first', true);
    return;
  }
  const firstQuery = statements.find((s) => statementType(s.sql) === 'query') || statements[0];
  const prefix = (state.mode === 'local' || state.engine === 'sqlite') ? 'EXPLAIN QUERY PLAN ' : 'EXPLAIN ';
  runQuery(prefix + firstQuery.sql);
}

function setFileMenu(open) {
  $('fileMenu').classList.toggle('hidden', !open);
}

function closeMenus() {
  for (const id of ['fileMenu', 'editMenu', 'queryMenu', 'viewMenu', 'databaseMenu', 'toolsMenu', 'helpMenu', 'exportMenu', 'schemaContextMenu']) {
    $(id).classList.add('hidden');
  }
  document.querySelectorAll('.menubar-btn.active').forEach((el) => el.classList.remove('active'));
  closeAutocomplete();
}

function openFindBar() {
  $('findBar').classList.remove('hidden');
  $('findInput').focus();
  $('findInput').select();
  updateFindCount();
}

function closeFindBar() {
  $('findBar').classList.add('hidden');
  $('findCount').textContent = '';
  $('editor').focus();
}

function findMatchPositions(needle, haystack) {
  const positions = [];
  if (!needle) return positions;
  const lowerHay = haystack.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  let idx = 0;
  while ((idx = lowerHay.indexOf(lowerNeedle, idx)) !== -1) {
    positions.push(idx);
    idx += lowerNeedle.length;
  }
  return positions;
}

function updateFindCount() {
  const needle = $('findInput').value;
  const positions = findMatchPositions(needle, $('editor').value);
  state.findIndex = positions.findIndex((p) => p >= $('editor').selectionStart);
  if (state.findIndex === -1 && positions.length > 0) state.findIndex = 0;
  $('findCount').textContent = positions.length
    ? `${state.findIndex + 1} of ${positions.length}`
    : (needle ? 'No matches' : '');
}

function findText(dir = 1) {
  const needle = $('findInput').value;
  const editor = $('editor');
  const positions = findMatchPositions(needle, editor.value);
  if (positions.length === 0) {
    $('findCount').textContent = needle ? 'No matches' : '';
    return;
  }
  const current = editor.selectionEnd;
  let target;
  if (dir > 0) {
    target = positions.find((p) => p >= current);
    if (target === undefined) target = positions[0];
  } else {
    const before = positions.filter((p) => p < editor.selectionStart);
    target = before.length ? before[before.length - 1] : positions[positions.length - 1];
  }
  state.findIndex = positions.indexOf(target);
  editor.focus();
  editor.setSelectionRange(target, target + needle.length);
  editor.scrollTop = Math.max(0, editor.value.slice(0, target).split('\n').length * 22 - editor.clientHeight / 2);
  syncEditorScroll();
  updateCursor();
  updateFindCount();
}

function getAutocompleteItems() {
  const items = [];
  for (const key of KEYWORDS) items.push({ label: key, type: 'keyword' });
  for (const table of state.tables) {
    items.push({ label: table.name, type: 'table' });
    for (const col of table.columns) items.push({ label: col.name, type: 'column' });
  }
  return items;
}

function closeAutocomplete() {
  $('autocompletePopup').classList.add('hidden');
}

function showAutocomplete() {
  const editor = $('editor');
  const popup = $('autocompletePopup');
  const pos = editor.selectionStart;
  const before = editor.value.slice(0, pos);
  const wordMatch = before.match(/[A-Za-z_][A-Za-z0-9_]*$/);
  const prefix = wordMatch ? wordMatch[0] : '';
  const start = wordMatch ? pos - prefix.length : pos;
  const items = getAutocompleteItems()
    .filter((item) => !prefix || item.label.toLowerCase().startsWith(prefix.toLowerCase()))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'table' ? -1 : b.type === 'table' ? 1 : 0;
      return a.label.localeCompare(b.label);
    })
    .slice(0, 60);
  popup.textContent = '';
  if (items.length === 0) {
    closeAutocomplete();
    return;
  }
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    const label = document.createElement('span');
    label.textContent = item.label;
    const type = document.createElement('span');
    type.className = 'ac-type';
    type.textContent = item.type;
    btn.append(label, type);
    btn.addEventListener('click', () => {
      replaceEditorText(item.label, start, pos);
      closeAutocomplete();
    });
    popup.appendChild(btn);
  }
  const rect = editor.getBoundingClientRect();
  const line = before.split('\n').length;
  popup.style.left = `${Math.min(rect.left + 24 + (pos - before.lastIndexOf('\n') - 1) * 7.2, window.innerWidth - 210)}px`;
  popup.style.top = `${Math.min(rect.top + 8 + line * 22 - editor.scrollTop, window.innerHeight - 260)}px`;
  popup.classList.remove('hidden');
}

function showSchemaContext(table, x, y) {
  state.contextTable = table;
  const menu = $('schemaContextMenu');
  menu.style.left = `${Math.min(x, window.innerWidth - 220)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - 180)}px`;
  menu.classList.remove('hidden');
}

function closeSchemaContext() {
  $('schemaContextMenu').classList.add('hidden');
  state.contextTable = null;
}

function loadSnippets() {
  try {
    const saved = JSON.parse(localStorage.getItem('sqlEditor.snippets') || '[]');
    if (Array.isArray(saved)) state.snippets = saved.slice(0, 100);
  } catch { state.snippets = []; }
}

function saveSnippets() {
  try { localStorage.setItem('sqlEditor.snippets', JSON.stringify(state.snippets)); } catch {}
}

function addSnippet() {
  const sql = $('editor').value.trim();
  if (!sql) { toast('Write some SQL first', true); return; }
  const name = window.prompt('Snippet name:', activeTab().title || 'Saved Query');
  if (name === null) return;
  state.snippets.unshift({ id: Date.now(), name: name.trim() || 'Saved Query', sql });
  if (state.snippets.length > 100) state.snippets.pop();
  saveSnippets();
  renderSnippets();
  toast('Query saved to Navigator');
}

function renderSnippets() {
  const list = $('snippetsList');
  list.textContent = '';
  $('snippetCount').textContent = String(state.snippets.length);
  if (state.snippets.length === 0) {
    list.innerHTML = '<div class="nav-list-empty">Click + to save current SQL</div>';
    return;
  }
  for (const item of state.snippets) {
    const row = document.createElement('div');
    row.className = 'nav-list-item';
    const label = document.createElement('span');
    label.className = 'nav-list-label';
    label.textContent = item.name;
    label.title = item.sql.slice(0, 250);
    row.appendChild(label);
    const del = document.createElement('span');
    del.className = 'nav-list-del';
    del.textContent = '×';
    del.title = 'Delete snippet';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      state.snippets = state.snippets.filter((s) => s.id !== item.id);
      saveSnippets();
      renderSnippets();
    });
    row.appendChild(del);
    row.addEventListener('click', () => {
      $('editor').value = item.sql;
      activeTab().sql = item.sql;
      activeTab().dirty = true;
      saveTabs();
      renderTabs();
      renderEditor();
      toast(`Loaded "${item.name}"`);
    });
    list.appendChild(row);
  }
}

function renderNavHistory() {
  const list = $('navHistoryList');
  list.textContent = '';
  $('navHistoryCount').textContent = String(state.history.length);
  if (state.history.length === 0) {
    list.innerHTML = '<div class="nav-list-empty">No queries run yet</div>';
    return;
  }
  for (const entry of state.history.slice(0, 40)) {
    const row = document.createElement('div');
    row.className = 'nav-list-item';
    const label = document.createElement('span');
    label.className = 'nav-list-label';
    label.textContent = `${entry.ok ? '✓' : '✗'} ${entry.sql.split('\n')[0].slice(0, 60)}`;
    label.title = entry.sql.slice(0, 400);
    row.appendChild(label);
    row.addEventListener('click', () => {
      $('editor').value = entry.sql;
      activeTab().sql = entry.sql;
      activeTab().dirty = true;
      saveTabs();
      renderTabs();
      renderEditor();
      toast('Query loaded from history');
    });
    list.appendChild(row);
  }
}

function renderConnectionInfo() {
  const rows = [
    ['Mode', state.mode === 'local' ? 'Standalone' : 'Node.js Server'],
    ['Engine', state.mode === 'local' ? 'SQLite (WASM)' : state.engine.toUpperCase()],
    ['Database', state.mode === 'local' ? state.localDbName : (state.connectionLabel || 'Not connected')],
    ['Tables', String(state.tables.length)],
    ['Status', state.mode === 'local' || state.serverOnline ? 'Online' : 'Offline']
  ];
  $('connectionInfo').innerHTML = rows.map(([k, v]) => `<div class="conn-info-row"><span>${escapeHtml(k)}</span><strong title="${escapeHtml(v)}">${escapeHtml(v)}</strong></div>`).join('');
  $('menubarHint').textContent = state.mode === 'local'
    ? `Offline-first · Standalone SQLite · ${state.localDbName}`
    : `Local server · ${state.engine.toUpperCase()} · ${state.connectionLabel || 'Not connected'}`;
}

function clearResults() {
  const tab = activeTab();
  tab.results = [];
  tab.activeResultSet = 0;
  tab.errors = [];
  tab.errorRange = null;
  tab.sort = null;
  tab.durationMs = null;
  tab.statements = 0;
  $('errorStrip').classList.add('hidden');
  renderErrors();
  renderEditor();
  renderResults();
  toast('Results cleared');
}

function clearHistory() {
  state.history = [];
  renderHistory();
  renderNavHistory();
  toast('History cleared');
}

function bindMenuButton(btnId, menuId) {
  $(btnId).addEventListener('click', (e) => {
    e.stopPropagation();
    const open = $(menuId).classList.contains('hidden');
    closeMenus();
    $(menuId).classList.toggle('hidden', !open);
    if (open) $(btnId).classList.add('active');
  });
}

function bindEvents() {
  const editor = $('editor');
  editor.addEventListener('input', () => {
    const tab = activeTab();
    tab.sql = editor.value;
    if (!tab.dirty) {
      tab.dirty = true;
      renderTabs();
    }
    if (tab.errors.length > 0) {
      tab.errors = [];
      tab.errorRange = null;
      $('errorStrip').classList.add('hidden');
      renderErrors();
    }
    $('highlight').innerHTML = highlightSql(editor.value);
    updateGutter(editor.value);
    updateCursor();
    syncEditorScroll();
    saveTabs();
  });
  editor.addEventListener('scroll', syncEditorScroll);
  editor.addEventListener('click', updateCursor);
  editor.addEventListener('keyup', updateCursor);
  editor.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      runQuery();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentQuery();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'Enter') {
      e.preventDefault();
      runSelection();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      applySqlTransform(formatSql);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === '/') {
      e.preventDefault();
      toggleComment();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFindBar();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      showAutocomplete();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      insertAtCursor('  ');
    }
  });

  $('navDbOpenBtn').addEventListener('click', () => $('dbFileInput').click());
  $('navDbSaveBtn').addEventListener('click', saveLocalDbFile);
  $('copyBtn').addEventListener('click', copyRows);
  $('resultFilter').addEventListener('input', (e) => {
    state.resultFilter = e.target.value;
    renderResults();
  });
  $('findInput').addEventListener('input', updateFindCount);
  $('findInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); findText(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') closeFindBar();
  });
  $('findNextBtn').addEventListener('click', () => findText(1));
  $('findPrevBtn').addEventListener('click', () => findText(-1));
  $('findCloseBtn').addEventListener('click', closeFindBar);
  $('ctxSelectBtn').addEventListener('click', () => {
    const table = state.contextTable;
    closeSchemaContext();
    if (table) insertAtCursor(`SELECT * FROM ${quoteIdentifier(table.name)} LIMIT 100;`);
  });
  $('ctxInsertBtn').addEventListener('click', () => {
    const table = state.contextTable;
    closeSchemaContext();
    if (!table) return;
    const cols = table.columns.filter((c) => !c.pk || table.columns.length === 1).map((c) => quoteIdentifier(c.name)).join(', ');
    const values = table.columns.filter((c) => !c.pk || table.columns.length === 1).map(() => '?').join(', ');
    insertAtCursor(`INSERT INTO ${quoteIdentifier(table.name)} (${cols}) VALUES (${values});`);
  });
  $('ctxCopyNameBtn').addEventListener('click', () => {
    const table = state.contextTable;
    closeSchemaContext();
    if (table) copyText(table.name, `Copied table name "${table.name}"`);
  });
  $('ctxDropBtn').addEventListener('click', () => {
    const table = state.contextTable;
    closeSchemaContext();
    if (!table) return;
    if (!window.confirm(`Drop table "${table.name}"? This cannot be undone.`)) return;
    runQuery(`DROP TABLE ${quoteIdentifier(table.name)};`);
  });
  bindMenuButton('fileMenuBtn', 'fileMenu');
  bindMenuButton('editMenuBtn', 'editMenu');
  bindMenuButton('queryMenuBtn', 'queryMenu');
  bindMenuButton('viewMenuBtn', 'viewMenu');
  bindMenuButton('databaseMenuBtn', 'databaseMenu');
  bindMenuButton('toolsMenuBtn', 'toolsMenu');
  bindMenuButton('helpMenuBtn', 'helpMenu');
  $('exportBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    if ($('exportBtn').disabled) return;
    const open = $('exportMenu').classList.contains('hidden');
    closeMenus();
    $('exportMenu').classList.toggle('hidden', !open);
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-wrap, .context-menu, .autocomplete-popup, .tool-btn')) closeMenus();
  });

  const menuAction = (id, fn) => { const el=$(id); if(!el){ console.warn('Missing menu action target:', id); return; } el.addEventListener('click', () => { closeMenus(); fn(); }); };

  menuAction('newQueryBtn', () => {
    const tab = createTab(`Query ${state.nextTabId}`);
    state.tabs.push(tab);
    switchTab(tab.id);
    editor.focus();
  });
  menuAction('menuCloseTabBtn', () => closeTab(state.activeTabId));
  menuAction('openSqlBtn', () => $('sqlFileInput').click());
  menuAction('saveSqlBtn', () => saveCurrentQuery());
  menuAction('saveAsSqlBtn', () => saveCurrentQuery(true));
  menuAction('menuOpenDbBtn', () => $('dbFileInput').click());
  menuAction('menuSaveDbBtn', saveLocalDbFile);
  menuAction('menuResetDbBtn', resetLocalDb);

  menuAction('editUndoBtn', () => { editor.focus(); document.execCommand('undo'); });
  menuAction('editSelectAllBtn', () => { editor.focus(); editor.select(); });
  menuAction('editFindBtn', openFindBar);
  menuAction('editFormatBtn', () => applySqlTransform(formatSql));
  menuAction('editUpperBtn', () => applySqlTransform(uppercaseKeywords));
  menuAction('editCommentBtn', toggleComment);
  menuAction('editClearBtn', () => {
    $('editor').value = '';
    activeTab().sql = '';
    activeTab().dirty = true;
    renderTabs();
    renderEditor();
    saveTabs();
    editor.focus();
  });

  menuAction('runSelectionBtn', runSelection);
  menuAction('explainBtn', explainQuery);
  menuAction('runAllMenuBtn', runQuery);
  menuAction('queryAutocompleteBtn', showAutocomplete);
  menuAction('queryClearResultsBtn', clearResults);
  menuAction('queryClearHistoryBtn', clearHistory);

  menuAction('viewToggleSidebarBtn', () => $('sidebar').classList.toggle('collapsed'));
  menuAction('viewToggleFindBtn', () => $('findBar').classList.toggle('hidden'));
  menuAction('viewToggleErrorsBtn', () => setView('errors'));
  menuAction('viewToggleMessagesBtn', () => setView('messages'));
  menuAction('viewResetLayoutBtn', () => {
    $('sidebar').classList.remove('collapsed');
    document.querySelector('.editor-panel').style.flex = '';
    document.querySelector('.results-panel').style.flex = '';
    setView('results');
    toast('Panel layout reset');
  });

  menuAction('dbConnectBtn', () => openModal());
  menuAction('dbRefreshBtn', loadSchema);
  menuAction('dbStatusBtn', () => toast(`${state.mode === 'local' ? 'Standalone SQLite' : state.engine.toUpperCase()} · ${state.connectionLabel || state.localDbName} · ${state.tables.length} table(s)`));
  menuAction('dbNewTableBtn', () => insertAtCursor('CREATE TABLE new_table (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  name TEXT NOT NULL\n);\n'));

  menuAction('toolsExportCsvBtn', () => exportResult('csv'));
  menuAction('toolsExportJsonBtn', () => exportResult('json'));
  menuAction('toolsExportSqlBtn', () => exportResult('sql'));
  menuAction('toolsCopyRowsBtn', copyRows);
  menuAction('menuExportCsvBtn', () => exportResult('csv'));
  menuAction('toolsAddSnippetBtn', addSnippet);

  menuAction('helpGuideBtn', () => showGuide(true));
  menuAction('helpShortcutsBtn', () => { showGuide(true); toast('Shortcuts are listed in README.md'); });
  menuAction('helpAboutBtn', () => toast('Offline SQL Editor · offline-first SQL workbench · standalone SQLite + optional Node.js server'));

  $('exportCsvBtn').addEventListener('click', () => { closeMenus(); exportResult('csv'); });
  $('exportJsonBtn').addEventListener('click', () => { closeMenus(); exportResult('json'); });
  $('exportSqlBtn').addEventListener('click', () => { closeMenus(); exportResult('sql'); });

  $('tbNewBtn').addEventListener('click', () => {
    const tab = createTab(`Query ${state.nextTabId}`);
    state.tabs.push(tab);
    switchTab(tab.id);
    editor.focus();
  });
  $('tbOpenBtn').addEventListener('click', () => $('sqlFileInput').click());
  $('tbSaveBtn').addEventListener('click', () => saveCurrentQuery());
  $('tbSaveAsBtn').addEventListener('click', () => saveCurrentQuery(true));
  $('tbRunBtn').addEventListener('click', runQuery);
  $('tbRunSelBtn').addEventListener('click', runSelection);
  $('tbExplainBtn').addEventListener('click', explainQuery);
  $('tbStopBtn').addEventListener('click', () => {
    if (state.running) {
      state.running = false;
      $('tbRunBtn').disabled = false;
      $('tbRunSelBtn').disabled = false;
      toast('Execution stopped');
    } else {
      toast('No query is running');
    }
  });
  $('tbFormatBtn').addEventListener('click', () => applySqlTransform(formatSql));
  $('tbUpperBtn').addEventListener('click', () => applySqlTransform(uppercaseKeywords));
  $('tbCommentBtn').addEventListener('click', toggleComment);
  $('tbFindBtn').addEventListener('click', openFindBar);
  $('tbAutoBtn').addEventListener('click', showAutocomplete);
  $('tbExportBtn').addEventListener('click', () => {
    const open = $('exportMenu').classList.contains('hidden');
    closeMenus();
    $('exportMenu').classList.toggle('hidden', !open);
  });
  $('tbCopyBtn').addEventListener('click', copyRows);
  $('tbGuideBtn').addEventListener('click', () => showGuide(true));

  document.querySelectorAll('[data-nav-toggle]').forEach((head) => {
    head.addEventListener('click', () => {
      $(head.dataset.navToggle).parentElement.classList.toggle('collapsed');
      head.querySelector('.nav-caret').textContent = $(head.dataset.navToggle).parentElement.classList.contains('collapsed') ? '▸' : '▾';
    });
  });
  $('addSnippetBtn').addEventListener('click', (e) => { e.stopPropagation(); addSnippet(); });
  $('sqlFileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) openSqlFile(file);
    e.target.value = '';
  });
  $('saveConfirmBtn').addEventListener('click', performSave);
  $('saveCancelBtn').addEventListener('click', closeSaveDialog);
  $('closeSaveBtn').addEventListener('click', closeSaveDialog);
  $('saveDontBtn').addEventListener('click', () => {
    const callback = state.saveCallback;
    closeSaveDialog();
    if (callback) callback();
  });
  $('saveOverlay').addEventListener('click', (e) => {
    if (e.target === $('saveOverlay')) closeSaveDialog();
  });
  $('saveFileName').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      performSave();
    }
  });
  window.addEventListener('beforeunload', (e) => {
    if (state.tabs.some((t) => t.dirty)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  $('refreshSchemaBtn').addEventListener('click', loadSchema);
  $('schemaSearch').addEventListener('input', renderSchema);
  $('toggleSidebarBtn').addEventListener('click', () => $('sidebar').classList.toggle('collapsed'));
  $('guideBtn').addEventListener('click', () => showGuide(true));
  $('closeGuideBtn').addEventListener('click', () => showGuide(false));
  $('guideOverlay').addEventListener('click', (e) => {
    if (e.target === $('guideOverlay')) showGuide(false);
  });
  $('guideSearch').addEventListener('input', (e) => {
    guideFilter = e.target.value;
    renderGuideNav();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveCurrentQuery();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
      e.preventDefault();
      $('sqlFileInput').click();
      return;
    }
    if (e.key === 'Escape') {
      if (!$('saveOverlay').classList.contains('hidden')) closeSaveDialog();
      else if (!$('guideOverlay').classList.contains('hidden')) showGuide(false);
      else if (!$('modalOverlay').classList.contains('hidden')) closeModal();
      else if (!$('findBar').classList.contains('hidden')) closeFindBar();
      else closeMenus();
      return;
    }
    if (!$('autocompletePopup').classList.contains('hidden') && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      const first = $('autocompletePopup').querySelector('button');
      if (first) { e.preventDefault(); first.click(); }
    }
  });

  document.querySelectorAll('.result-tab').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });

  $('connectionBtn').addEventListener('click', () => openModal());
  $('closeModalBtn').addEventListener('click', closeModal);
  $('cancelModalBtn').addEventListener('click', closeModal);
  $('modalOverlay').addEventListener('click', (e) => {
    if (e.target === $('modalOverlay')) closeModal();
  });
  $('engine').addEventListener('change', syncEngineFields);
  $('modeLocalBtn').addEventListener('click', () => switchMode('local'));
  $('modeServerBtn').addEventListener('click', () => switchMode('server'));
  $('openDbBtn').addEventListener('click', () => $('dbFileInput').click());
  $('saveDbBtn').addEventListener('click', saveLocalDbFile);
  $('resetDbBtn').addEventListener('click', resetLocalDb);
  $('dbFileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) openLocalDbFile(file);
    e.target.value = '';
  });
  $('connectionForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.mode === 'local') {
      closeModal();
      return;
    }
    const err = $('connectionError');
    err.classList.add('hidden');
    const payload = connectionPayload();
    const btn = $('connectSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Connecting...';
    try {
      const status = await api('/api/status');
      state.serverEngines = status.engines || state.serverEngines;
      setStatus(true, '');
      const info = await api('/api/connect', { method: 'POST', body: JSON.stringify(payload) });
      setStatus(true, `${info.engine.toUpperCase()} · ${info.label}`);
      await loadSchema();
      closeModal();
      toast(`Connected to ${info.label}`);
    } catch (error) {
      err.textContent = error.message;
      err.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Connect';
    }
  });

  const splitter = $('splitter');
  const editorPanel = document.querySelector('.editor-panel');
  const resultsPanel = document.querySelector('.results-panel');
  let dragging = false;
  splitter.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    splitter.classList.add('dragging');
    document.body.style.cursor = 'row-resize';
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const rect = editorPanel.parentElement.getBoundingClientRect();
    const height = Math.max(120, Math.min(rect.height - 140, e.clientY - rect.top));
    editorPanel.style.flex = `0 0 ${height}px`;
    resultsPanel.style.flex = '1 1 auto';
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    splitter.classList.remove('dragging');
    document.body.style.cursor = '';
  });
  splitter.addEventListener('dblclick', () => {
    editorPanel.style.flex = '';
    resultsPanel.style.flex = '';
  });
}

let guideActiveId = null;
let guideFilter = '';

function matchesGuideSection(section, query) {
  const text = [section.title, section.intro, ...section.blocks.map((b) => JSON.stringify(b))].join(' ').toLowerCase();
  return text.includes(query);
}

function renderGuideNav() {
  const nav = $('guideNav');
  nav.textContent = '';
  const sections = window.SQL_GUIDE || [];
  const query = guideFilter.trim().toLowerCase();
  const matched = sections.filter((s) => !query || matchesGuideSection(s, query));
  let lastGroup = '';
  for (const section of matched) {
    if (section.group !== lastGroup) {
      lastGroup = section.group;
      const group = document.createElement('div');
      group.className = 'guide-nav-group';
      group.textContent = lastGroup;
      nav.appendChild(group);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'guide-nav-item' + (section.id === guideActiveId ? ' active' : '');
    btn.dataset.id = section.id;
    btn.textContent = section.title;
    btn.addEventListener('click', () => showGuideSection(section.id));
    nav.appendChild(btn);
  }
  $('guideSectionCount').textContent = `${matched.length} topic${matched.length === 1 ? '' : 's'}`;
  if (matched.length === 0) {
    $('guideContent').innerHTML = '<div class="empty-state">No guide topics match your search</div>';
  } else if (!matched.some((s) => s.id === guideActiveId)) {
    showGuideSection(matched[0].id);
  }
}

function renderGuideBlock(block) {
  const wrap = document.createElement('div');
  wrap.className = 'guide-block';
  if (block.type === 'p') {
    const p = document.createElement('p');
    p.textContent = block.text;
    wrap.appendChild(p);
  } else if (block.type === 'list') {
    const ul = document.createElement('ul');
    for (const item of block.items) {
      const li = document.createElement('li');
      li.textContent = item;
      ul.appendChild(li);
    }
    wrap.appendChild(ul);
  } else if (block.type === 'note') {
    const note = document.createElement('div');
    note.className = 'guide-note';
    note.textContent = block.text;
    wrap.appendChild(note);
  } else if (block.type === 'table') {
    const table = document.createElement('table');
    table.className = 'guide-table';
    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const header of block.headers) {
      const th = document.createElement('th');
      th.textContent = header;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    for (const row of block.rows) {
      const tr = document.createElement('tr');
      for (const cell of row) {
        const td = document.createElement('td');
        td.textContent = cell;
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
  } else if (block.type === 'code') {
    const box = document.createElement('div');
    box.className = 'guide-code';
    const head = document.createElement('div');
    head.className = 'guide-code-head';
    const label = document.createElement('span');
    label.textContent = block.title || 'Example';
    const insert = document.createElement('button');
    insert.type = 'button';
    insert.textContent = 'Insert';
    insert.addEventListener('click', () => {
      $('editor').value = block.sql;
      activeTab().sql = block.sql;
      activeTab().dirty = true;
      saveTabs();
      renderTabs();
      renderEditor();
      showGuide(false);
      toast('Example loaded into editor');
      $('editor').focus();
    });
    head.append(label, insert);
    const pre = document.createElement('pre');
    pre.innerHTML = highlightSql(block.sql).replace(/\n $/, '');
    box.append(head, pre);
    wrap.appendChild(box);
  }
  return wrap;
}

function showGuideSection(id) {
  const section = (window.SQL_GUIDE || []).find((s) => s.id === id);
  if (!section) return;
  guideActiveId = id;
  document.querySelectorAll('.guide-nav-item').forEach((el) => {
    el.classList.toggle('active', el.dataset.id === id);
  });
  const content = $('guideContent');
  content.textContent = '';
  content.scrollTop = 0;
  const sec = document.createElement('div');
  sec.className = 'guide-section';
  const title = document.createElement('h3');
  title.textContent = section.title;
  const intro = document.createElement('p');
  intro.className = 'guide-intro';
  intro.textContent = section.intro;
  sec.append(title, intro);
  for (const block of section.blocks) sec.appendChild(renderGuideBlock(block));
  content.appendChild(sec);
  const active = document.querySelector('.guide-nav-item.active');
  if (active) active.scrollIntoView({ block: 'nearest' });
}

function showGuide(open) {
  $('guideOverlay').classList.toggle('hidden', !open);
  if (open) {
    guideFilter = '';
    $('guideSearch').value = '';
    renderGuideNav();
    $('guideSearch').focus();
  }
}

loadSavedTabs();
loadSnippets();
bindEvents();
renderTabs();
renderEditor();
renderResults();
renderMessages();
renderErrors();
renderHistory();
renderNavHistory();
renderSnippets();
renderSchema();
setView('results');
bootstrap();
