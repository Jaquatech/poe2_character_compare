// Isolated content script: collects captured responses, shows the panel,
// stores characters and opens the compare page.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  const captured = new Map(); // url -> latest entry
  const VERSION = "v0.5.3";
  let treeIndex = null;

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || !ev.data || ev.data.source !== "poe-md-hook") return;
    if (typeof ev.data.json !== "string") return;
    const e = tryParse(ev.data.json); // plain object owned by the extension
    if (!e) return;
    try {
      e.parsed = tryParse(e.body);
      if (!treeIndex && e.parsed) treeIndex = PoeCore.buildTreeIndex(e.parsed);
    } catch (err) { lastError = String(err); }
    captured.set(e.url, e);
    refresh();
  });

  let lastError = null;

  function tryParse(s) {
    if (typeof s !== "string") return null;
    try { return JSON.parse(s); } catch (e) { return null; }
  }

  // Character name from the page URL (last segment), for SPA navigation
  function pageCharName() {
    const parts = location.pathname.split("/").filter(Boolean);
    const i = parts.indexOf("character");
    if (i < 0) return null;
    const rest = parts.slice(i + 1);
    return rest.length ? decodeURIComponent(rest[rest.length - 1]) : null;
  }

  // Latest captured character model matching the page, normalized.
  function currentCharacter() {
    const want = pageCharName();
    let best = null;
    Array.from(captured.values()).forEach((e) => {
      const body = e.parsed;
      if (!body) return;
      const m = PoeCore.findCharModel(body);
      if (!m) return;
      if (want && String(m.name).toLowerCase() !== want.toLowerCase()) return;
      if (!best || e.capturedAt > best.at) best = { m: m, at: e.capturedAt };
    });
    if (!best) return null;
    return PoeCore.normalize(best.m, { pageUrl: location.href, treeIndex: treeIndex });
  }

  // ---------- storage ----------
  async function load() {
    try { return (await api.storage.local.get(["mine", "theirs"])) || {}; } catch (e) { return {}; }
  }
  async function save(key, value) {
    const o = {}; o[key] = value;
    await api.storage.local.set(o);
  }

  // ---------- actions ----------
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    }
  }

  function dump() {
    const responses = Array.from(captured.values()).map((e) => {
      const copy = Object.assign({}, e);
      delete copy.parsed;
      return Object.assign(copy, e.parsed ? { body: e.parsed, bodyIsJson: true } : { bodyIsJson: false });
    });
    const data = { tool: "PoE2 Character Compare " + VERSION, page: location.href, dumpedAt: new Date().toISOString(), apiResponses: responses };
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "poeninja-dump-" + (pageCharName() || "page") + ".json";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  async function act(name) {
    if (name === "dump") return dump();
    const c = currentCharacter();
    if (!c) return flash("No character data yet - reload the page");
    if (name === "mine") {
      await save("mine", c);
      flash("Saved as mine: " + c.name);
    } else if (name === "compare") {
      const s = await load();
      if (!s.mine) return flash("Set your own character first");
      await save("theirs", c);
      window.open(api.runtime.getURL("compare.html"), "_blank");
    } else if (name === "copy") {
      const ok = await copyText(PoeCore.characterMarkdown(c));
      flash(ok ? "Markdown copied" : "Copy failed");
    }
    refresh();
  }

  // ---------- panel ----------
  let panel = null;
  let msgTimer = null;

  function flash(text) {
    if (!panel) return;
    const el = panel.querySelector(".poe-md-msg");
    el.textContent = text;
    el.style.display = "block";
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { el.style.display = "none"; }, 3500);
  }

  async function refresh() {
    if (!panel) return;
    let c = null;
    try { c = currentCharacter(); } catch (err) { lastError = String(err); }
    const s = await load();
    let models = 0;
    captured.forEach((e) => { if (e.parsed && PoeCore.findCharModel(e.parsed)) models++; });
    panel.querySelector(".poe-md-status").textContent =
      captured.size + " responses, " + models + " character" + (models === 1 ? "" : "s") +
      (lastError ? " — error: " + lastError : "");
    panel.querySelector(".poe-md-char").textContent = c ? c.name + " (L" + c.level + ")" : "Waiting for character data…";
    panel.querySelector(".poe-md-mine").textContent = "Mine: " + (s.mine ? s.mine.name : "not set");
    panel.querySelectorAll("button[data-need-char]").forEach((b) => { b.disabled = !c; });
    const isMine = c && s.mine && c.name === s.mine.name && c.account === s.mine.account;
    panel.querySelector('button[data-act="compare"]').disabled = !c || !s.mine || isMine;
  }

  function buildPanel() {
    if (document.getElementById("poe-md-panel")) return;
    panel = document.createElement("div");
    panel.id = "poe-md-panel";
    // Built with DOM calls, not innerHTML (AMO "unsafe assignment" warning).
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    const btn = (act, text, cls, needChar, title) => {
      const b = el("button", cls, text);
      b.type = "button";
      b.setAttribute("data-act", act);
      if (needChar) b.setAttribute("data-need-char", "");
      if (title) b.title = title;
      return b;
    };
    const head = el("div", "poe-md-head");
    head.append(el("span", "poe-md-title", "Character Compare " + VERSION), btn("toggle", "–", "poe-md-min", false, "Minimize"));
    const body = el("div", "poe-md-body");
    body.append(
      el("div", "poe-md-char"),
      el("div", "poe-md-mine"),
      btn("mine", "Set as mine", "", true),
      btn("compare", "Compare with mine", "", true),
      btn("copy", "Copy as Markdown", "poe-md-secondary", true),
      btn("dump", "Dump raw data", "poe-md-secondary poe-md-small", false),
      el("div", "poe-md-msg"),
      el("div", "poe-md-status")
    );
    panel.append(head, body);
    panel.addEventListener("click", (ev) => {
      const b = ev.target.closest && ev.target.closest("button");
      if (!b) return;
      const a = b.getAttribute("data-act");
      if (a === "toggle") { panel.classList.toggle("poe-md-collapsed"); return; }
      act(a);
    });
    document.body.appendChild(panel);
    refresh();
  }

  // poe.ninja is a single-page app: refresh when the URL changes
  let lastUrl = location.href;
  setInterval(() => { if (location.href !== lastUrl) { lastUrl = location.href; refresh(); } }, 800);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", buildPanel);
  else buildPanel();
})();
