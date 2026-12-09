import { getMobileBridge } from '../mobileTypes';
import {
  DEFAULT_STUDIO_SETTINGS,
  inferLanguageFromPath,
  type CodingStudioPersistedState,
  type ProjectTemplateId,
  type StudioNode,
  type StudioProject,
  type TermuxSession,
} from './types';

const CODING_STORAGE_KEY = 'darkmask.coding.studio.v1';

export function makeNodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `node_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Reject path traversal, leading slashes, Windows drive prefixes and empty segments. */
export function normalizeVirtualPath(rawPath: string): string {
  const cleaned = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .trim();
  if (!cleaned) return '';
  if (/^[a-zA-Z]:/.test(cleaned)) {
    throw new Error('Drive letters are not allowed in project paths.');
  }
  const parts = cleaned.split('/').filter(Boolean);
  if (!parts.length) return '';
  for (const part of parts) {
    if (part === '.' || part === '..' || /[\0<>:"|?*]/.test(part)) {
      throw new Error(`Invalid path segment "${part}".`);
    }
  }
  return parts.join('/');
}

export function getParentPath(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx > 0 ? path.slice(0, idx) : '';
}

export function getBaseName(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export function createStarterProject(
  template: ProjectTemplateId = 'web-app',
  customName?: string,
): StudioProject {
  const now = Date.now();
  const id = makeNodeId();
  if (template === 'portfolio-site') {
    const title = customName?.trim() || 'Personal Studio Website';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['index.html', 'styles.css', 'app.js', 'package.json'],
      activePath: 'index.html',
      nodes: [
        {
          id: makeNodeId(),
          name: 'index.html',
          path: 'index.html',
          kind: 'file',
          language: 'html',
          updatedAt: now,
          content: [
            '<!DOCTYPE html>',
            '<html lang="en">',
            '<head>',
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            `  <title>${title} — Personal Portfolio</title>`,
            '  <link rel="stylesheet" href="styles.css" />',
            '</head>',
            '<body>',
            '  <header class="topbar">',
            `    <a class="brand" href="#top">${title}</a>`,
            '    <nav class="nav">',
            '      <a href="#work">Work</a>',
            '      <a href="#services">Services</a>',
            '      <a href="#contact">Contact</a>',
            '    </nav>',
            '  </header>',
            '  <main id="top" class="wrap">',
            '    <section class="hero">',
            '      <p class="eyebrow">FULL-STACK CREATOR &amp; ENGINEER</p>',
            '      <h1>Designing crisp software and high-craft digital products.</h1>',
            '      <p class="lead">Fast interfaces, resilient architecture, and real interactive tools built inside DARK MASK AI Developer Office.</p>',
            '      <div class="hero-actions">',
            '        <a class="btn primary" href="#work">Explore Projects</a>',
            '        <a class="btn ghost" href="#contact">Start a Conversation</a>',
            '      </div>',
            '    </section>',
            '    <section id="work" class="section">',
            '      <div class="section-head">',
            '        <h2>Selected Work</h2>',
            '        <div class="filters" role="tablist">',
            '          <button type="button" class="filter active" data-filter="all">All</button>',
            '          <button type="button" class="filter" data-filter="web">Web</button>',
            '          <button type="button" class="filter" data-filter="mobile">Mobile</button>',
            '        </div>',
            '      </div>',
            '      <div class="grid" id="project-grid">',
            '        <article class="card" data-category="web">',
            '          <h3>Commerce Engine</h3>',
            '          <p>Edge-cached storefront with instant search and optimistic cart updates.</p>',
            '        </article>',
            '        <article class="card" data-category="mobile">',
            '          <h3>Voice Workspace App</h3>',
            '          <p>Duplex low-latency audio studio with live code execution and previews.</p>',
            '        </article>',
            '        <article class="card" data-category="web">',
            '          <h3>Analytics Telemetry Console</h3>',
            '          <p>Dense multi-metric dashboard built with responsive grid tables.</p>',
            '        </article>',
            '      </div>',
            '    </section>',
            '    <section id="services" class="section">',
            '      <h2>Core Capabilities</h2>',
            '      <div class="grid">',
            '        <div class="card"><h3>Web Engineering</h3><p>React, TypeScript, HTML5, CSS Grid, and Node APIs.</p></div>',
            '        <div class="card"><h3>Mobile &amp; Android</h3><p>Hybrid native bridges, speech interfaces, and offline storage.</p></div>',
            '        <div class="card"><h3>Performance Audits</h3><p>Sub-second page loads, bundle trimming, and accessibility.</p></div>',
            '      </div>',
            '    </section>',
            '    <section id="contact" class="section">',
            '      <h2>Quick Contact</h2>',
            '      <form id="contact-form" class="contact-form">',
            '        <input type="text" id="sender-name" placeholder="Your name" required />',
            '        <input type="email" id="sender-email" placeholder="Email address" required />',
            '        <textarea id="sender-msg" rows="3" placeholder="Tell me about your project..." required></textarea>',
            '        <button type="submit" class="btn primary">Send Message</button>',
            '        <p id="form-status" class="status"></p>',
            '      </form>',
            '    </section>',
            '  </main>',
            '  <script src="app.js"></script>',
            '</body>',
            '</html>',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'styles.css',
          path: 'styles.css',
          kind: 'file',
          language: 'css',
          updatedAt: now,
          content: [
            ':root { --bg: #080b12; --surface: #111726; --border: rgba(255,255,255,0.1); --text: #f1f5f9; --muted: #94a3b8; --accent: #38bdf8; }',
            '* { box-sizing: border-box; margin: 0; padding: 0; }',
            'body { background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; line-height: 1.5; }',
            '.topbar { position: sticky; top: 0; display: flex; justify-content: space-between; align-items: center; padding: 14px 20px; background: rgba(8,11,18,0.92); backdrop-filter: blur(10px); border-bottom: 1px solid var(--border); }',
            '.brand { color: var(--text); text-decoration: none; font-weight: 700; letter-spacing: 0.04em; }',
            '.nav { display: flex; gap: 16px; }',
            '.nav a { color: var(--muted); text-decoration: none; font-size: 14px; }',
            '.nav a:hover { color: var(--text); }',
            '.wrap { max-width: 960px; margin: 0 auto; padding: 36px 20px 64px; }',
            '.hero { padding: 32px 0 44px; border-bottom: 1px solid var(--border); }',
            '.eyebrow { font-size: 11px; letter-spacing: 0.14em; color: var(--accent); font-weight: 700; }',
            'h1 { font-size: clamp(28px, 5vw, 44px); line-height: 1.12; margin-top: 10px; max-width: 18ch; }',
            '.lead { color: var(--muted); margin-top: 14px; max-width: 56ch; }',
            '.hero-actions { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 22px; }',
            '.btn { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 8px 16px; border-radius: 8px; text-decoration: none; font-size: 14px; font-weight: 600; cursor: pointer; border: 1px solid var(--border); }',
            '.btn.primary { background: var(--accent); color: #06101d; border-color: var(--accent); }',
            '.btn.ghost { background: transparent; color: var(--text); }',
            '.section { margin-top: 40px; }',
            '.section-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; }',
            'h2 { font-size: 20px; margin-bottom: 14px; }',
            '.section-head h2 { margin-bottom: 0; }',
            '.filters { display: flex; gap: 6px; }',
            '.filter { background: var(--surface); color: var(--muted); border: 1px solid var(--border); padding: 6px 12px; border-radius: 6px; cursor: pointer; font-size: 12px; }',
            '.filter.active { color: #06101d; background: var(--accent); border-color: var(--accent); font-weight: 600; }',
            '.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }',
            '.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 18px; }',
            '.card h3 { font-size: 16px; margin-bottom: 6px; }',
            '.card p { font-size: 13px; color: var(--muted); }',
            '.contact-form { display: grid; gap: 10px; max-width: 460px; }',
            '.contact-form input, .contact-form textarea { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; color: var(--text); font: inherit; }',
            '.status { font-size: 13px; color: var(--accent); min-height: 20px; }',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.js',
          path: 'app.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'document.querySelectorAll(".filter").forEach((btn) => {',
            '  btn.addEventListener("click", () => {',
            '    document.querySelectorAll(".filter").forEach((b) => b.classList.remove("active"));',
            '    btn.classList.add("active");',
            '    const cat = btn.dataset.filter || "all";',
            '    document.querySelectorAll("#project-grid .card").forEach((card) => {',
            '      const match = cat === "all" || card.getAttribute("data-category") === cat;',
            '      card.style.display = match ? "block" : "none";',
            '    });',
            '  });',
            '});',
            'document.getElementById("contact-form")?.addEventListener("submit", (e) => {',
            '  e.preventDefault();',
            '  const name = document.getElementById("sender-name").value.trim();',
            '  const status = document.getElementById("form-status");',
            '  if (status) status.textContent = `Thanks, ${name || "friend"}! Message captured locally.`;',
            '  console.log("Contact form submitted by:", name);',
            '});',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'package.json',
          path: 'package.json',
          kind: 'file',
          language: 'json',
          updatedAt: now,
          content: JSON.stringify(
            {
              name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'personal-site',
              version: '1.0.0',
              private: true,
              scripts: {
                build: 'darkmask build',
                check: 'darkmask check',
              },
              dependencies: {},
            },
            null,
            2,
          ),
        },
        {
          id: makeNodeId(),
          name: 'app.test.js',
          path: 'app.test.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'assert.ok(true, "Portfolio script initialized cleanly");',
          ].join('\n'),
        },
      ],
    };
  }
  if (template === 'admin-dashboard') {
    const title = customName?.trim() || 'Cyber Admin Console';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['index.html', 'styles.css', 'app.js', 'schema.sql', 'package.json'],
      activePath: 'index.html',
      nodes: [
        {
          id: makeNodeId(),
          name: 'index.html',
          path: 'index.html',
          kind: 'file',
          language: 'html',
          updatedAt: now,
          content: [
            '<!DOCTYPE html>',
            '<html lang="en">',
            '<head>',
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            `  <title>${title}</title>`,
            '  <link rel="stylesheet" href="styles.css" />',
            '</head>',
            '<body>',
            '  <div class="shell">',
            '    <aside class="sidebar">',
            `      <div class="brand">${title}</div>`,
            '      <nav class="nav">',
            '        <button type="button" class="nav-btn active" data-view="overview">Overview</button>',
            '        <button type="button" class="nav-btn" data-view="users">Users &amp; Roles</button>',
            '        <button type="button" class="nav-btn" data-view="orders">Activity Table</button>',
            '      </nav>',
            '    </aside>',
            '    <main class="main">',
            '      <header class="topbar">',
            '        <h1>Control Center</h1>',
            '        <div class="controls">',
            '          <input id="search-input" type="search" placeholder="Filter records..." />',
            '          <button type="button" id="add-record-btn" class="btn-primary">+ Add Entry</button>',
            '        </div>',
            '      </header>',
            '      <section class="kpi-grid">',
            '        <div class="kpi"><span class="k-label">Total Accounts</span><strong id="kpi-total">0</strong></div>',
            '        <div class="kpi"><span class="k-label">Active Access</span><strong id="kpi-active">0</strong></div>',
            '        <div class="kpi"><span class="k-label">Admins</span><strong id="kpi-admins">0</strong></div>',
            '      </section>',
            '      <section class="panel">',
            '        <table>',
            '          <thead><tr><th>Name</th><th>Role</th><th>Status</th><th>Action</th></tr></thead>',
            '          <tbody id="records-body"></tbody>',
            '        </table>',
            '      </section>',
            '    </main>',
            '  </div>',
            '  <script src="app.js"></script>',
            '</body>',
            '</html>',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'styles.css',
          path: 'styles.css',
          kind: 'file',
          language: 'css',
          updatedAt: now,
          content: [
            ':root { --bg: #050814; --surface: #0b1222; --border: rgba(34,211,238,0.18); --text: #f1f5f9; --muted: #94a3b8; --cyan: #22d3ee; }',
            '* { box-sizing: border-box; margin: 0; padding: 0; }',
            'body { background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, sans-serif; }',
            '.shell { display: grid; grid-template-columns: 220px 1fr; min-height: 100vh; }',
            '@media (max-width: 720px) { .shell { grid-template-columns: 1fr; } }',
            '.sidebar { border-right: 1px solid var(--border); background: #040711; padding: 18px; display: flex; flex-direction: column; gap: 18px; }',
            '.brand { font-weight: 700; color: var(--cyan); font-size: 14px; letter-spacing: 0.06em; }',
            '.nav { display: flex; flex-direction: column; gap: 6px; }',
            '.nav-btn { text-align: left; background: transparent; color: var(--muted); border: 1px solid transparent; padding: 9px 12px; border-radius: 8px; cursor: pointer; font: inherit; font-size: 13px; }',
            '.nav-btn.active, .nav-btn:hover { color: var(--text); border-color: var(--border); background: rgba(34,211,238,0.08); }',
            '.main { padding: 20px; display: flex; flex-direction: column; gap: 18px; }',
            '.topbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }',
            '.topbar h1 { font-size: 20px; }',
            '.controls { display: flex; gap: 8px; flex-wrap: wrap; }',
            'input[type="search"] { background: var(--surface); border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 8px 12px; outline: none; }',
            '.btn-primary { background: var(--cyan); color: #04101f; border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 700; cursor: pointer; }',
            '.kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }',
            '.kpi { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 4px; }',
            '.k-label { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }',
            '.kpi strong { font-size: 24px; font-variant-numeric: tabular-nums; color: var(--cyan); }',
            '.panel { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow-x: auto; }',
            'table { width: 100%; border-collapse: collapse; font-size: 13px; }',
            'th, td { text-align: left; padding: 11px 14px; border-bottom: 1px solid rgba(255,255,255,0.06); }',
            'th { font-size: 11px; text-transform: uppercase; color: var(--muted); }',
            '.toggle-btn { background: rgba(34,211,238,0.12); color: var(--cyan); border: 1px solid var(--border); border-radius: 6px; padding: 4px 10px; cursor: pointer; font-size: 12px; }',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.js',
          path: 'app.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'const records = [',
            '  { id: 1, name: "Aarav Verma", role: "Admin", active: true },',
            '  { id: 2, name: "Priya Sen", role: "Operator", active: true },',
            '  { id: 3, name: "Kabir Khan", role: "Auditor", active: false },',
            '];',
            'let query = "";',
            'function render() {',
            '  const filtered = records.filter((r) => r.name.toLowerCase().includes(query) || r.role.toLowerCase().includes(query));',
            '  document.getElementById("kpi-total").textContent = String(records.length);',
            '  document.getElementById("kpi-active").textContent = String(records.filter((r) => r.active).length);',
            '  document.getElementById("kpi-admins").textContent = String(records.filter((r) => r.role === "Admin").length);',
            '  const body = document.getElementById("records-body");',
            '  body.innerHTML = filtered.map((r) => `<tr><td>${r.name}</td><td>${r.role}</td><td>${r.active ? "Active" : "Suspended"}</td><td><button class="toggle-btn" data-id="${r.id}">Toggle</button></td></tr>`).join("");',
            '}',
            'document.getElementById("search-input").addEventListener("input", (e) => { query = e.target.value.trim().toLowerCase(); render(); });',
            'document.getElementById("add-record-btn").addEventListener("click", () => {',
            '  records.unshift({ id: Date.now(), name: `Operator ${records.length + 1}`, role: "Operator", active: true });',
            '  render();',
            '});',
            'document.getElementById("records-body").addEventListener("click", (e) => {',
            '  const btn = e.target.closest(".toggle-btn");',
            '  if (!btn) return;',
            '  const row = records.find((r) => String(r.id) === btn.dataset.id);',
            '  if (row) { row.active = !row.active; render(); }',
            '});',
            'document.querySelectorAll(".nav-btn").forEach((btn) => btn.addEventListener("click", () => {',
            '  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));',
            '  btn.classList.add("active");',
            '}));',
            'render();',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'schema.sql',
          path: 'schema.sql',
          kind: 'file',
          language: 'sql',
          updatedAt: now,
          content: [
            '-- PostgreSQL / SQLite schema for Admin Console',
            'CREATE TABLE IF NOT EXISTS admin_accounts (',
            '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
            '  full_name TEXT NOT NULL,',
            '  role TEXT NOT NULL CHECK(role IN (\'Admin\', \'Operator\', \'Auditor\')),',
            '  is_active INTEGER NOT NULL DEFAULT 1,',
            '  created_at DATETIME DEFAULT CURRENT_TIMESTAMP',
            ');',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'package.json',
          path: 'package.json',
          kind: 'file',
          language: 'json',
          updatedAt: now,
          content: JSON.stringify(
            {
              name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cyber-admin',
              version: '1.0.0',
              private: true,
              scripts: { build: 'darkmask build', check: 'darkmask check' },
              dependencies: {},
            },
            null,
            2,
          ),
        },
        {
          id: makeNodeId(),
          name: 'app.test.js',
          path: 'app.test.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'assert.ok(Array.isArray(records) && records.length >= 3, "Seeded admin records exist");',
            'assert.ok(records.some((r) => r.role === "Admin"), "At least one Admin account exists");',
          ].join('\n'),
        },
      ],
    };
  }
  if (template === 'management-system') {
    const title = customName?.trim() || 'Inventory & Task Manager';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['index.html', 'styles.css', 'app.js', 'schema.sql', 'package.json'],
      activePath: 'index.html',
      nodes: [
        {
          id: makeNodeId(),
          name: 'index.html',
          path: 'index.html',
          kind: 'file',
          language: 'html',
          updatedAt: now,
          content: [
            '<!DOCTYPE html>',
            '<html lang="en">',
            '<head>',
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            `  <title>${title}</title>`,
            '  <link rel="stylesheet" href="styles.css" />',
            '</head>',
            '<body>',
            '  <main class="wrap">',
            `    <header class="head"><h1>${title}</h1><span id="summary-count">0 items</span></header>`,
            '    <form id="item-form" class="add-row">',
            '      <input id="item-name" type="text" placeholder="Item or task title..." required />',
            '      <input id="item-qty" type="number" min="1" value="1" required />',
            '      <select id="item-status"><option value="Pending">Pending</option><option value="In Progress">In Progress</option><option value="Completed">Completed</option></select>',
            '      <button type="submit">Add Item</button>',
            '    </form>',
            '    <section class="list" id="item-list"></section>',
            '  </main>',
            '  <script src="app.js"></script>',
            '</body>',
            '</html>',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'styles.css',
          path: 'styles.css',
          kind: 'file',
          language: 'css',
          updatedAt: now,
          content: [
            ':root { --bg: #040812; --card: #0c1426; --border: rgba(56,189,248,0.22); --text: #f8fafc; --muted: #94a3b8; --accent: #38bdf8; }',
            '* { box-sizing: border-box; margin: 0; padding: 0; }',
            'body { background: var(--bg); color: var(--text); font-family: system-ui, sans-serif; padding: 20px; }',
            '.wrap { max-width: 780px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }',
            '.head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid var(--border); padding-bottom: 12px; }',
            '.head span { color: var(--accent); font-size: 13px; font-weight: 600; }',
            '.add-row { display: grid; grid-template-columns: 1fr 84px 136px auto; gap: 8px; }',
            '@media (max-width: 640px) { .add-row { grid-template-columns: 1fr; } }',
            'input, select { background: var(--card); border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 9px 11px; font: inherit; }',
            'button { background: var(--accent); color: #051324; border: 0; border-radius: 8px; padding: 9px 16px; font-weight: 700; cursor: pointer; }',
            '.list { display: flex; flex-direction: column; gap: 8px; }',
            '.row { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; }',
            '.meta { font-size: 12px; color: var(--muted); }',
            '.del { background: rgba(244,63,94,0.18); color: #fda4af; border: 1px solid rgba(244,63,94,0.35); padding: 6px 10px; font-size: 12px; }',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.js',
          path: 'app.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'const KEY = "darkmask_mgmt_items";',
            'let items = JSON.parse(localStorage.getItem(KEY) || "null") || [',
            '  { id: 1, name: "Deploy Edge Gateway", qty: 2, status: "In Progress" },',
            '  { id: 2, name: "Verify SQL Migrations", qty: 1, status: "Pending" },',
            '];',
            'function saveAndRender() {',
            '  localStorage.setItem(KEY, JSON.stringify(items));',
            '  document.getElementById("summary-count").textContent = `${items.length} items`;',
            '  document.getElementById("item-list").innerHTML = items.map((it) => `<div class="row"><div><strong>${it.name}</strong><div class="meta">Qty: ${it.qty} · ${it.status}</div></div><button class="del" data-id="${it.id}">Remove</button></div>`).join("");',
            '}',
            'document.getElementById("item-form").addEventListener("submit", (e) => {',
            '  e.preventDefault();',
            '  const name = document.getElementById("item-name").value.trim();',
            '  const qty = Number(document.getElementById("item-qty").value) || 1;',
            '  const status = document.getElementById("item-status").value;',
            '  if (!name) return;',
            '  items.unshift({ id: Date.now(), name, qty, status });',
            '  e.target.reset();',
            '  saveAndRender();',
            '});',
            'document.getElementById("item-list").addEventListener("click", (e) => {',
            '  const btn = e.target.closest(".del");',
            '  if (!btn) return;',
            '  items = items.filter((it) => String(it.id) !== btn.dataset.id);',
            '  saveAndRender();',
            '});',
            'saveAndRender();',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'schema.sql',
          path: 'schema.sql',
          kind: 'file',
          language: 'sql',
          updatedAt: now,
          content: [
            'CREATE TABLE IF NOT EXISTS inventory_items (',
            '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
            '  title TEXT NOT NULL,',
            '  quantity INTEGER NOT NULL DEFAULT 1,',
            '  status TEXT NOT NULL DEFAULT \'Pending\',',
            '  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP',
            ');',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'package.json',
          path: 'package.json',
          kind: 'file',
          language: 'json',
          updatedAt: now,
          content: JSON.stringify(
            {
              name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'management-system',
              version: '1.0.0',
              private: true,
              scripts: { build: 'darkmask build', check: 'darkmask check' },
              dependencies: {},
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  if (template === 'login-system') {
    const title = customName?.trim() || 'Cyber Auth Portal';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['index.html', 'styles.css', 'app.js', 'schema.sql', 'package.json'],
      activePath: 'index.html',
      nodes: [
        {
          id: makeNodeId(),
          name: 'index.html',
          path: 'index.html',
          kind: 'file',
          language: 'html',
          updatedAt: now,
          content: [
            '<!DOCTYPE html>',
            '<html lang="en">',
            '<head>',
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            `  <title>${title}</title>`,
            '  <link rel="stylesheet" href="styles.css" />',
            '</head>',
            '<body>',
            '  <main class="auth-stage">',
            '    <section class="auth-card">',
            '      <div class="tabs">',
            '        <button type="button" class="tab active" data-mode="login">Sign In</button>',
            '        <button type="button" class="tab" data-mode="register">Create Account</button>',
            '      </div>',
            `      <h1 id="auth-title">${title}</h1>`,
            '      <form id="auth-form" class="form">',
            '        <label id="name-wrap" class="hidden">Full Name<input id="full-name" type="text" placeholder="SK Sefa" /></label>',
            '        <label>Email Address<input id="email" type="email" required placeholder="dev@example.com" /></label>',
            '        <label>Password<input id="password" type="password" required minlength="6" placeholder="Min 6 characters" /></label>',
            '        <button type="submit" id="submit-btn" class="submit">Sign In</button>',
            '        <p id="auth-feedback" class="feedback" role="status"></p>',
            '      </form>',
            '    </section>',
            '  </main>',
            '  <script src="app.js"></script>',
            '</body>',
            '</html>',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'styles.css',
          path: 'styles.css',
          kind: 'file',
          language: 'css',
          updatedAt: now,
          content: [
            ':root { --bg: #030712; --card: #0b1120; --border: rgba(34,211,238,0.25); --text: #f8fafc; --cyan: #22d3ee; }',
            '* { box-sizing: border-box; margin: 0; padding: 0; }',
            'body { min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--text); font-family: system-ui, sans-serif; padding: 20px; }',
            '.auth-card { width: min(100%, 400px); background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 22px; display: flex; flex-direction: column; gap: 14px; }',
            '.tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }',
            '.tab { padding: 8px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); background: transparent; color: #94a3b8; font-weight: 600; cursor: pointer; }',
            '.tab.active { background: rgba(34,211,238,0.16); border-color: var(--cyan); color: var(--cyan); }',
            'h1 { font-size: 20px; }',
            '.form { display: flex; flex-direction: column; gap: 11px; }',
            'label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: #cbd5e1; }',
            'input { background: #050914; border: 1px solid rgba(255,255,255,0.14); color: var(--text); border-radius: 8px; padding: 10px 12px; font: inherit; outline: none; }',
            'input:focus { border-color: var(--cyan); }',
            '.hidden { display: none; }',
            '.submit { margin-top: 4px; background: var(--cyan); color: #051324; border: 0; border-radius: 8px; padding: 10px; font-weight: 700; cursor: pointer; }',
            '.feedback { font-size: 12px; min-height: 18px; color: #34d399; }',
            '.feedback.err { color: #fb7185; }',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.js',
          path: 'app.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'let mode = "login";',
            'const STORE_KEY = "darkmask_demo_users";',
            'async function hashPassword(pw) {',
            '  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pw));',
            '  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");',
            '}',
            'document.querySelectorAll(".tab").forEach((btn) => btn.addEventListener("click", () => {',
            '  mode = btn.dataset.mode;',
            '  document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));',
            '  btn.classList.add("active");',
            '  document.getElementById("name-wrap").classList.toggle("hidden", mode === "login");',
            '  document.getElementById("submit-btn").textContent = mode === "login" ? "Sign In" : "Create Account";',
            '  document.getElementById("auth-feedback").textContent = "";',
            '}));',
            'document.getElementById("auth-form").addEventListener("submit", async (e) => {',
            '  e.preventDefault();',
            '  const email = document.getElementById("email").value.trim().toLowerCase();',
            '  const password = document.getElementById("password").value;',
            '  const name = document.getElementById("full-name").value.trim();',
            '  const feedback = document.getElementById("auth-feedback");',
            '  const users = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");',
            '  const pwHash = await hashPassword(password);',
            '  if (mode === "register") {',
            '    users[email] = { name: name || email, pwHash };',
            '    localStorage.setItem(STORE_KEY, JSON.stringify(users));',
            '    feedback.className = "feedback";',
            '    feedback.textContent = `Account created for ${users[email].name}. You can Sign In now.`;',
            '  } else {',
            '    const rec = users[email];',
            '    if (!rec || rec.pwHash !== pwHash) {',
            '      feedback.className = "feedback err";',
            '      feedback.textContent = "Invalid email or password.";',
            '      return;',
            '    }',
            '    feedback.className = "feedback";',
            '    feedback.textContent = `Signed in as ${rec.name}.`;',
            '  }',
            '});',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'schema.sql',
          path: 'schema.sql',
          kind: 'file',
          language: 'sql',
          updatedAt: now,
          content: [
            'CREATE TABLE IF NOT EXISTS users (',
            '  id INTEGER PRIMARY KEY AUTOINCREMENT,',
            '  full_name TEXT NOT NULL,',
            '  email TEXT UNIQUE NOT NULL,',
            '  password_hash TEXT NOT NULL,',
            '  created_at DATETIME DEFAULT CURRENT_TIMESTAMP',
            ');',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'package.json',
          path: 'package.json',
          kind: 'file',
          language: 'json',
          updatedAt: now,
          content: JSON.stringify(
            {
              name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cyber-auth',
              version: '1.0.0',
              private: true,
              scripts: { build: 'darkmask build', check: 'darkmask check' },
              dependencies: {},
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  if (template === 'kotlin-android') {
    return {
      id,
      name: customName?.trim() || 'Kotlin Android App',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['app/MainActivity.kt', 'README.md'],
      activePath: 'app/MainActivity.kt',
      nodes: [
        { id: makeNodeId(), name: 'app', path: 'app', kind: 'folder', updatedAt: now },
        {
          id: makeNodeId(),
          name: 'MainActivity.kt',
          path: 'app/MainActivity.kt',
          kind: 'file',
          language: 'kotlin',
          updatedAt: now,
          content: [
            'package com.sksefa.cyberstudio',
            '',
            'data class NodeStatus(val name: String, val signalPct: Int, val secured: Boolean)',
            '',
            'fun inspectNodes(nodes: List<NodeStatus>): String {',
            '    val healthy = nodes.count { it.secured }',
            '    return "Nodes online: $healthy/${nodes.size}"',
            '}',
            '',
            'fun main() {',
            '    val list = listOf(',
            '        NodeStatus("Gateway-01", 96, true),',
            '        NodeStatus("CyberCore-02", 89, true)',
            '    )',
            '    println(inspectNodes(list))',
            '}',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'README.md',
          path: 'README.md',
          kind: 'file',
          language: 'markdown',
          updatedAt: now,
          content: '# Kotlin Android Module\n\nEdit `app/MainActivity.kt` or ask AI to add Jetpack Compose / Android features.\n',
        },
      ],
    };
  }
  if (template === 'python-cli') {
    return {
      id,
      name: customName?.trim() || 'Python Algorithm Lab',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['main.py', 'README.md'],
      activePath: 'main.py',
      nodes: [
        {
          id: makeNodeId(),
          name: 'main.py',
          path: 'main.py',
          kind: 'file',
          language: 'python',
          updatedAt: now,
          content: [
            '# DARK MASK AI — Python Workspace (SK Sefa Official)',
            'def fibonacci(limit: int) -> list[int]:',
            '    seq = [0, 1]',
            '    while len(seq) < limit:',
            '        seq.append(seq[-1] + seq[-2])',
            '    return seq[:limit]',
            '',
            'if __name__ == "__main__":',
            '    numbers = fibonacci(10)',
            '    print("Fibonacci:", numbers)',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'README.md',
          path: 'README.md',
          kind: 'file',
          language: 'markdown',
          updatedAt: now,
          content: '# Python Algorithm Lab\n\nEdit `main.py`, ask the AI Coding Assistant to generate modules, or export as ZIP.\n',
        },
      ],
    };
  }

  if (template === 'java-cli') {
    return {
      id,
      name: customName?.trim() || 'Java Core App',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['src/Main.java'],
      activePath: 'src/Main.java',
      nodes: [
        { id: makeNodeId(), name: 'src', path: 'src', kind: 'folder', updatedAt: now },
        {
          id: makeNodeId(),
          name: 'Main.java',
          path: 'src/Main.java',
          kind: 'file',
          language: 'java',
          updatedAt: now,
          content: [
            'public class Main {',
            '    public static void main(String[] args) {',
            '        String studio = "DARK MASK AI Coding Studio";',
            '        System.out.println("Initialized: " + studio);',
            '    }',
            '}',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'c-app') {
    return {
      id,
      name: customName?.trim() || 'C Systems Utility',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['main.c'],
      activePath: 'main.c',
      nodes: [
        {
          id: makeNodeId(),
          name: 'main.c',
          path: 'main.c',
          kind: 'file',
          language: 'c',
          updatedAt: now,
          content: [
            '#include <stdio.h>',
            '',
            'int main(void) {',
            '    printf("DARK MASK AI — C Workspace Ready\\n");',
            '    return 0;',
            '}',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'cpp-app') {
    return {
      id,
      name: customName?.trim() || 'C++ Engine Core',
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['main.cpp'],
      activePath: 'main.cpp',
      nodes: [
        {
          id: makeNodeId(),
          name: 'main.cpp',
          path: 'main.cpp',
          kind: 'file',
          language: 'cpp',
          updatedAt: now,
          content: [
            '#include <iostream>',
            '#include <vector>',
            '',
            'int main() {',
            '    std::vector<int> values = {2, 4, 8, 16};',
            '    for (int v : values) {',
            '        std::cout << v << " ";',
            '    }',
            '    std::cout << std::endl;',
            '    return 0;',
            '}',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'landing-page') {
    const title = customName?.trim() || 'Pulse Launch Landing Page';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['index.html', 'styles.css', 'app.js', 'app.test.js'],
      activePath: 'index.html',
      nodes: [
        {
          id: makeNodeId(),
          name: 'index.html',
          path: 'index.html',
          kind: 'file',
          language: 'html',
          updatedAt: now,
          content: [
            '<!DOCTYPE html>',
            '<html lang="en" data-theme="dark">',
            '<head>',
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            `  <title>${title}</title>`,
            '  <meta name="description" content="Modern product landing page with responsive layout, feature highlights, pricing switch, and validated waitlist form." />',
            '  <link rel="stylesheet" href="styles.css" />',
            '</head>',
            '<body>',
            '  <header class="nav-wrap">',
            `    <a class="brand" href="#hero">${title}</a>`,
            '    <nav class="nav-links" aria-label="Primary">',
            '      <a href="#features">Features</a>',
            '      <a href="#pricing">Pricing</a>',
            '      <a href="#waitlist">Join waitlist</a>',
            '    </nav>',
            '    <button id="theme-toggle" class="btn-outline" type="button" aria-label="Toggle theme">Theme</button>',
            '  </header>',
            '  <main id="hero" class="container">',
            '    <section class="hero">',
            '      <span class="eyebrow">Ship 3x faster on mobile &amp; web</span>',
            '      <h1>Build clean products with real telemetry and zero clutter.</h1>',
            '      <p class="lead">Accessible defaults, responsive layouts, instant validation, and smooth motion out of the box.</p>',
            '      <div class="cta-row">',
            '        <a class="btn-primary" href="#waitlist">Start free</a>',
            '        <a class="btn-outline" href="#features">See features</a>',
            '      </div>',
            '    </section>',
            '    <section id="features" class="section">',
            '      <h2>Built for real teams</h2>',
            '      <div class="feature-grid">',
            '        <article class="card"><h3>Responsive Grid</h3><p>Fluid layout across phones, tablets, and desktops.</p></article>',
            '        <article class="card"><h3>Theme Ready</h3><p>Switch cleanly between dark and light palettes.</p></article>',
            '        <article class="card"><h3>Accessible Forms</h3><p>Inline validation and clear loading/error states.</p></article>',
            '      </div>',
            '    </section>',
            '    <section id="pricing" class="section">',
            '      <div class="pricing-head">',
            '        <h2>Simple pricing</h2>',
            '        <button id="billing-toggle" class="btn-outline" type="button">Monthly / Yearly</button>',
            '      </div>',
            '      <div class="card price-card">',
            '        <div class="price-val" id="price-amount">$19<span>/mo</span></div>',
            '        <p id="price-note">Billed monthly · Cancel anytime</p>',
            '      </div>',
            '    </section>',
            '    <section id="waitlist" class="section">',
            '      <h2>Request early access</h2>',
            '      <form id="waitlist-form" class="form" novalidate>',
            '        <label for="email-input">Work email</label>',
            '        <input id="email-input" type="email" required placeholder="you@company.com" />',
            '        <button type="submit" class="btn-primary">Join waitlist</button>',
            '        <p id="form-feedback" class="feedback" role="status"></p>',
            '      </form>',
            '    </section>',
            '  </main>',
            '  <script src="app.js"></script>',
            '</body>',
            '</html>',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'styles.css',
          path: 'styles.css',
          kind: 'file',
          language: 'css',
          updatedAt: now,
          content: [
            ':root { --bg: #070b14; --surface: #0e1628; --text: #f1f5f9; --muted: #94a3b8; --accent: #06b6d4; --border: rgba(148,163,184,.2); }',
            ':root[data-theme="light"] { --bg: #f8fafc; --surface: #ffffff; --text: #0f172a; --muted: #475569; --accent: #0891b2; --border: rgba(15,23,42,.12); }',
            '* { box-sizing: border-box; }',
            'body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.6; }',
            '.nav-wrap { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; border-bottom: 1px solid var(--border); position: sticky; top: 0; background: var(--bg); }',
            '.brand { font-weight: 700; color: var(--accent); text-decoration: none; }',
            '.nav-links { display: flex; gap: 14px; }',
            '.nav-links a { color: var(--muted); text-decoration: none; font-size: 14px; }',
            '.container { max-width: 960px; margin: 0 auto; padding: 24px 16px 56px; }',
            '.hero { padding: 36px 0 24px; }',
            '.eyebrow { color: var(--accent); font-size: 13px; font-weight: 600; }',
            '.hero h1 { font-size: clamp(1.9rem, 4vw, 3rem); line-height: 1.15; margin: 10px 0; }',
            '.lead { color: var(--muted); max-width: 620px; }',
            '.cta-row { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 20px; }',
            '.btn-primary { background: var(--accent); color: #04131a; border: none; border-radius: 12px; padding: 10px 18px; font-weight: 600; text-decoration: none; cursor: pointer; }',
            '.btn-outline { background: transparent; color: var(--text); border: 1px solid var(--border); border-radius: 12px; padding: 9px 16px; font-weight: 500; text-decoration: none; cursor: pointer; }',
            '.section { margin-top: 36px; }',
            '.feature-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }',
            '.card { background: var(--surface); border: 1px solid var(--border); border-radius: 16px; padding: 16px; transition: transform .2s ease; }',
            '.card:hover { transform: translateY(-2px); }',
            '.pricing-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }',
            '.price-val { font-size: 2rem; font-weight: 700; color: var(--accent); }',
            '.form { display: grid; gap: 10px; max-width: 420px; }',
            'input { padding: 10px 12px; border-radius: 10px; border: 1px solid var(--border); background: var(--surface); color: var(--text); }',
            '.feedback { font-size: 13px; min-height: 20px; color: var(--accent); }',
            '@media (max-width: 640px) { .nav-links { display: none; } }',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.js',
          path: 'app.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'function validateEmail(email) {',
            '  return /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(String(email || "").trim());',
            '}',
            'function computePlanPrice(yearly) {',
            '  return yearly ? 15 : 19;',
            '}',
            'if (typeof document !== "undefined") {',
            '  var yearly = false;',
            '  var toggleBtn = document.getElementById("theme-toggle");',
            '  if (toggleBtn) toggleBtn.addEventListener("click", function() {',
            '    var root = document.documentElement;',
            '    root.setAttribute("data-theme", root.getAttribute("data-theme") === "light" ? "dark" : "light");',
            '  });',
            '  var billingBtn = document.getElementById("billing-toggle");',
            '  if (billingBtn) billingBtn.addEventListener("click", function() {',
            '    yearly = !yearly;',
            '    var amt = document.getElementById("price-amount");',
            '    var note = document.getElementById("price-note");',
            '    if (amt) amt.textContent = "$" + computePlanPrice(yearly) + "/mo";',
            '    if (note) note.textContent = yearly ? "Billed yearly · Save 20%" : "Billed monthly · Cancel anytime";',
            '  });',
            '  var form = document.getElementById("waitlist-form");',
            '  if (form) form.addEventListener("submit", function(ev) {',
            '    ev.preventDefault();',
            '    var input = document.getElementById("email-input");',
            '    var feedback = document.getElementById("form-feedback");',
            '    var email = input ? input.value : "";',
            '    if (!validateEmail(email)) {',
            '      if (feedback) feedback.textContent = "Please enter a valid email address.";',
            '      return;',
            '    }',
            '    if (feedback) feedback.textContent = "You are on the early-access list: " + email;',
            '  });',
            '}',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.test.js',
          path: 'app.test.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'assert.strictEqual(validateEmail("founder@studio.io"), true, "Valid email passes");',
            'assert.strictEqual(validateEmail("not-an-email"), false, "Invalid email fails");',
            'assert.strictEqual(computePlanPrice(true), 15, "Yearly price discounts correctly");',
            'console.log("Landing page tests passed");',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'pwa-app') {
    const title = customName?.trim() || 'Offline Field PWA';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['index.html', 'styles.css', 'app.js', 'manifest.json', 'sw.js', 'app.test.js'],
      activePath: 'index.html',
      nodes: [
        {
          id: makeNodeId(),
          name: 'index.html',
          path: 'index.html',
          kind: 'file',
          language: 'html',
          updatedAt: now,
          content: [
            '<!DOCTYPE html>',
            '<html lang="en">',
            '<head>',
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            `  <title>${title} — Installable PWA</title>`,
            '  <meta name="description" content="Installable Progressive Web App with offline-first local storage and service worker caching." />',
            '  <meta name="theme-color" content="#06b6d4" />',
            '  <link rel="manifest" href="manifest.json" />',
            '  <link rel="stylesheet" href="styles.css" />',
            '</head>',
            '<body>',
            '  <main class="shell">',
            '    <header class="top">',
            `      <h1>${title}</h1>`,
            '      <span id="offline-badge" class="badge">Online ready</span>',
            '    </header>',
            '    <form id="note-form" class="composer">',
            '      <input id="note-input" type="text" required placeholder="Add offline note..." aria-label="Offline note text" />',
            '      <button type="submit">Save</button>',
            '    </form>',
            '    <ul id="notes-list" class="list" aria-live="polite"></ul>',
            '    <p id="empty-state" class="empty">No offline notes yet. Add one above.</p>',
            '  </main>',
            '  <script src="app.js"></script>',
            '</body>',
            '</html>',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'manifest.json',
          path: 'manifest.json',
          kind: 'file',
          language: 'json',
          updatedAt: now,
          content: JSON.stringify(
            {
              name: title,
              short_name: title.slice(0, 12),
              start_url: './index.html',
              display: 'standalone',
              background_color: '#060a14',
              theme_color: '#06b6d4',
              icons: [],
            },
            null,
            2,
          ),
        },
        {
          id: makeNodeId(),
          name: 'sw.js',
          path: 'sw.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'const CACHE_NAME = "darkmask-pwa-v1";',
            'const ASSETS = ["./", "./index.html", "./styles.css", "./app.js", "./manifest.json"];',
            'if (typeof self !== "undefined" && self.addEventListener) {',
            '  self.addEventListener("install", (event) => {',
            '    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)));',
            '  });',
            '  self.addEventListener("fetch", (event) => {',
            '    event.respondWith(caches.match(event.request).then((res) => res || fetch(event.request)));',
            '  });',
            '}',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'styles.css',
          path: 'styles.css',
          kind: 'file',
          language: 'css',
          updatedAt: now,
          content: [
            '* { box-sizing: border-box; }',
            'body { margin: 0; font-family: system-ui, sans-serif; background: #060a14; color: #e2e8f0; }',
            '.shell { max-width: 640px; margin: 0 auto; padding: 20px 16px; display: grid; gap: 14px; }',
            '.top { display: flex; justify-content: space-between; align-items: center; gap: 12px; }',
            'h1 { margin: 0; font-size: 1.35rem; color: #22d3ee; }',
            '.badge { font-size: 12px; padding: 4px 10px; border-radius: 12px; border: 1px solid rgba(16,185,129,.45); color: #34d399; }',
            '.composer { display: flex; gap: 8px; }',
            '.composer input { flex: 1; padding: 10px 12px; border-radius: 12px; border: 1px solid rgba(148,163,184,.25); background: #0c1424; color: #fff; }',
            '.composer button { padding: 10px 16px; border-radius: 12px; border: none; background: #06b6d4; color: #04131a; font-weight: 600; cursor: pointer; }',
            '.list { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }',
            '.list li { background: #0d1628; border: 1px solid rgba(255,255,255,.1); border-radius: 12px; padding: 10px 12px; }',
            '.empty { color: #94a3b8; font-size: 13px; }',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.js',
          path: 'app.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'function addNote(list, text) {',
            '  var clean = String(text || "").trim();',
            '  if (!clean) return list;',
            '  return [{ id: Date.now(), text: clean }].concat(list);',
            '}',
            'if (typeof document !== "undefined") {',
            '  var notes = [];',
            '  var form = document.getElementById("note-form");',
            '  var input = document.getElementById("note-input");',
            '  var listEl = document.getElementById("notes-list");',
            '  var emptyEl = document.getElementById("empty-state");',
            '  function render() {',
            '    if (!listEl) return;',
            '    listEl.innerHTML = notes.map(function(n) { return "<li>" + n.text + "</li>"; }).join("");',
            '    if (emptyEl) emptyEl.style.display = notes.length ? "none" : "block";',
            '  }',
            '  if (form) form.addEventListener("submit", function(ev) {',
            '    ev.preventDefault();',
            '    notes = addNote(notes, input ? input.value : "");',
            '    if (input) input.value = "";',
            '    render();',
            '  });',
            '  render();',
            '}',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.test.js',
          path: 'app.test.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'var next = addNote([], "Sync checklists offline");',
            'assert.strictEqual(next.length, 1, "Note added cleanly");',
            'assert.strictEqual(addNote(next, "   ").length, 1, "Blank input ignored");',
            'console.log("PWA offline store test passed");',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'game-app') {
    const title = customName?.trim() || 'Cyber Reflex Arcade';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['index.html', 'styles.css', 'app.js', 'app.test.js'],
      activePath: 'index.html',
      nodes: [
        {
          id: makeNodeId(),
          name: 'index.html',
          path: 'index.html',
          kind: 'file',
          language: 'html',
          updatedAt: now,
          content: [
            '<!DOCTYPE html>',
            '<html lang="en">',
            '<head>',
            '  <meta charset="UTF-8" />',
            '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
            `  <title>${title} — Arcade Game</title>`,
            '  <meta name="description" content="Responsive HTML5 interactive reflex game with score tracking and restart state." />',
            '  <link rel="stylesheet" href="styles.css" />',
            '</head>',
            '<body>',
            '  <main class="arena">',
            `    <h1>${title}</h1>`,
            '    <div class="hud">',
            '      <span>Score: <strong id="score">0</strong></span>',
            '      <span>Best: <strong id="best">0</strong></span>',
            '      <span>Time: <strong id="timer">20</strong>s</span>',
            '    </div>',
            '    <div id="board" class="board" aria-label="Game board">',
            '      <button id="target" type="button" class="target">Tap me</button>',
            '    </div>',
            '    <button id="start-btn" type="button" class="start-btn">Start round</button>',
            '  </main>',
            '  <script src="app.js"></script>',
            '</body>',
            '</html>',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'styles.css',
          path: 'styles.css',
          kind: 'file',
          language: 'css',
          updatedAt: now,
          content: [
            '* { box-sizing: border-box; }',
            'body { margin: 0; font-family: system-ui, sans-serif; background: #050914; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; }',
            '.arena { width: min(94vw, 520px); display: grid; gap: 12px; padding: 16px; border-radius: 16px; background: #0b1324; border: 1px solid rgba(34,211,238,.25); }',
            'h1 { margin: 0; font-size: 1.3rem; color: #22d3ee; }',
            '.hud { display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; font-size: 14px; }',
            '.board { position: relative; height: 260px; border-radius: 14px; background: #04070e; border: 1px solid rgba(255,255,255,.1); overflow: hidden; }',
            '.target { position: absolute; left: 40%; top: 40%; padding: 10px 14px; border-radius: 12px; border: none; background: #06b6d4; color: #04131a; font-weight: 700; cursor: pointer; transition: left .15s ease, top .15s ease; }',
            '.start-btn { padding: 10px 14px; border-radius: 12px; border: none; background: #22d3ee; color: #04131a; font-weight: 600; cursor: pointer; }',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.js',
          path: 'app.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'function advanceScore(currentScore, combo) {',
            '  return Number(currentScore || 0) + Math.max(1, Number(combo || 1));',
            '}',
            'if (typeof document !== "undefined") {',
            '  var score = 0;',
            '  var best = 0;',
            '  var scoreEl = document.getElementById("score");',
            '  var bestEl = document.getElementById("best");',
            '  var target = document.getElementById("target");',
            '  var startBtn = document.getElementById("start-btn");',
            '  if (target) target.addEventListener("click", function() {',
            '    score = advanceScore(score, 1);',
            '    if (score > best) best = score;',
            '    if (scoreEl) scoreEl.textContent = String(score);',
            '    if (bestEl) bestEl.textContent = String(best);',
            '    target.style.left = Math.round(10 + Math.random() * 68) + "%";',
            '    target.style.top = Math.round(10 + Math.random() * 68) + "%";',
            '  });',
            '  if (startBtn) startBtn.addEventListener("click", function() {',
            '    score = 0;',
            '    if (scoreEl) scoreEl.textContent = "0";',
            '  });',
            '}',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'app.test.js',
          path: 'app.test.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'assert.strictEqual(advanceScore(0, 1), 1, "Score increments cleanly");',
            'assert.strictEqual(advanceScore(4, 3), 7, "Combo score adds correctly");',
            'console.log("Game scoring test passed");',
          ].join('\n'),
        },
      ],
    };
  }

  if (template === 'api-app') {
    const title = customName?.trim() || 'REST API Explorer';
    return {
      id,
      name: title,
      template,
      createdAt: now,
      updatedAt: now,
      openPaths: ['server.js', 'routes.js', 'routes.test.js', 'package.json'],
      activePath: 'server.js',
      nodes: [
        {
          id: makeNodeId(),
          name: 'package.json',
          path: 'package.json',
          kind: 'file',
          language: 'json',
          updatedAt: now,
          content: JSON.stringify(
            {
              name: title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
              version: '1.0.0',
              main: 'server.js',
              scripts: {
                start: 'node server.js',
                test: 'node routes.test.js',
              },
              dependencies: {},
            },
            null,
            2,
          ),
        },
        {
          id: makeNodeId(),
          name: 'routes.js',
          path: 'routes.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'function createTaskItem(title) {',
            '  var clean = String(title || "").trim();',
            '  if (!clean) return { ok: false, status: 400, error: "Title is required" };',
            '  return { ok: true, status: 201, item: { id: "t_" + Date.now(), title: clean, done: false } };',
            '}',
            'function handleApiRequest(method, path, body) {',
            '  if (method === "GET" && path === "/api/health") {',
            '    return { status: 200, body: { ok: true, service: "darkmask-api" } };',
            '  }',
            '  if (method === "POST" && path === "/api/tasks") {',
            '    var created = createTaskItem(body && body.title);',
            '    return { status: created.status, body: created };',
            '  }',
            '  return { status: 404, body: { ok: false, error: "Route not found" } };',
            '}',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'server.js',
          path: 'server.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            '// Lightweight API runner preview inside DARK MASK AI Coding Studio',
            'var health = handleApiRequest("GET", "/api/health");',
            'var created = handleApiRequest("POST", "/api/tasks", { title: "Deploy API service" });',
            'console.log("Health:", JSON.stringify(health));',
            'console.log("POST /api/tasks:", JSON.stringify(created));',
          ].join('\n'),
        },
        {
          id: makeNodeId(),
          name: 'routes.test.js',
          path: 'routes.test.js',
          kind: 'file',
          language: 'javascript',
          updatedAt: now,
          content: [
            'assert.strictEqual(handleApiRequest("GET", "/api/health").status, 200, "Health endpoint returns 200");',
            'assert.strictEqual(handleApiRequest("POST", "/api/tasks", { title: "" }).status, 400, "Empty title rejected with 400");',
            'assert.strictEqual(handleApiRequest("POST", "/api/tasks", { title: "Ship release" }).status, 201, "Valid task returns 201");',
            'console.log("API route contract tests passed");',
          ].join('\n'),
        },
      ],
    };
  }

  return {
    id,
    name: customName?.trim() || 'Nova Web Starter',
    template: 'web-app',
    createdAt: now,
    updatedAt: now,
    openPaths: ['index.html', 'styles.css', 'app.js'],
    activePath: 'index.html',
    nodes: [
      {
        id: makeNodeId(),
        name: 'index.html',
        path: 'index.html',
        kind: 'file',
        language: 'html',
        updatedAt: now,
        content: [
          '<!DOCTYPE html>',
          '<html lang="en">',
          '<head>',
          '  <meta charset="UTF-8" />',
          '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
          '  <title>DARK MASK Studio App</title>',
          '  <link rel="stylesheet" href="styles.css" />',
          '</head>',
          '<body>',
          '  <main class="shell">',
          '    <span class="tag">LIVE PREVIEW</span>',
          '    <h1>Nova Interactive Counter</h1>',
          '    <p id="subtitle">Built inside DARK MASK AI Coding Studio</p>',
          '    <div class="card">',
          '      <div class="readout" id="count">0</div>',
          '      <div class="actions">',
          '        <button id="dec" type="button">-1</button>',
          '        <button id="reset" type="button">Reset</button>',
          '        <button id="inc" type="button">+1</button>',
          '      </div>',
          '    </div>',
          '  </main>',
          '  <script src="app.js"></script>',
          '</body>',
          '</html>',
        ].join('\n'),
      },
      {
        id: makeNodeId(),
        name: 'styles.css',
        path: 'styles.css',
        kind: 'file',
        language: 'css',
        updatedAt: now,
        content: [
          ':root {',
          '  color-scheme: dark;',
          '  --bg: #070b14;',
          '  --card: #0f172a;',
          '  --accent: #22d3ee;',
          '  --text: #f8fafc;',
          '}',
          '* { box-sizing: border-box; margin: 0; padding: 0; }',
          'body {',
          '  min-height: 100vh;',
          '  display: grid;',
          '  place-items: center;',
          '  background: radial-gradient(circle at top, #0e2239 0%, var(--bg) 68%);',
          '  color: var(--text);',
          '  font-family: system-ui, -apple-system, sans-serif;',
          '  padding: 20px;',
          '}',
          '.shell { width: min(100%, 380px); text-align: center; }',
          '.tag { font-size: 11px; letter-spacing: 0.16em; color: var(--accent); font-weight: 700; }',
          'h1 { margin-top: 8px; font-size: 24px; }',
          'p { margin-top: 6px; font-size: 13px; color: #94a3b8; }',
          '.card {',
          '  margin-top: 20px;',
          '  background: var(--card);',
          '  border: 1px solid rgba(34, 211, 238, 0.25);',
          '  border-radius: 16px;',
          '  padding: 22px;',
          '}',
          '.readout { font-size: 48px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--accent); }',
          '.actions { margin-top: 16px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }',
          'button {',
          '  padding: 10px;',
          '  border-radius: 10px;',
          '  border: 1px solid rgba(255,255,255,0.12);',
          '  background: rgba(255,255,255,0.06);',
          '  color: var(--text);',
          '  font-weight: 600;',
          '  cursor: pointer;',
          '}',
          'button#inc { background: rgba(34,211,238,0.18); border-color: rgba(34,211,238,0.45); }',
        ].join('\n'),
      },
      {
        id: makeNodeId(),
        name: 'app.js',
        path: 'app.js',
        kind: 'file',
        language: 'javascript',
        updatedAt: now,
        content: [
          'let count = 0;',
          'const readout = document.getElementById("count");',
          'function render() {',
          '  if (readout) readout.textContent = String(count);',
          '}',
          'document.getElementById("inc")?.addEventListener("click", () => {',
          '  count += 1;',
          '  console.log("Incremented count:", count);',
          '  render();',
          '});',
          'document.getElementById("dec")?.addEventListener("click", () => {',
          '  count -= 1;',
          '  console.log("Decremented count:", count);',
          '  render();',
          '});',
          'document.getElementById("reset")?.addEventListener("click", () => {',
          '  count = 0;',
          '  console.log("Reset counter");',
          '  render();',
          '});',
          'render();',
        ].join('\n'),
      },
    ],
  };
}

export function createDefaultCodingState(): CodingStudioPersistedState {
  const starter = createStarterProject('web-app');
  return {
    version: 1,
    projects: [starter],
    activeProjectId: starter.id,
    recentProjectIds: [starter.id],
    chatsByProject: {
      [starter.id]: [],
    },
    terminalHistoryByProject: {
      [starter.id]: [],
    },
    termuxSessionsByProject: {},
    activeTermuxIdByProject: {},
    settings: { ...DEFAULT_STUDIO_SETTINGS, voice: { ...DEFAULT_STUDIO_SETTINGS.voice } },
  };
}

function sanitizePersistedTermuxSessions(rawMap: unknown): Record<string, TermuxSession[]> {
  if (!rawMap || typeof rawMap !== 'object') return {};
  const result: Record<string, TermuxSession[]> = {};
  for (const [projId, list] of Object.entries(rawMap as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const cleaned = list
      .filter((item): item is TermuxSession => Boolean(item && typeof item === 'object' && typeof (item as TermuxSession).id === 'string'))
      .slice(0, 8)
      .map((s) => ({
        ...s,
        running: false,
        planning: false,
        entries: Array.isArray(s.entries)
          ? s.entries.slice(-160).map((e) => (e.status === 'running' ? { ...e, status: 'cancelled' as const } : e))
          : [],
        commandHistory: Array.isArray(s.commandHistory) ? s.commandHistory.slice(-120) : [],
      }));
    if (cleaned.length) {
      result[projId] = cleaned;
    }
  }
  return result;
}

export function loadCodingStudioState(): CodingStudioPersistedState {
  const bridge = getMobileBridge();
  let raw = '';
  if (bridge?.getCodingStudioState) {
    try {
      raw = bridge.getCodingStudioState() || '';
    } catch {
      raw = '';
    }
  }
  if (!raw && typeof window !== 'undefined') {
    try {
      raw = window.localStorage.getItem(CODING_STORAGE_KEY) || '';
    } catch {
      raw = '';
    }
  }
  if (!raw) return createDefaultCodingState();
  try {
    const parsed = JSON.parse(raw) as Partial<CodingStudioPersistedState>;
    if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) {
      return createDefaultCodingState();
    }
    const activeId =
      parsed.activeProjectId && parsed.projects.some((p) => p.id === parsed.activeProjectId)
        ? parsed.activeProjectId
        : parsed.projects[0].id;
    return {
      version: 1,
      projects: parsed.projects,
      activeProjectId: activeId,
      recentProjectIds: Array.isArray(parsed.recentProjectIds) && parsed.recentProjectIds.length
        ? parsed.recentProjectIds.filter((id) => parsed.projects!.some((p) => p.id === id))
        : [activeId],
      chatsByProject: parsed.chatsByProject && typeof parsed.chatsByProject === 'object' ? parsed.chatsByProject : {},
      terminalHistoryByProject:
        parsed.terminalHistoryByProject && typeof parsed.terminalHistoryByProject === 'object'
          ? parsed.terminalHistoryByProject
          : {},
      termuxSessionsByProject: sanitizePersistedTermuxSessions(parsed.termuxSessionsByProject),
      activeTermuxIdByProject:
        parsed.activeTermuxIdByProject && typeof parsed.activeTermuxIdByProject === 'object'
          ? parsed.activeTermuxIdByProject
          : {},
      settings: {
        ...DEFAULT_STUDIO_SETTINGS,
        ...(parsed.settings || {}),
        voice: {
          ...DEFAULT_STUDIO_SETTINGS.voice,
          ...(parsed.settings?.voice || {}),
        },
      },
    };
  } catch {
    return createDefaultCodingState();
  }
}

export function saveCodingStudioState(state: CodingStudioPersistedState): void {
  const json = JSON.stringify(state);
  const bridge = getMobileBridge();
  if (bridge?.saveCodingStudioState) {
    try {
      bridge.saveCodingStudioState(json);
    } catch {
      /* ignore native write error */
    }
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CODING_STORAGE_KEY, json);
    } catch {
      /* ignore quota error */
    }
  }
}

/** Ensure any parent folders for `filePath` exist inside `nodes` and upsert file/folder. */
export function upsertVirtualNode(
  nodes: StudioNode[],
  rawPath: string,
  kind: 'file' | 'folder',
  content = '',
): StudioNode[] {
  const path = normalizeVirtualPath(rawPath);
  if (!path) throw new Error('Path cannot be empty.');
  const now = Date.now();
  const next = [...nodes];

  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folderPath = parts.slice(0, i).join('/');
    if (!next.some((n) => n.path === folderPath && n.kind === 'folder')) {
      next.push({
        id: makeNodeId(),
        name: parts[i - 1],
        path: folderPath,
        kind: 'folder',
        updatedAt: now,
      });
    }
  }

  const existingIdx = next.findIndex((n) => n.path === path);
  if (existingIdx >= 0) {
    if (next[existingIdx].kind !== kind) {
      throw new Error(`A ${next[existingIdx].kind} already exists at "${path}".`);
    }
    if (kind === 'file') {
      next[existingIdx] = {
        ...next[existingIdx],
        content,
        language: next[existingIdx].language || inferLanguageFromPath(path),
        updatedAt: now,
      };
    }
  } else {
    next.push({
      id: makeNodeId(),
      name: getBaseName(path),
      path,
      kind,
      language: kind === 'file' ? inferLanguageFromPath(path) : undefined,
      content: kind === 'file' ? content : undefined,
      updatedAt: now,
    });
  }

  return sortNodes(next);
}

export function renameVirtualNode(nodes: StudioNode[], oldRawPath: string, newRawPath: string): StudioNode[] {
  const oldPath = normalizeVirtualPath(oldRawPath);
  const newPath = normalizeVirtualPath(newRawPath);
  if (!oldPath || !newPath) throw new Error('Source and destination paths are required.');
  if (oldPath === newPath) return nodes;
  if (nodes.some((n) => n.path === newPath)) {
    throw new Error(`Target path "${newPath}" already exists.`);
  }
  const target = nodes.find((n) => n.path === oldPath);
  if (!target) throw new Error(`"${oldPath}" not found.`);

  const now = Date.now();
  const prefix = `${oldPath}/`;
  let updated = nodes.map((n) => {
    if (n.path === oldPath) {
      return {
        ...n,
        path: newPath,
        name: getBaseName(newPath),
        language: n.kind === 'file' ? inferLanguageFromPath(newPath) : undefined,
        updatedAt: now,
      };
    }
    if (target.kind === 'folder' && n.path.startsWith(prefix)) {
      const remapped = `${newPath}/${n.path.slice(prefix.length)}`;
      return {
        ...n,
        path: remapped,
        updatedAt: now,
      };
    }
    return n;
  });

  const parts = newPath.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folderPath = parts.slice(0, i).join('/');
    if (!updated.some((n) => n.path === folderPath && n.kind === 'folder')) {
      updated.push({
        id: makeNodeId(),
        name: parts[i - 1],
        path: folderPath,
        kind: 'folder',
        updatedAt: now,
      });
    }
  }

  return sortNodes(updated);
}

export function deleteVirtualNode(nodes: StudioNode[], rawPath: string): StudioNode[] {
  const path = normalizeVirtualPath(rawPath);
  if (!path) return nodes;
  const prefix = `${path}/`;
  return nodes.filter((n) => n.path !== path && !n.path.startsWith(prefix));
}

export function copyVirtualNode(nodes: StudioNode[], srcRawPath: string, dstRawPath: string): StudioNode[] {
  const srcPath = normalizeVirtualPath(srcRawPath);
  let dstPath = normalizeVirtualPath(dstRawPath);
  if (!srcPath || !dstPath) throw new Error('Source and destination paths are required.');
  const target = nodes.find((n) => n.path === srcPath);
  if (!target) throw new Error(`"${srcPath}" not found.`);

  // If copying a file into an existing folder, preserve filename under that folder
  const dstExisting = nodes.find((n) => n.path === dstPath);
  if (dstExisting && dstExisting.kind === 'folder' && target.kind === 'file') {
    dstPath = normalizeVirtualPath(`${dstPath}/${target.name}`);
  }
  if (srcPath === dstPath) throw new Error('Source and destination paths are identical.');
  if (nodes.some((n) => n.path === dstPath)) {
    throw new Error(`Target path "${dstPath}" already exists.`);
  }

  const now = Date.now();
  const next = [...nodes];
  const parts = dstPath.split('/');
  for (let i = 1; i < parts.length; i++) {
    const folderPath = parts.slice(0, i).join('/');
    if (!next.some((n) => n.path === folderPath && n.kind === 'folder')) {
      next.push({
        id: makeNodeId(),
        name: parts[i - 1],
        path: folderPath,
        kind: 'folder',
        updatedAt: now,
      });
    }
  }

  if (target.kind === 'file') {
    next.push({
      id: makeNodeId(),
      name: getBaseName(dstPath),
      path: dstPath,
      kind: 'file',
      language: inferLanguageFromPath(dstPath),
      content: target.content || '',
      updatedAt: now,
    });
  } else {
    const srcPrefix = `${srcPath}/`;
    next.push({
      id: makeNodeId(),
      name: getBaseName(dstPath),
      path: dstPath,
      kind: 'folder',
      updatedAt: now,
    });
    for (const child of nodes) {
      if (child.path.startsWith(srcPrefix)) {
        const remapped = `${dstPath}/${child.path.slice(srcPrefix.length)}`;
        next.push({
          ...child,
          id: makeNodeId(),
          path: remapped,
          name: getBaseName(remapped),
          updatedAt: now,
        });
      }
    }
  }

  return sortNodes(next);
}

export function sortNodes(nodes: StudioNode[]): StudioNode[] {
  return [...nodes].sort((a, b) => {
    const aDepth = a.path.split('/').length;
    const bDepth = b.path.split('/').length;
    if (getParentPath(a.path) === getParentPath(b.path) && a.kind !== b.kind) {
      return a.kind === 'folder' ? -1 : 1;
    }
    if (aDepth !== bDepth) {
      const aParts = a.path.split('/');
      const bParts = b.path.split('/');
      const len = Math.min(aParts.length, bParts.length);
      for (let i = 0; i < len; i++) {
        if (aParts[i] !== bParts[i]) {
          return aParts[i].localeCompare(bParts[i]);
        }
      }
      return aParts.length - bParts.length;
    }
    return a.path.localeCompare(b.path);
  });
}

export function installPackageIntoNodes(
  nodes: StudioNode[],
  packageName: string,
  manager: 'npm' | 'pip' = 'npm',
): { nodes: StudioNode[]; installedLabel: string } {
  const clean = packageName.trim();
  if (!clean || !/^[a-zA-Z0-9@/._=-]+$/.test(clean)) {
    throw new Error(`Invalid package identifier "${clean}".`);
  }

  if (manager === 'pip') {
    const reqFile = nodes.find((n) => n.kind === 'file' && n.path === 'requirements.txt');
    const existingLines = (reqFile?.content || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const baseName = clean.split(/[=<>!]/)[0].toLowerCase();
    const filtered = existingLines.filter((l) => l.split(/[=<>!]/)[0].toLowerCase() !== baseName);
    filtered.push(clean);
    const nextNodes = upsertVirtualNode(nodes, 'requirements.txt', 'file', `${filtered.join('\n')}\n`);
    return { nodes: nextNodes, installedLabel: `${clean} (requirements.txt)` };
  }

  let pkgName = clean;
  let version = 'latest';
  const atIdx = clean.lastIndexOf('@');
  if (atIdx > 0) {
    pkgName = clean.slice(0, atIdx);
    version = clean.slice(atIdx + 1) || 'latest';
  }
  const pkgFile = nodes.find((n) => n.kind === 'file' && n.path.toLowerCase() === 'package.json');
  let pkgObj: Record<string, any> = {
    name: 'workspace-app',
    version: '1.0.0',
    private: true,
    dependencies: {},
  };
  if (pkgFile?.content) {
    try {
      const parsed = JSON.parse(pkgFile.content);
      if (parsed && typeof parsed === 'object') pkgObj = parsed;
    } catch {
      /* recreate clean package.json if invalid */
    }
  }
  if (!pkgObj.dependencies || typeof pkgObj.dependencies !== 'object') {
    pkgObj.dependencies = {};
  }
  pkgObj.dependencies[pkgName] = version;
  const nextNodes = upsertVirtualNode(
    nodes,
    'package.json',
    'file',
    `${JSON.stringify(pkgObj, null, 2)}\n`,
  );
  return { nodes: nextNodes, installedLabel: `${pkgName}@${version} (package.json)` };
}

export function uninstallPackageFromNodes(
  nodes: StudioNode[],
  packageName: string,
  manager: 'npm' | 'pip' = 'npm',
): { nodes: StudioNode[]; removed: boolean; label: string } {
  const clean = packageName.trim();
  if (!clean) throw new Error('Package name is required.');

  if (manager === 'pip') {
    const reqFile = nodes.find((n) => n.kind === 'file' && n.path === 'requirements.txt');
    if (!reqFile) return { nodes, removed: false, label: clean };
    const baseName = clean.split(/[=<>!]/)[0].toLowerCase();
    const existingLines = (reqFile.content || '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    const filtered = existingLines.filter((l) => l.split(/[=<>!]/)[0].toLowerCase() !== baseName);
    if (filtered.length === existingLines.length) {
      return { nodes, removed: false, label: clean };
    }
    const nextNodes = upsertVirtualNode(
      nodes,
      'requirements.txt',
      'file',
      filtered.length ? `${filtered.join('\n')}\n` : '',
    );
    return { nodes: nextNodes, removed: true, label: `${clean} (requirements.txt)` };
  }

  const pkgFile = nodes.find((n) => n.kind === 'file' && n.path.toLowerCase() === 'package.json');
  if (!pkgFile?.content) return { nodes, removed: false, label: clean };
  try {
    const pkgObj = JSON.parse(pkgFile.content);
    if (!pkgObj?.dependencies || typeof pkgObj.dependencies !== 'object' || !(clean in pkgObj.dependencies)) {
      return { nodes, removed: false, label: clean };
    }
    delete pkgObj.dependencies[clean];
    const nextNodes = upsertVirtualNode(
      nodes,
      pkgFile.path,
      'file',
      `${JSON.stringify(pkgObj, null, 2)}\n`,
    );
    return { nodes: nextNodes, removed: true, label: `${clean} (package.json)` };
  } catch {
    return { nodes, removed: false, label: clean };
  }
}

