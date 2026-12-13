// Content script for Mobalytics PoE2 character pages
// (https://mobalytics.gg/poe-2/profile/<account>/characters/<name>). Loaded on every
// mobalytics.gg/poe-2 page because the site moves between pages without reloading;
// the button is enabled only on a character page.
//
// Stopgap until GGG OAuth character import works. Strictly click-only and local:
// - Nothing runs until you click "Copy as Markdown" on a page you opened yourself.
// - It reads only this page: the data the page embedded when it loaded, and the item
//   tooltips the page draws when an item is hovered.
// - No requests to Mobalytics or anywhere else, no crawling, no background or scheduled work.
// - The result goes to your clipboard; nothing is stored.
// Mobalytics' terms restrict automated extraction: this is for manual, personal use only.
// To remove the feature: delete this file and its content_scripts entry in manifest.json.
var PoeMoba = (function () {
  "use strict";

  const STATE_PREFIX = "window.__PRELOADED_STATE__=";

  // "/poe-2/profile/<account>/characters/<name>" -> { account, name }
  function pageCharacter(pathname) {
    const m = /^\/poe-2\/profile\/([^/]+)\/characters\/([^/?#]+)/.exec(pathname || "");
    if (!m) return null;
    return { account: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]) };
  }

  // The page's inline <script> text -> state object, or null. The assignment may follow
  // whitespace or other statements in the same script.
  function parseStateText(text) {
    if (typeof text !== "string") return null;
    const i = text.indexOf(STATE_PREFIX);
    if (i < 0 || text.slice(0, i).trim().length && !/[;\n]\s*$/.test(text.slice(0, i))) return null;
    const t = text.slice(i + STATE_PREFIX.length).trim();
    const tries = [t.endsWith(";") ? t.slice(0, -1) : t];
    const end = t.indexOf(";window.");
    if (end > 0) tries.push(t.slice(0, end));
    for (const x of tries) { try { return JSON.parse(x); } catch (e) { /* next */ } }
    return null;
  }

  // Every dehydrated query ({ queryKey: [...], state: { data } }) anywhere in the state.
  // The usual place is poe2State.apollo.graphqlV2.queries, but the layout differs between
  // visits (Firefox users saw none there), so the whole state is searched.
  function allQueries(state) {
    const out = [];
    const seen = new Set();
    const walk = (o, depth) => {
      if (!o || typeof o !== "object" || depth > 12 || seen.has(o)) return;
      seen.add(o);
      if (Array.isArray(o.queryKey) && o.state) { out.push(o); return; }
      if (Array.isArray(o)) o.forEach((x) => walk(x, depth + 1));
      else Object.keys(o).forEach((k) => walk(o[k], depth + 1));
    };
    walk(state, 0);
    return out;
  }

  // Deep search for the first object that passes test (depth-limited).
  function findDeep(o, test, depth, seen) {
    seen = seen || new Set();
    if (!o || typeof o !== "object" || (depth || 0) > 14 || seen.has(o)) return null;
    seen.add(o);
    if (test(o)) return o;
    for (const k of Object.keys(o)) {
      const r = findDeep(o[k], test, (depth || 0) + 1, seen);
      if (r) return r;
    }
    return null;
  }

  // Finds the character query for this account + name in the embedded state.
  // Returns { character, history } or null (for example after in-page navigation).
  function findCharacter(state, want) {
    const list = allQueries(state);
    for (const q of list) {
      const key = q && q.queryKey;
      if (!Array.isArray(key) || key[0] !== "poe-2-live-build-character") continue;
      if (want && String(key[2]).toLowerCase() !== want.name.toLowerCase()) continue;
      const data = q.state && q.state.data;
      const parts = Array.isArray(data) ? data : [data];
      for (const d of parts) {
        const p = d && d.poe2 && d.poe2.profiles && d.poe2.profiles.userProfile && d.poe2.profiles.userProfile.profile;
        const pd = p && p.data;
        if (pd && pd.character && pd.character.build) return { character: pd.character, history: pd.history || [] };
      }
    }
    return null;
  }

  // "magnified-area-ii" -> "Magnified Area II"
  const SMALL = { of: 1, the: 1, and: 1, on: 1, to: 1, in: 1, a: 1 };
  function titleFromSlug(slug) {
    return String(slug || "").split("-").filter(Boolean).map((w, i) => {
      if (/^(i|ii|iii|iv|v|vi)$/.test(w)) return w.toUpperCase();
      if (i > 0 && SMALL[w]) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(" ");
  }

  // Slot names follow the poe.ninja export so the builder's import reads them the same way.
  const SLOTS = [
    ["mainHand.set1", "Weapon"], ["offHand.set1", "Offhand"],
    ["mainHand.set2", "Weapon2"], ["offHand.set2", "Offhand2"],
    ["mainHand.set3", "Weapon3"], ["offHand.set3", "Offhand3"],
    ["helmet", "Helm"], ["body", "BodyArmour"], ["gloves", "Gloves"], ["boots", "Boots"],
    ["belt", "Belt"], ["amulet", "Amulet"], ["leftRing", "Ring"], ["rightRing", "Ring2"], ["extraRing", "Ring3"]
  ];
  const FLASKS = [["flask1", "Flask"], ["flask2", "Flask2"], ["charm1", "Charm"], ["charm2", "Charm2"], ["charm3", "Charm3"]];

  function pick(obj, path) {
    return path.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : null), obj);
  }

  // Equipment entries in export order: [{ key, slot, entry }]
  function equipmentList(eq) {
    const out = [];
    SLOTS.concat(FLASKS).forEach(([path, slot]) => {
      const entry = pick(eq || {}, path);
      if (entry && entry.commonItem) out.push({ key: path, slot: slot, entry: entry, flask: FLASKS.some((f) => f[0] === path) });
    });
    return out;
  }

  // Trade search values the page carries for an item: { implicit: [n], explicit: [n] }.
  // The minimum of each stat filter is the item's own roll.
  function tradeValues(ci) {
    const out = { implicit: [], explicit: [] };
    let q = null;
    try { q = JSON.parse((ci.poe2TradeRequest && ci.poe2TradeRequest.query) || "null"); } catch (e) { q = null; }
    const groups = (q && q.query && q.query.stats) || [];
    groups.forEach((g) => (g.filters || []).forEach((f) => {
      const kind = String(f.id || "").split(".")[0];
      const v = f.value && typeof f.value.min === "number" ? f.value.min : null;
      if (v != null && out[kind]) out[kind].push(v);
    }));
    return out;
  }

  // "(21-26)% increased maximum Energy Shield" + roll 24 -> "24% increased maximum Energy Shield".
  // Only lines with a single range are filled. A roll is placed when it is the only unused one
  // that fits a line; repeated, so a line that fits one roll frees up the choice for the others.
  // Lines that stay ambiguous keep their range.
  const RANGE = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g;
  function rangeOf(line) {
    const ranges = line.match(RANGE) || [];
    if (ranges.length !== 1) return null;
    const m = /\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/.exec(ranges[0]);
    return { text: ranges[0], lo: Math.min(+m[1], +m[2]), hi: Math.max(+m[1], +m[2]) };
  }
  function fillRolls(lines, values) {
    const out = lines.slice();
    const used = {};
    const open = lines.map((l, i) => (rangeOf(l) ? i : -1)).filter((i) => i >= 0);
    let progress = true;
    while (progress) {
      progress = false;
      for (const li of open.slice()) {
        const r = rangeOf(lines[li]);
        const fits = [];
        values.forEach((v, i) => { if (!used[i] && v >= r.lo && v <= r.hi) fits.push(i); });
        const distinct = fits.map((i) => values[i]).filter((v, j, a) => a.indexOf(v) === j);
        if (distinct.length !== 1) continue;
        used[fits[0]] = true;
        out[li] = lines[li].replace(r.text, String(values[fits[0]]));
        open.splice(open.indexOf(li), 1);
        progress = true;
      }
    }
    return out;
  }

  function countFits(tip, tv) {
    if (!tip) return -1;
    let n = 0;
    ["implicit", "explicit"].forEach((k) => (tip[k] || []).forEach((l) => {
      const r = rangeOf(l.text);
      if (r && tv[k].some((v) => v >= r.lo && v <= r.hi)) n++;
    }));
    return n;
  }

  // Item -> the shape PoeCore.normalize makes from poe.ninja items.
  // tip: { implicit: [{text, tier}], explicit: [{text, tier}] } read from the page's tooltip, or null.
  function toItem(e, tip) {
    const ci = e.entry.commonItem;
    const nAffix = (ci.prefixes || []).length + (ci.suffixes || []).length;
    const rarity = ci.isUnique ? "Unique" : nAffix > 2 ? "Rare" : nAffix > 0 ? "Magic" : "Normal";
    const mods = {};
    const tv = tradeValues(ci);
    if (tip) {
      ["implicit", "explicit"].forEach((k) => {
        // Mobalytics repeats some implicit lines (charms) in the explicit list: drop those copies.
        const src = k === "explicit" ? (tip.explicit || []).filter((l) => !(tip.implicit || []).some((i) => i.text === l.text)) : tip[k] || [];
        const filled = fillRolls(src.map((l) => l.text), tv[k]);
        const lines = src.map((l, i) => filled[i] + (l.tier ? " (" + l.tier + ")" : ""));
        if (lines.length) mods[k] = lines;
      });
    } else {
      // No tooltip on screen (for example weapon set 2 not shown): keep Mobalytics' mod ids.
      const ids = (ci.prefixes || []).concat(ci.suffixes || []).map((a) => a && a.slug).filter(Boolean);
      if (ids.length) mods.explicit = ["Mod ids (text not shown on the page): " + ids.join(", ")];
    }
    const runeNames = (e.entry.runes || []).map((r) => r && r.slug).filter(Boolean).map(titleFromSlug);
    const runeLines = tip && tip.rune ? tip.rune.map((l) => l.text) : [];
    if (runeLines.length || runeNames.length) mods.rune = runeLines.length ? runeLines : runeNames;
    if (e.entry.anointment) {
      const a = e.entry.anointment;
      mods.enchant = [typeof a === "string" ? a : a.name || titleFromSlug(a.slug)];
    }
    const stat = (name) => ((ci.stats || []).find((s) => s && s.name === name) || {}).value;
    return {
      slot: e.slot,
      name: ci.isUnique ? ci.name : "",
      base: ci.isUnique ? (tip && tip.base) || titleFromSlug(ci.itemClassSlug) : ci.name,
      rarity: rarity,
      corrupted: false,
      ilvl: Number(stat("Item Level")) || null,
      properties: [],
      mods: mods
    };
  }

  function nodeIds(tree) {
    return ((tree && tree.selectedSlugs) || []).map((s) => String(s).replace(/^node-/, "")).filter((s) => /^\d+$/.test(s));
  }

  // Keystone names from the bundled tree data (PoeTree), if loaded.
  function keystonesOf(ids) {
    const all = typeof PoeTree !== "undefined" ? PoeTree : null;
    if (!all) return [];
    const vers = Object.keys(all).sort();
    const t = all[vers[vers.length - 1]] || {};
    return ids.map((id) => t[id]).filter((n) => n && n[1] === "K").map((n) => n[0]);
  }

  // Embedded character + tooltips -> the v2 character object PoeCore.characterMarkdown renders.
  function toCharacter(found, want, tips, pageUrl) {
    const ch = found.character;
    const b = ch.build || {};
    const pt = b.passiveTree || {};
    const main = nodeIds(pt.mainTree), set1 = nodeIds(pt.set1Tree), set2 = nodeIds(pt.set2Tree), asc = nodeIds(pt.ascendancyTree);
    const ids = main.concat(set1, set2, asc).filter((v, i, a) => a.indexOf(v) === i);
    const gems = ((b.skillGems || {}).gems || []).map((g) => ({
      actives: [{ name: (g.activeSkill && g.activeSkill.name) || titleFromSlug(g.activeSkill && g.activeSkill.gemSlug), level: (g.activeSkill && g.activeSkill.level) || 0, quality: 0 }],
      supports: (g.subSkills || []).filter((s) => s && s.gemType === "SUPPORT").map((s) => titleFromSlug(s.gemSlug)),
      dps: []
    }));
    const eq = equipmentList(b.equipment);
    const items = eq.map((e) => toItem(e, tips ? tips[e.key] : null));
    const cls = ch.class || {};
    const last = (found.history || [])[0];
    const nul = { value: null, over: null, max: null };
    return {
      v: 2,
      source: "Mobalytics",
      name: want.name,
      account: want.account,
      league: ch.league || null,
      class: cls.ascendancy || cls.name || null,
      level: ch.level || null,
      updated: last && last.date ? last.date : null,
      pageUrl: pageUrl || null,
      capturedAt: new Date().toISOString(),
      mainDps: null,
      stats: {
        ehp: null, life: null, energyShield: null, mana: null, spirit: null, ward: null, armour: null, evasion: null,
        physReduction: null, movementSpeed: null, blockChance: null, str: null, dex: null, int: null,
        res: { fire: nul, cold: nul, lightning: nul, chaos: nul },
        maxHit: { physical: null, fire: null, cold: null, lightning: null, chaos: null },
        esRecharge: null, manaRegen: null, charges: {}, itemRarity: null
      },
      skills: gems,
      items: items.filter((it, i) => !eq[i].flask),
      flasks: items.filter((it, i) => eq[i].flask),
      jewels: [],
      keystones: keystonesOf(ids),
      passives: { ids: ids, named: null, counts: { passives: main.length + set1.length + set2.length, ascendancy: asc.length }, tree: "Mobalytics (tree version not given)" }
    };
  }


  // ---------- build guides and text guides (0.5.2) ----------
  // Pages: /poe-2/builds/<slug>, /poe-2/guides/<slug>, /poe-2/profile/<author>/builds/<slug>.
  // The page embeds the whole guide as a "document": a tree of widgets, rich text in Lexical JSON.
  function pageDocument(pathname) {
    const p = String(pathname || "").replace(/\/+$/, "");
    let m = /^\/poe-2\/(builds|guides)\/([^/?#]+)$/.exec(p);
    if (m) return { kind: m[1] === "builds" ? "build" : "guide", slug: decodeURIComponent(m[2]) };
    m = /^\/poe-2\/profile\/[^/]+\/(builds|guides)\/([^/?#]+)$/.exec(p);
    if (m) return { kind: m[1] === "builds" ? "build" : "guide", slug: decodeURIComponent(m[2]) };
    return null;
  }

  // The guide document for this page's slug. Looks in the query keyed by the slug first,
  // then in any query whose document has that slug.
  function findDocument(state, want) {
    const list = allQueries(state);
    const docOf = (q) => {
      const data = q && q.state && q.state.data;
      for (const d of Array.isArray(data) ? data : [data]) {
        const docs = d && d.game && d.game.documents;
        const doc = docs && ((docs.userGeneratedDocumentBySlug || {}).data || (docs.staticDocumentBySlug || {}).data);
        if (doc && Array.isArray(doc.content)) return doc;
      }
      return null;
    };
    for (const q of list) {
      const key = q && q.queryKey;
      if (!Array.isArray(key) || !key.some((k) => String(k) === want.slug)) continue;
      const doc = docOf(q);
      if (doc) return doc;
    }
    for (const q of list) {
      const doc = docOf(q);
      if (doc && String(doc.slugifiedName || "").toLowerCase() === String(want.slug).toLowerCase()) return doc;
    }
    const slug = String(want.slug).toLowerCase();
    return findDeep(state, (o) => Array.isArray(o.content) && String(o.slugifiedName || "").toLowerCase() === slug);
  }

  const SITE = "https://mobalytics.gg";
  const absUrl = (u) => (/^https?:\/\//.test(u || "") ? u : u && u.charAt(0) === "/" ? SITE + u : u || "");

  // Lexical rich text -> Markdown. Headings inside a section become ###, game items/gems become their names.
  function lexicalToMd(value) {
    const root = value && (value.root || (value.value && value.value.root));
    if (!root) return "";
    const inline = (nodes) => (nodes || []).map((n) => {
      if (!n) return "";
      if (n.type === "text") {
        let t = String(n.text || "");
        if (!t.trim()) return t;
        if (n.format & 1) t = "**" + t.trim() + "**" + (/\s$/.test(t) ? " " : "");
        else if (n.format & 2) t = "*" + t.trim() + "*" + (/\s$/.test(t) ? " " : "");
        return t;
      }
      if (n.type === "linebreak") return "\n";
      if (n.type === "link" || n.type === "autolink") {
        const label = inline(n.children).trim();
        const url = absUrl(n.url);
        return url ? "[" + (label || url) + "](" + url + ")" : label;
      }
      if (n.type === "static-data-widget") return n.label || n.id || "";
      if (n.type === "image") return n.src ? "![" + (n.alt || "image") + "](" + absUrl(n.src) + ")" : "";
      return inline(n.children);
    }).join("");
    const out = [];
    const block = (n, depth) => {
      if (!n) return;
      if (n.type === "heading") { const t = inline(n.children).trim(); if (t) out.push("", "### " + t.replace(/\*\*/g, ""), ""); return; }
      if (n.type === "list") {
        (n.children || []).forEach((li, i) => {
          const sub = (li.children || []).filter((c) => c && c.type === "list");
          const text = inline((li.children || []).filter((c) => !(c && c.type === "list"))).trim();
          if (text) out.push("  ".repeat(depth) + (n.listType === "number" ? (i + 1) + ". " : "- ") + text.replace(/\n+/g, " "));
          sub.forEach((s) => block(s, depth + 1));
        });
        return;
      }
      if (n.type === "quote") { const t = inline(n.children).trim(); if (t) out.push("", "> " + t.replace(/\n/g, "\n> "), ""); return; }
      if (n.type === "paragraph") { const t = inline(n.children).trim(); if (t) out.push("", t, ""); return; }
      if (n.children) n.children.forEach((c) => block(c, depth)); else { const t = inline([n]).trim(); if (t) out.push("", t, ""); }
    };
    (root.children || []).forEach((c) => block(c, 0));
    return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  // Every rich-text field of a widget (content, description...), in field order.
  function widgetText(data) {
    return Object.keys(data || {}).map((k) => {
      const v = data[k];
      return v && typeof v === "object" && (v.root || (v.value && v.value.root)) ? lexicalToMd(v) : "";
    }).filter(Boolean).join("\n\n");
  }

  const EQUIP_ORDER = [["mainHand", "Weapon"], ["offHand", "Offhand"], ["helmet", "Helmet"], ["body", "Body armour"], ["gloves", "Gloves"], ["boots", "Boots"],
    ["belt", "Belt"], ["amulet", "Amulet"], ["leftRing", "Ring"], ["rightRing", "Ring 2"], ["extraRing", "Ring 3"],
    ["flask1", "Flask"], ["flask2", "Flask 2"], ["charm1", "Charm"], ["charm2", "Charm 2"], ["charm3", "Charm 3"]];

  function variantGear(eq) {
    const lines = [];
    const add = (label, e) => {
      const ci = e && e.commonItem;
      if (!ci || !ci.name) return;
      const runes = (e.runes || []).map((r) => r && r.slug).filter(Boolean).map(titleFromSlug);
      lines.push("- " + label + ": " + ci.name + (ci.isUnique ? " (unique)" : "") + (runes.length ? " — runes: " + runes.join(", ") : ""));
    };
    EQUIP_ORDER.forEach(([k, label]) => {
      const e = eq && eq[k];
      if (!e) return;
      if (e.commonItem) add(label, e);
      ["set1", "set2", "set3"].forEach((s, i) => { if (e[s]) add(label + (i ? " (set " + (i + 1) + ")" : ""), e[s]); });
    });
    return lines;
  }

  function variantSkills(sg) {
    const names = {};
    ((sg && sg.priorityGems) || []).forEach((g) => { if (g && g.gemSlug && g.name) names[g.gemSlug] = g.name; });
    return ((sg && sg.gems) || []).map((g) => {
      const a = g.activeSkill || {};
      const sup = (g.subSkills || []).filter((s) => s && s.gemType === "SUPPORT").map((s) => names[s.gemSlug] || titleFromSlug(s.gemSlug));
      const name = a.name || names[a.gemSlug] || titleFromSlug(a.gemSlug);
      return name ? "- " + name + (sup.length ? " — " + sup.join(", ") : "") : null;
    }).filter(Boolean);
  }

  function variantPassives(pt) {
    const lines = [];
    const names = (t) => ((t && t.priorityList) || []).map((p) => p && p.name).filter(Boolean);
    const count = (t) => ((t && t.selectedSlugs) || []).length;
    const main = names(pt && pt.mainTree), asc = names(pt && pt.ascendancyTree);
    if (count(pt && pt.mainTree)) lines.push("- Passive points shown: " + count(pt.mainTree) + (count(pt.ascendancyTree) ? ", ascendancy: " + count(pt.ascendancyTree) : ""));
    if (main.length) lines.push("- Key passives, in the author's order: " + main.join(", "));
    if (asc.length) lines.push("- Ascendancy: " + asc.join(", "));
    return lines;
  }

  // Document -> Markdown. Starts with a credit block (author, title, link, dates); build variants
  // (leveling stages) become "## <variant>" sections with skills, gear and passives as list lines.
  function documentMarkdown(doc, pageUrl, copiedAt, kind) {
    const d = doc.data || {};
    const title = d.name || doc.slugifiedName || "Mobalytics guide";
    const author = (doc.author && (doc.author.name || (doc.author.user && doc.author.user.displayName))) || "unknown author";
    const links = ((doc.author && doc.author.links) || []).map((l) => l && l.url).filter(Boolean);
    const tags = ((doc.tags && doc.tags.data) || []).map((t) => t && t.name).filter(Boolean);
    const day = (s) => (s ? String(s).slice(0, 10) : null);
    const byId = {};
    doc.content.forEach((c) => { if (c && c.id) byId[c.id] = c; });
    const variants = {};
    ((d.buildVariants && d.buildVariants.values) || []).forEach((v) => { if (v && v.id) variants[v.id] = v; });
    const isBuild = kind ? kind === "build" : doc.type === "builds";

    const L = [];
    L.push("# " + title);
    L.push("");
    L.push("> Credit: this " + (isBuild ? "build guide" : "guide") + " is the work of **" + author + "**, published on Mobalytics. All rights stay with the author. Copied by hand for personal reference; read and support the original: " + pageUrl);
    L.push("");
    L.push("- Source: " + pageUrl);
    L.push("- Author: " + author + (links.length ? " (" + links.join(", ") + ")" : ""));
    if (tags.length) L.push("- Tags: " + tags.join(", "));
    if (day(doc.updatedAt)) L.push("- Last updated by the author: " + day(doc.updatedAt));
    L.push("- Copied: " + day(copiedAt) + " with the PoE2 Character Compare extension");
    if (d.pobCode) L.push("- Path of Building code: " + String(d.pobCode).trim());

    const SKIP = /Comments|PromoBanner|TableOfContent|DiscoveryPreview|DocumentsFeed|LiveCharacters|Tracking|ImportCharacter|BuildPlannerExport|PoBImport|LootFilter|AtlasTree|VideoAd|UgWidgetHeader/;
    const seen = {};
    let inVariant = false;
    const walk = (id) => {
      const c = byId[id];
      if (!c || seen[id]) return;
      seen[id] = true;
      const t = c.__typename || "";
      const data = c.data || {};
      if (/Video/.test(t) && data.videoUrl) { L.push("", "Video: " + absUrl(data.videoUrl)); return; }
      if (/ContentVariants/.test(t)) {
        (data.childrenVariants || []).forEach((v) => {
          L.push("", "## " + (v.title || "Variant"), "");
          const desc = v.description ? lexicalToMd(v.description) : "";
          if (desc) L.push(desc, "");
          inVariant = variants[v.id] || null;
          (v.childrenIds || []).forEach(walk);
          inVariant = false;
        });
        return;
      }
      if (/StrengthsAndWeaknesses/.test(t)) {
        L.push("", "## " + (data.title || "Strengths and weaknesses"), "");
        const s = data.strengths ? lexicalToMd(data.strengths) : "", w = data.weaknesses ? lexicalToMd(data.weaknesses) : "";
        if (s) L.push("**Strengths**", "", s, "");
        if (w) L.push("**Weaknesses**", "", w, "");
        return;
      }
      if (!SKIP.test(t)) {
        const v = inVariant;
        if (v && /SkillGems/.test(t)) { const x = variantSkills(v.skillGems); if (x.length) L.push("**Skill gems**", "", ...x, ""); }
        if (v && /Equipment/.test(t)) { const x = variantGear(v.equipment); if (x.length) L.push("**Gear**", "", ...x, ""); }
        if (v && /PassiveTree/.test(t)) { const x = variantPassives(v.passiveTree); if (x.length) L.push("**Passive tree**", "", ...x, ""); }
        if (v && /QuestRewards/.test(t)) return;
        const text = widgetText(data);
        if (text) {
          if (!v && data.title) L.push("", "## " + data.title, "");
          else if (v && data.title && !/SkillGems|Equipment|PassiveTree/.test(t)) L.push("**" + data.title + "**", "");
          L.push(text, "");
        }
      }
      (data.childrenIds || []).forEach(walk);
    };
    walk("root");
    L.push("", "---", "Source: " + pageUrl + " — by " + author + " (Mobalytics). Personal reference copy; Mobalytics' terms allow personal, non-commercial use only.");
    return L.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  // Fallback when the page data has no character: the page as shown (body) plus the item
  // tooltips read from it ([{ name, base, rune, implicit, explicit }]), with credit and source.
  function screenCharacterMarkdown(o) {
    const L = [
      "# " + o.name, "",
      "> Credit: this character belongs to **" + o.account + "**, published on Mobalytics. Copied by hand for personal reference: " + o.url, "",
      "- Source: " + o.url,
      "- Copied: " + String(o.date).slice(0, 10) + " with the PoE2 Character Compare extension, from the page as shown", "",
      o.body
    ];
    if (o.items.length) L.push("", "## Items (from the page's tooltips)");
    o.items.forEach((it) => {
      L.push("- **" + it.name + "**" + (it.base && it.base !== it.name ? ", " + it.base : ""));
      ["rune", "implicit", "explicit"].forEach((k) => (it[k] || []).forEach((l) =>
        L.push("  - " + (k === "explicit" ? "" : "[" + k + "] ") + l.text + (l.tier ? " (" + l.tier + ")" : ""))));
    });
    L.push("", "---", "Source: " + o.url + " — " + o.account + " (Mobalytics). Personal reference copy; Mobalytics' terms allow personal, non-commercial use only.");
    return L.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  return { screenCharacterMarkdown, pageCharacter, parseStateText, findCharacter, titleFromSlug, equipmentList, tradeValues, fillRolls, countFits, toItem, toCharacter,
    pageDocument, findDocument, lexicalToMd, documentMarkdown, allQueries };
})();

if (typeof module !== "undefined" && module.exports) module.exports = PoeMoba;

// ---------- page part: panel, tooltips, clipboard ----------
(() => {
  if (typeof document === "undefined" || typeof location === "undefined") return;
  const api = globalThis.browser || globalThis.chrome;
  const VERSION = "v" + ((api && api.runtime && api.runtime.getManifest && api.runtime.getManifest().version) || "");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // The page's embedded state. First from its inline script; if that is gone (the page may
  // drop it after start-up), from the page's own window.__PRELOADED_STATE__ (Firefox gives
  // content scripts read access to it through wrappedJSObject). lastSource says which worked.
  let lastSource = "none";
  function readState() {
    let first = null;
    for (const x of Array.from(document.scripts)) {
      const t = x.textContent || "";
      if (t.indexOf("__PRELOADED_STATE__=") < 0) continue;
      const st = PoeMoba.parseStateText(t);
      if (!st) continue;
      if (PoeMoba.allQueries(st).length) { lastSource = "script"; return st; }
      first = first || st;
    }
    try {
      const w = window.wrappedJSObject;
      const v = w && w.__PRELOADED_STATE__;
      if (v) {
        const st = JSON.parse(w.JSON.stringify(v));
        if (PoeMoba.allQueries(st).length || !first) { lastSource = "window"; return st; }
      }
    } catch (e) {
      console.warn("[PoE2 Character Compare] reading window.__PRELOADED_STATE__ failed:", e);
    }
    lastSource = first ? "script" : "none";
    return first;
  }

  function stateInfo(state) {
    const q = PoeMoba.allQueries(state);
    const keys = state && typeof state === "object" ? Object.keys(state).join(",") : "-";
    const p2 = state && state.poe2State && typeof state.poe2State === "object" ? Object.keys(state.poe2State).join(",") : "-";
    return "page data: " + lastSource + ", " + q.length + " queries; keys " + keys + "; poe2State " + p2;
  }

  function hover(el, on) {
    const names = on ? ["pointerover", "pointerenter", "mouseover", "mouseenter", "mousemove"] : ["pointerout", "pointerleave", "mouseout", "mouseleave"];
    names.forEach((n) => el.dispatchEvent(new MouseEvent(n, { bubbles: true, view: window })));
  }

  // Tooltip root: the box that shows the item name and is not inside the equipment grid.
  function findTooltip(name, img) {
    const ps = Array.from(document.querySelectorAll("p")).filter((p) => p.textContent.trim() === name);
    for (const p of ps) {
      let el = p;
      for (let i = 0; i < 8 && el && el !== document.body; i++) {
        el = el.parentElement;
        if (el && el.contains(p) && !el.contains(img) && /Find on PoE2 Trade/.test(el.textContent)) return el;
      }
    }
    return null;
  }

  // Mod lines from a tooltip: spans whose own text is the line, with an optional tier tag (P5, S3).
  // Each line sits in its own row; rows are grouped by their parent. Rows with an icon are rune
  // effects. Of the other groups, with two or more the first is the implicit one.
  function readTooltip(root) {
    const groups = [];
    root.querySelectorAll("span").forEach((sp) => {
      const own = Array.from(sp.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
      if (!own || sp.closest("p, button, a")) return;
      if (/^[PS]\d+$/.test(own)) return;
      const tagEl = Array.from(sp.children).find((c) => /^[PS]\d+$/.test(c.textContent.trim()));
      const row = sp.closest("div");
      const box = row && row.parentElement;
      const rune = !!(row && row.querySelector("img"));
      let g = groups.find((x) => x.box === box);
      if (!g) { g = { box: box, rune: rune, lines: [] }; groups.push(g); }
      g.lines.push({ text: own, tier: tagEl ? tagEl.textContent.trim() : null });
    });
    const heads = Array.from(root.querySelectorAll("p")).slice(0, 2).map((p) => p.textContent.trim());
    const runes = groups.filter((g) => g.rune).reduce((a, g) => a.concat(g.lines), []);
    const rest = groups.filter((g) => !g.rune);
    if (!runes.length && !rest.length) return null;
    return {
      base: heads[1] || null,
      rune: runes,
      implicit: rest.length > 1 ? rest[0].lines : [],
      explicit: (rest.length > 1 ? rest.slice(1) : rest).reduce((a, g) => a.concat(g.lines), [])
    };
  }

  async function tooltipFor(img, name) {
    hover(img, true);
    let tip = null;
    for (let i = 0; i < 12 && !tip; i++) {
      await sleep(100);
      const root = findTooltip(name, img);
      if (root) tip = readTooltip(root);
    }
    hover(img, false);
    await sleep(60);
    return tip;
  }

  // Hovers each item shown on the page once and reads its tooltip. Items that share an icon
  // (two of the same ring base) are matched to the tooltip whose ranges fit their rolls best.
  async function readTooltips(found) {
    const eq = PoeMoba.equipmentList((found.character.build || {}).equipment);
    const tips = {};
    const byIcon = {};
    eq.forEach((e) => { const u = e.entry.commonItem.iconURL; (byIcon[u] = byIcon[u] || []).push(e); });
    for (const url of Object.keys(byIcon)) {
      const imgs = Array.from(document.querySelectorAll("img")).filter((i) => i.getAttribute("src") === url);
      const entries = byIcon[url];
      const read = [];
      for (const img of imgs.slice(0, 4)) read.push(await tooltipFor(img, entries[0].entry.commonItem.name));
      const taken = {};
      entries.forEach((e) => {
        const tv = PoeMoba.tradeValues(e.entry.commonItem);
        let best = -1, bestScore = -1;
        read.forEach((t, i) => {
          if (taken[i] || !t) return;
          const sc = PoeMoba.countFits(t, tv);
          if (sc > bestScore) { best = i; bestScore = sc; }
        });
        if (best >= 0) { taken[best] = true; tips[e.key] = read[best]; }
      });
    }
    return tips;
  }

  // Without page data the item names are unknown, so every picture is hovered once and
  // whatever item tooltip appears for it is read.
  async function screenItems(main) {
    const imgs = Array.from(main.querySelectorAll("img")).filter((i) => i.offsetWidth >= 20 && !i.closest("a[href]")).slice(0, 60);
    const items = [];
    const seen = {};
    for (let n = 0; n < imgs.length; n++) {
      flash("Reading item tooltips… " + (n + 1) + "/" + imgs.length, true);
      const img = imgs[n];
      const before = new Set(document.querySelectorAll("p"));
      hover(img, true);
      let tip = null, name = "";
      for (let i = 0; i < 4 && !tip; i++) {
        await sleep(90);
        for (const p of Array.from(document.querySelectorAll("p")).filter((x) => !before.has(x))) {
          name = p.textContent.trim();
          const root = name && findTooltip(name, img);
          if (root) { tip = readTooltip(root); if (tip) break; }
        }
      }
      hover(img, false);
      await sleep(40);
      if (!tip) continue;
      const key = JSON.stringify([name, tip]);
      if (!seen[key]) items.push(Object.assign({ name: name }, tip));
      seen[key] = true;
    }
    return items;
  }

  async function characterFromScreen(want) {
    const main = document.querySelector("main");
    if (!main) return null;
    const body = domMarkdown(main);
    const items = await screenItems(main);
    if (body.length < 200 && !items.length) return null;
    return PoeMoba.screenCharacterMarkdown({ name: want.name, account: want.account, url: location.origin + location.pathname,
      date: new Date().toISOString(), body: body, items: items });
  }

  // Clipboard write. Firefox may refuse it after the long tooltip read (the click no longer
  // counts as a user action), so the caller also shows the result box with its own Copy button.
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      console.warn("[PoE2 Character Compare] clipboard.writeText failed:", e);
      return copyBySelection(text);
    }
  }

  function copyBySelection(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  // ---------- panel ----------
  let panel = null;
  let msgTimer = null;
  let busy = false;
  let lastMd = "";
  let lastName = "";

  function flash(text, keep) {
    if (!panel) return;
    const el = panel.querySelector(".poe-md-msg");
    el.textContent = text;
    el.style.display = "block";
    clearTimeout(msgTimer);
    if (!keep) msgTimer = setTimeout(() => { el.style.display = "none"; }, 5000);
  }

  function refresh() {
    if (!panel) return;
    const want = PoeMoba.pageCharacter(location.pathname);
    const doc = want ? null : PoeMoba.pageDocument(location.pathname);
    panel.querySelector(".poe-md-char").textContent = want ? want.name
      : doc ? (doc.kind === "build" ? "Build guide" : "Guide") + " (credit and source link included)"
      : "Open a character, build guide or guide page to copy it.";
    panel.querySelector('button[data-act="copy"]').disabled = !(want || doc) || busy;
  }

  // Shows the Markdown in the panel with Copy and Download buttons, so it can always be taken
  // by hand even when the browser refused the automatic clipboard write.
  function showResult(md, name) {
    lastMd = md;
    lastName = name;
    const box = panel.querySelector(".poe-md-result");
    box.querySelector("textarea").value = md;
    box.style.display = "flex";
  }

  function downloadMd() {
    if (!lastMd) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lastMd], { type: "text/markdown" }));
    a.download = (lastName || "mobalytics").replace(/[^\w.-]+/g, "_") + ".md";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  // Runs inside the click, so the browser treats it as the user's own copy.
  function copyAgain() {
    if (!lastMd) return;
    const ta = panel.querySelector(".poe-md-result textarea");
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    if (ok) return flash("Markdown copied");
    navigator.clipboard.writeText(lastMd).then(
      () => flash("Markdown copied"),
      () => flash("The browser blocked the clipboard. The text is selected: press Ctrl+C, or use Download .md.", true));
  }

  // Fallback when the page data has no guide (Firefox gets pages whose embedded data is
  // empty; the guide is loaded later): turn the guide as shown on screen into Markdown.
  // Only what is rendered is copied, so for build guides just the build variant on screen.
  const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, SVG: 1, svg: 1, IFRAME: 1, BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, NAV: 1, VIDEO: 1, CANVAS: 1 };
  const BLOCK_TAGS = { DIV: 1, P: 1, SECTION: 1, ARTICLE: 1, HEADER: 1, FOOTER: 1, UL: 1, OL: 1, TABLE: 1, TBODY: 1, THEAD: 1, BLOCKQUOTE: 1, FIGURE: 1, BR: 1, HR: 1, DL: 1, DT: 1, DD: 1 };
  function domMarkdown(root) {
    const out = [];
    let buf = "";
    const flush = () => { const t = buf.replace(/\s+/g, " ").trim(); if (t && t !== "-") out.push(t); buf = ""; };
    const walk = (n) => {
      if (n.nodeType === 3) { buf += n.textContent; return; }
      if (n.nodeType !== 1) return;
      const el = n;
      if (SKIP_TAGS[el.tagName] || el.id === "poe-md-panel" || el.hidden || el.getAttribute("aria-hidden") === "true") return;
      const h = /^H([1-6])$/.exec(el.tagName);
      if (h) {
        flush();
        const t = el.textContent.replace(/\s+/g, " ").trim();
        if (t) out.push("", "#".repeat(Math.min(+h[1] + 1, 4)) + " " + t, "");
        return;
      }
      if (el.tagName === "LI") { flush(); buf = "- "; el.childNodes.forEach(walk); flush(); return; }
      if (el.tagName === "TR") {
        flush();
        const cells = Array.from(el.children).map((c) => c.textContent.replace(/\s+/g, " ").trim()).filter(Boolean);
        if (cells.length) out.push("| " + cells.join(" | ") + " |");
        return;
      }
      if (el.tagName === "A") {
        const href = el.getAttribute("href") || "";
        const t = el.textContent.replace(/\s+/g, " ").trim();
        if (t && /^https?:\/\//.test(href) && !/mobalytics\.gg/.test(href)) { buf += " [" + t + "](" + href + ") "; return; }
      }
      const block = BLOCK_TAGS[el.tagName];
      if (block) flush();
      el.childNodes.forEach(walk);
      if (block) flush();
    };
    walk(root);
    flush();
    // Drop immediate repeats (labels shown twice for layout).
    const lines = out.filter((l, i) => !(l && l === out[i - 1]));
    return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function documentFromScreen(want) {
    const main = document.querySelector("main");
    if (!main) return null;
    const h1 = main.querySelector("h1");
    const title = h1 ? h1.textContent.replace(/\s+/g, " ").replace(/^PoE 2\s*/, "").trim() : want.slug;
    const a = main.querySelector('a[href*="/poe-2/profile/"]');
    const author = a ? a.textContent.replace(/\s+/g, " ").trim() : "unknown author";
    const body = domMarkdown(main);
    if (body.length < 200) return null;
    const pageUrl = location.origin + location.pathname;
    const isBuild = want.kind === "build";
    const L = [
      "# " + title, "",
      "> Credit: this " + (isBuild ? "build guide" : "guide") + " is the work of **" + author + "**, published on Mobalytics. All rights stay with the author. Copied by hand for personal reference; read and support the original: " + pageUrl, "",
      "- Source: " + pageUrl,
      "- Author: " + author,
      "- Copied: " + new Date().toISOString().slice(0, 10) + " with the PoE2 Character Compare extension, from the page as shown" + (isBuild ? " (only the build variant that was open)" : ""),
      "", body, "",
      "---", "Source: " + pageUrl + " — by " + author + " (Mobalytics). Personal reference copy; Mobalytics' terms allow personal, non-commercial use only."
    ];
    return L.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
  }

  async function copyDocument(want) {
    const state = readState();
    const doc = PoeMoba.findDocument(state, want);
    const pageUrl = location.origin + location.pathname;
    let md = null, fromScreen = false;
    if (doc) md = PoeMoba.documentMarkdown(doc, pageUrl, new Date().toISOString(), want.kind);
    else {
      console.warn("[PoE2 Character Compare] no guide document in page data, copying the page as shown", want, stateInfo(state));
      md = documentFromScreen(want);
      fromScreen = true;
    }
    if (!md) return flash("This page's guide was not found (" + stateInfo(state) + "). Scroll the guide into view, then click again; if it stays, send this message.", true);
    showResult(md, want.slug);
    const ok = await copyText(md);
    const how = fromScreen ? " (from the page as shown" + (want.kind === "build" ? ": only the open build variant" : "") + ")" : "";
    flash(ok ? "Markdown copied, with the author's credit and source link" + how : "Automatic copy was blocked: click Copy below, or Download .md." + how, !ok || fromScreen);
  }

  async function copyCharacter(want) {
    const state = readState();
    const found = PoeMoba.findCharacter(state, want);
    if (!found) {
      console.warn("[PoE2 Character Compare] no character in page data, copying the page as shown", want, stateInfo(state));
      const shown = await characterFromScreen(want);
      if (!shown) return flash("This character's data was not found (" + stateInfo(state) + "). Reload the page (F5) and click again; if it stays, send this message.", true);
      showResult(shown, want.name);
      const copied = await copyText(shown);
      return flash((copied ? "Markdown copied" : "Automatic copy was blocked: click Copy below, or Download .md.") + " (from the page as shown: only what is visible, so switch tabs and copy again for the rest)", true);
    }
    flash("Reading item tooltips…", true);
    const tips = await readTooltips(found);
    const c = PoeMoba.toCharacter(found, want, tips, location.href);
    const md = PoeCore.characterMarkdown(c);
    showResult(md, want.name);
    const ok = await copyText(md);
    const missing = PoeMoba.equipmentList(found.character.build.equipment).filter((e) => !tips[e.key]).length;
    const note = missing ? " (" + missing + " items without mod text: show weapon set 2 and copy again)" : "";
    flash(ok ? "Markdown copied" + note : "Automatic copy was blocked: click Copy below, or Download .md." + note, !ok || !!missing);
  }

  async function copy() {
    if (busy) return;
    const docWant = PoeMoba.pageDocument(location.pathname);
    const want = docWant ? null : PoeMoba.pageCharacter(location.pathname);
    if (!docWant && !want) return flash("Open a character, build guide or guide page first.", true);
    busy = true;
    refresh();
    flash("Working…", true);
    try {
      if (docWant) await copyDocument(docWant);
      else await copyCharacter(want);
    } catch (err) {
      console.error("[PoE2 Character Compare] Mobalytics copy failed:", err);
      flash("Copy failed: " + String((err && err.message) || err), true);
    } finally {
      busy = false;
      refresh();
    }
  }

  function buildPanel() {
    if (document.getElementById("poe-md-panel")) return;
    panel = document.createElement("div");
    panel.id = "poe-md-panel";
    const el = (tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    };
    const btn = (act, text, cls, title) => {
      const b = el("button", cls, text);
      b.type = "button";
      b.setAttribute("data-act", act);
      if (title) b.title = title;
      return b;
    };
    const head = el("div", "poe-md-head");
    head.append(el("span", "poe-md-title", "Character Compare " + VERSION), btn("toggle", "–", "poe-md-min", "Minimize"));
    const body = el("div", "poe-md-body");
    body.append(
      el("div", "poe-md-char"),
      btn("copy", "Copy as Markdown", "", "Reads this page only, when you click, and copies the character for the builder's import"),
      el("div", "poe-md-msg"),
      (() => {
        const box = el("div", "poe-md-result");
        const ta = el("textarea");
        ta.readOnly = true;
        ta.rows = 6;
        const row = el("div", "poe-md-row");
        row.append(btn("again", "Copy", "poe-md-secondary", "Copy the Markdown shown above"), btn("download", "Download .md", "poe-md-secondary"));
        box.append(ta, row);
        return box;
      })(),
      el("div", "poe-md-status", "Manual personal use only. Reads this page when you click; sends nothing.")
    );
    panel.append(head, body);
    panel.addEventListener("click", (ev) => {
      const b = ev.target.closest && ev.target.closest("button");
      if (!b) return;
      const a = b.getAttribute("data-act");
      if (a === "toggle") { panel.classList.toggle("poe-md-collapsed"); return; }
      if (a === "copy") copy();
      if (a === "again") copyAgain();
      if (a === "download") downloadMd();
    });
    document.body.appendChild(panel);
    refresh();
  }

  PoeMoba.page = { readState: readState, readTooltips: readTooltips }; // for testing in the console

  // Mobalytics is a single-page app: show or hide the panel when the URL changes.
  let lastUrl = location.href;
  setInterval(() => { if (location.href !== lastUrl) { lastUrl = location.href; refresh(); } }, 800);

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", buildPanel);
  else buildPanel();
})();
