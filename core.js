// Shared logic: normalize poe.ninja character data and render markdown.
// Used by the content script (bridge.js) and the compare page (compare.js).
var PoeCore = (function () {
  "use strict";

  // "[Allies|Allies] in your [Presence]" -> "Allies in your Presence"
  function clean(s) {
    if (typeof s !== "string") return "";
    return s
      .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
      .replace(/\[([^\]]+)\]/g, "$1")
      // poe.ninja sends some names HTML-escaped ("Investigator&#39;s Silver Charm").
      .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
      .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
      .replace(/&(quot|apos|lt|gt|amp);/g, (m, e) => ({ quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" })[e])
      .replace(/\s+/g, " ")
      .trim();
  }

  function cleanList(a) {
    return Array.isArray(a) ? a.map(clean).filter(Boolean) : [];
  }

  // Find a character model inside any captured JSON body.
  function findCharModel(body) {
    if (!body || typeof body !== "object") return null;
    if (body.charModel && body.charModel.defensiveStats) return body.charModel;
    if (body.defensiveStats && body.items) return body;
    for (const k of Object.keys(body)) {
      const v = body[k];
      if (v && typeof v === "object" && !Array.isArray(v)) {
        if (v.charModel && v.charModel.defensiveStats) return v.charModel;
        if (v.defensiveStats && v.items) return v;
      }
    }
    return null;
  }

  // Build id -> {name, type} from a passive tree JSON, if one was captured.
  function buildTreeIndex(tree) {
    if (!tree || typeof tree !== "object") return null;
    let nodes = tree.nodes || (tree.passiveTree && tree.passiveTree.nodes) || null;
    if (!nodes) return null;
    const idx = {};
    const add = (id, n) => {
      if (!n || typeof n !== "object") return;
      const name = n.name || n.dn;
      if (!name) return;
      let type = "small";
      if (n.isKeystone || n.ks) type = "keystone";
      else if (n.isNotable || n.not) type = "notable";
      else if (n.isMastery || n.m) type = "mastery";
      else if (n.isJewelSocket) type = "jewel";
      if (n.ascendancyName || n.ascendancy) type = "ascendancy";
      idx[String(n.skill != null ? n.skill : id)] = { name: clean(name), type: type };
    };
    if (Array.isArray(nodes)) nodes.forEach((n, i) => add(n && (n.id != null ? n.id : n.skill != null ? n.skill : i), n));
    else Object.keys(nodes).forEach((k) => add(k, nodes[k]));
    return Object.keys(idx).length > 50 ? idx : null;
  }

  function fmtProperty(p) {
    if (!p || !p.name) return null;
    const vals = (p.values || []).map((v) => (Array.isArray(v) ? v[0] : v));
    let name = clean(p.name);
    if (/\{\d+\}/.test(name)) {
      return name.replace(/\{(\d+)\}/g, (m, i) => (vals[+i] != null ? vals[+i] : m));
    }
    if (!vals.length) return null; // category headers like "Helmet"
    return name + ": " + vals.join(", ");
  }

  function normItem(entry) {
    const d = (entry && entry.itemData) || {};
    const mods = {};
    const put = (key, arr) => { const l = cleanList(arr); if (l.length) mods[key] = l; };
    put("enchant", d.enchantMods);
    put("implicit", d.implicitMods);
    put("fractured", d.fracturedMods);
    put("explicit", d.explicitMods);
    put("desecrated", d.desecratedMods);
    put("crafted", d.craftedMods);
    put("rune", d.runeMods);
    put("utility", d.utilityMods);
    put("mutated", d.mutatedMods);
    const granted = (d.grantedSkills || [])
      .map((g) => clean((g.values || []).map((v) => (Array.isArray(v) ? v[0] : v)).join(", ")))
      .filter(Boolean);
    if (granted.length) mods.grantedSkill = granted;
    const props = (d.properties || []).map(fmtProperty).filter(Boolean);
    return {
      slot: d.inventoryId || String(entry && entry.itemSlot),
      name: clean(d.name || ""),
      base: clean(d.typeLine || d.baseType || ""),
      rarity: d.rarity || d.frameTypeId || "",
      corrupted: !!d.corrupted,
      ilvl: d.ilvl || null,
      properties: props,
      mods: mods
    };
  }

  function normSkill(group) {
    const gems = (group && group.allGems) || [];
    const actives = [];
    const supports = [];
    gems.forEach((g) => {
      const isSupport = g.itemData && g.itemData.support;
      if (isSupport) supports.push(clean(g.name));
      else actives.push({ name: clean(g.name), level: g.level || 0, quality: g.quality || 0 });
    });
    const dps = ((group && group.dps) || []).map((x) => ({
      name: clean(x.name),
      dps: Math.round(x.dps || 0),
      dotDps: Math.round(x.dotDps || 0),
      critChance: x.critChance != null ? x.critChance : null,
      critMultiplier: x.critMultiplier != null ? x.critMultiplier : null,
      rate: x.rate != null ? Math.round(x.rate * 100) / 100 : null
    }));
    return { actives, supports, dps };
  }

  function normalize(m, opts) {
    opts = opts || {};
    const ds = m.defensiveStats || {};
    const dr = (ds.damageReductions && ds.damageReductions.physical) || {};
    const rec = ds.recovery || {};
    const res = (k) => ({ value: ds[k + "Resistance"], over: ds[k + "ResistanceOverCap"], max: ds[k + "ResistanceMax"] });
    const skills = (m.skills || []).map(normSkill);
    let mainDps = null;
    skills.forEach((s) => s.dps.forEach((d) => { if (!mainDps || d.dps > mainDps.dps) mainDps = d; }));

    const tree = opts.treeIndex || null;
    const passiveIds = (m.passiveSelection || []).map(String);
    const passives = { ids: passiveIds, named: null, counts: m.passiveCounts || null, tree: m.passiveTreeName || null };
    if (tree) {
      const named = { keystone: [], notable: [], ascendancy: [], small: [], other: [] };
      passiveIds.forEach((id) => {
        const n = tree[id];
        if (!n) named.other.push("#" + id);
        else (named[n.type] || named.other).push(n.name);
      });
      passives.named = named;
    }

    return {
      v: 2,
      name: m.name,
      account: m.account,
      league: m.league,
      class: m.class,
      level: m.level,
      updated: m.updatedUtc || null,
      pageUrl: opts.pageUrl || null,
      capturedAt: new Date().toISOString(),
      mainDps: mainDps,
      stats: {
        ehp: ds.effectiveHealthPool,
        life: ds.life,
        energyShield: ds.energyShield,
        mana: ds.mana,
        spirit: ds.spirit,
        ward: ds.ward,
        armour: ds.armour,
        evasion: ds.evasionRating,
        physReduction: dr.value != null ? dr.value : null,
        movementSpeed: ds.movementSpeed,
        blockChance: ds.blockChance,
        str: ds.strength, dex: ds.dexterity, int: ds.intelligence,
        res: { fire: res("fire"), cold: res("cold"), lightning: res("lightning"), chaos: res("chaos") },
        maxHit: {
          physical: ds.physicalMaximumHitTaken, fire: ds.fireMaximumHitTaken,
          cold: ds.coldMaximumHitTaken, lightning: ds.lightningMaximumHitTaken, chaos: ds.chaosMaximumHitTaken
        },
        esRecharge: rec.recharge ? rec.recharge.energyShield : null,
        manaRegen: rec.regen ? rec.regen.mana : null,
        charges: { endurance: ds.enduranceCharges, frenzy: ds.frenzyCharges, power: ds.powerCharges },
        itemRarity: ds.itemRarity
      },
      skills: skills,
      items: (m.items || []).map(normItem),
      flasks: (m.flasks || []).map(normItem),
      jewels: (m.jewels || []).map(normItem),
      keystones: (m.keystones || []).map((k) => clean(k.name)),
      passives: passives,
      questStats: cleanList(m.questStats)
    };
  }

  // ---------- markdown ----------
  const INT_MAX = 2147483647;
  const num = (v) => (v == null ? "-" : v >= INT_MAX ? "immune" : typeof v === "number" ? v.toLocaleString("en-US") : String(v));
  const resStr = (r) => (!r || r.value == null ? "-" : r.value + "%" + (r.over ? " (+" + r.over + " over)" : ""));
  const cell = (s) => String(s == null ? "-" : s).replace(/\|/g, "\\|");

  const SLOT_ORDER = ["Weapon", "Offhand", "Weapon2", "Offhand2", "Helm", "BodyArmour", "Gloves", "Boots", "Belt", "Amulet", "Ring", "Ring2"];
  const slotRank = (s) => { const i = SLOT_ORDER.indexOf(s); return i < 0 ? 99 : i; };

  function statRows(c) {
    const s = c.stats;
    return [
      ["Level / class", c.level + " " + c.class],
      ["Main skill DPS", c.mainDps ? num(c.mainDps.dps) + " (" + c.mainDps.name + ")" : "-"],
      ["EHP", num(s.ehp)],
      ["Life", num(s.life)],
      ["Energy shield", num(s.energyShield)],
      ["Mana", num(s.mana)],
      ["Spirit", num(s.spirit)],
      ["Armour / evasion / ward", [s.armour, s.evasion, s.ward].map(num).join(" / ")],
      ["Phys. damage reduction", s.physReduction == null ? "-" : s.physReduction + "%"],
      ["Fire res", resStr(s.res.fire)],
      ["Cold res", resStr(s.res.cold)],
      ["Lightning res", resStr(s.res.lightning)],
      ["Chaos res", resStr(s.res.chaos)],
      ["Max hit phys/fire/cold/light/chaos", ["physical", "fire", "cold", "lightning", "chaos"].map((k) => num(s.maxHit[k])).join(" / ")],
      ["ES recharge /s", num(s.esRecharge)],
      ["Mana regen /s", num(s.manaRegen)],
      ["Str / Dex / Int", [s.str, s.dex, s.int].map(num).join(" / ")],
      ["Movement speed", s.movementSpeed == null ? "-" : s.movementSpeed + "%"],
      ["Keystones", c.keystones.join(", ") || "-"],
      ["Passives (points/asc)", c.passives.counts ? c.passives.counts.passives + " / " + c.passives.counts.ascendancy : "-"]
    ];
  }

  function skillLine(s) {
    // Level is left out when the source does not give it (Mobalytics).
    const act = s.actives.map((a) => a.name + (a.level ? " (L" + a.level + (a.quality ? " Q" + a.quality : "") + ")" : "")).join(" + ");
    const dps = s.dps.filter((d) => d.dps > 0).map((d) => d.name + " " + num(d.dps)).join("; ");
    return "**" + (act || "?") + "**" + (s.supports.length ? " — " + s.supports.join(", ") : "") + (dps ? " — DPS: " + dps : "");
  }

  function itemBlock(it) {
    const out = [];
    const title = (it.name ? it.name + ", " : "") + it.base + " (" + it.rarity + (it.corrupted ? ", corrupted" : "") + ")";
    out.push("- **" + it.slot + "**: " + title);
    Object.keys(it.mods).forEach((k) => it.mods[k].forEach((m) => out.push("  - " + (k === "explicit" ? "" : "[" + k + "] ") + m)));
    return out.join("\n");
  }

  function sortItems(list) {
    return list.slice().sort((a, b) => slotRank(a.slot) - slotRank(b.slot));
  }

  function characterMarkdown(c) {
    const L = [];
    L.push("# " + c.name + " — " + c.class + " L" + c.level);
    L.push("League: " + c.league + " | Account: " + c.account + (c.updated ? " | " + (c.source || "poe.ninja") + " data: " + c.updated.slice(0, 16).replace("T", " ") + " UTC" : ""));
    L.push("");
    L.push("## Stats");
    L.push("| Stat | Value |\n|---|---|");
    statRows(c).forEach((r) => L.push("| " + cell(r[0]) + " | " + cell(r[1]) + " |"));
    L.push("");
    L.push("## Skills (active gems — supports — DPS)");
    c.skills.forEach((s) => L.push("- " + skillLine(s)));
    L.push("");
    L.push("## Gear");
    sortItems(c.items).forEach((it) => L.push(itemBlock(it)));
    L.push("");
    L.push("## Jewels");
    c.jewels.forEach((it) => L.push(itemBlock(it)));
    L.push("");
    L.push("## Flasks and charms");
    c.flasks.forEach((it) => L.push(itemBlock(it)));
    L.push("");
    L.push(passivesMarkdown(c));
    return L.join("\n");
  }

  // ---------- passives (names from bundled tree data, tree-*.js) ----------
  function treeData(c) {
    const all = typeof PoeTree !== "undefined" ? PoeTree : null;
    if (!all) return { data: null, ver: null, exact: false };
    const m = String((c.passives && c.passives.tree) || "").match(/(\d+\.\d+)/);
    const ver = m ? m[1] : null;
    if (ver && all[ver]) return { data: all[ver], ver: ver, exact: true };
    const vers = Object.keys(all).sort();
    const last = vers[vers.length - 1];
    return { data: last ? all[last] : null, ver: last || null, exact: false };
  }

  // Groups allocated nodes: keystones, ascendancy, notables, small nodes counted by name.
  function resolvePassives(c) {
    const t = treeData(c);
    if (!t.data) return null;
    const r = { ver: t.ver, exact: t.exact, keystone: [], ascNotable: [], ascSmall: 0, notable: [], small: {}, attribute: 0, socket: 0, unknown: [] };
    (c.passives.ids || []).forEach((id) => {
      const n = t.data[id];
      if (!n) { r.unknown.push(id); return; }
      const node = { name: n[0], stats: n[2] };
      switch (n[1]) {
        case "K": r.keystone.push(node); break;
        case "A": r.ascNotable.push(node); break;
        case "a": r.ascSmall++; break;
        case "N": r.notable.push(node); break;
        case "J": r.socket++; break;
        case "T": r.attribute++; break;
        default: {
          const key = node.name + "|" + node.stats.join("; ");
          r.small[key] = r.small[key] || { name: node.name, stats: node.stats, count: 0 };
          r.small[key].count++;
        }
      }
    });
    return r;
  }

  const nodeLine = (n) => "**" + n.name + "**" + (n.stats.length ? ": " + n.stats.join("; ") : "");

  function passivesMarkdown(c) {
    const p = c.passives;
    const r = resolvePassives(c);
    if (!r) return "## Passives\nNode names not available (" + p.ids.length + " nodes allocated, tree " + (p.tree || "?") + ").";
    const L = ["## Passives (tree " + r.ver + (r.exact ? "" : ", closest match to " + p.tree) + ")"];
    if (r.ascNotable.length) {
      L.push("### Ascendancy (" + r.ascNotable.length + " notables, " + r.ascSmall + " small)");
      r.ascNotable.forEach((n) => L.push("- " + nodeLine(n)));
    }
    L.push("### Notables (" + r.notable.length + ")");
    r.notable.forEach((n) => L.push("- " + nodeLine(n)));
    L.push("### Small passives");
    Object.keys(r.small).map((k) => r.small[k]).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .forEach((n) => L.push("- " + n.name + " ×" + n.count + (n.stats.length ? ": " + n.stats.join("; ") : "")));
    L.push("- Attribute nodes: " + r.attribute + ", jewel sockets: " + r.socket);
    if (r.unknown.length) L.push("- Unknown node ids: " + r.unknown.join(", "));
    return L.join("\n");
  }

  // ---------- comparison ----------
  const TIER = /^(.*?)\s+(I|II|III|IV|V)$/;
  const baseName = (n) => { const m = n.match(TIER); return m ? m[1] : n; };
  const tierOf = (n) => { const m = n.match(TIER); return m ? m[2] : "-"; };
  function supportDiff(a, b) {
    const out = { same: [], tier: [], onlyA: [], onlyB: [] };
    const usedB = {};
    a.forEach((x) => {
      let j = b.findIndex((y, i) => !usedB[i] && y === x);
      if (j >= 0) { usedB[j] = 1; out.same.push(x); return; }
      j = b.findIndex((y, i) => !usedB[i] && baseName(y) === baseName(x));
      if (j >= 0) { usedB[j] = 1; out.tier.push(baseName(x) + ": mine " + tierOf(x) + ", theirs " + tierOf(b[j])); return; }
      out.onlyA.push(x);
    });
    b.forEach((y, i) => { if (!usedB[i]) out.onlyB.push(y); });
    return out;
  }
  function flatMods(it) {
    if (!it) return [];
    return Object.keys(it.mods).reduce((acc, k) =>
      acc.concat(it.mods[k].map((m) => (k === "explicit" ? "" : "[" + k + "] ") + m)), []);
  }
  const template = (m) => m.replace(/[+-]?\d+(\.\d+)?/g, "#");
  const numbers = (m) => (m.match(/[+-]?\d+(\.\d+)?/g) || []).join("/");

  // Mods matched by template, so "73% increased ES" vs "80% increased ES" is a roll difference.
  function modDiff(a, b) {
    const ma = flatMods(a), mb = flatMods(b);
    const usedB = {};
    const out = { same: [], rolls: [], onlyA: [], onlyB: [] };
    ma.forEach((m) => {
      let j = mb.findIndex((x, i) => !usedB[i] && x === m);
      if (j >= 0) { usedB[j] = 1; out.same.push(m); return; }
      j = mb.findIndex((x, i) => !usedB[i] && template(x) === template(m));
      if (j >= 0) { usedB[j] = 1; out.rolls.push(template(m) + " — mine " + numbers(m) + ", theirs " + numbers(mb[j])); return; }
      out.onlyA.push(m);
    });
    mb.forEach((m, i) => { if (!usedB[i]) out.onlyB.push(m); });
    return out;
  }

  const diff = (a, b) => ({ onlyA: a.filter((x) => b.indexOf(x) < 0), onlyB: b.filter((x) => a.indexOf(x) < 0), both: a.filter((x) => b.indexOf(x) >= 0) });

  function delta(a, b) {
    if (typeof a !== "number" || typeof b !== "number" || a >= INT_MAX || b >= INT_MAX) return "";
    const d = b - a;
    if (!d) return "=";
    const pct = a ? " (" + (d > 0 ? "+" : "") + Math.round((d / Math.abs(a)) * 100) + "%)" : "";
    return (d > 0 ? "+" : "") + d.toLocaleString("en-US") + pct;
  }

  function compareMarkdown(A, B) {
    const L = [];
    L.push("# Build comparison");
    const when = (c) => (c.updated ? ", poe.ninja data " + c.updated.slice(0, 10) : "");
    L.push("- **Mine:** " + A.name + " (" + A.account + ") — " + A.class + " L" + A.level + when(A));
    L.push("- **Theirs:** " + B.name + " (" + B.account + ") — " + B.class + " L" + B.level + when(B));
    L.push("- League: " + A.league + (B.league !== A.league ? " / " + B.league : ""));
    L.push("");

    // Key numbers
    L.push("## Key numbers (theirs vs mine)");
    L.push("| Stat | Mine | Theirs | Difference |\n|---|---|---|---|");
    const sa = A.stats, sb = B.stats;
    const rows = [
      ["Main skill DPS", A.mainDps && A.mainDps.dps, B.mainDps && B.mainDps.dps],
      ["EHP", sa.ehp, sb.ehp], ["Life", sa.life, sb.life], ["Energy shield", sa.energyShield, sb.energyShield],
      ["Mana", sa.mana, sb.mana], ["Spirit", sa.spirit, sb.spirit], ["Armour", sa.armour, sb.armour],
      ["Evasion", sa.evasion, sb.evasion], ["Ward", sa.ward, sb.ward],
      ["Phys. reduction %", sa.physReduction, sb.physReduction],
      ["Max hit physical", sa.maxHit.physical, sb.maxHit.physical], ["Max hit fire", sa.maxHit.fire, sb.maxHit.fire],
      ["Max hit cold", sa.maxHit.cold, sb.maxHit.cold], ["Max hit lightning", sa.maxHit.lightning, sb.maxHit.lightning],
      ["Max hit chaos", sa.maxHit.chaos, sb.maxHit.chaos],
      ["ES recharge /s", sa.esRecharge, sb.esRecharge], ["Mana regen /s", sa.manaRegen, sb.manaRegen],
      ["Strength", sa.str, sb.str], ["Dexterity", sa.dex, sb.dex], ["Intelligence", sa.int, sb.int],
      ["Movement speed %", sa.movementSpeed, sb.movementSpeed]
    ];
    rows.forEach((r) => L.push("| " + r[0] + " | " + num(r[1]) + " | " + num(r[2]) + " | " + delta(r[1], r[2]) + " |"));
    ["fire", "cold", "lightning", "chaos"].forEach((k) =>
      L.push("| " + k[0].toUpperCase() + k.slice(1) + " res | " + resStr(sa.res[k]) + " | " + resStr(sb.res[k]) + " | |"));
    L.push("| Main skill | " + cell(A.mainDps ? A.mainDps.name : "-") + " | " + cell(B.mainDps ? B.mainDps.name : "-") + " | |");
    L.push("");

    // Keystones
    const ks = diff(A.keystones, B.keystones);
    L.push("## Keystones");
    L.push("- Both: " + (ks.both.join(", ") || "-"));
    L.push("- Only theirs: " + (ks.onlyB.join(", ") || "-"));
    L.push("- Only mine: " + (ks.onlyA.join(", ") || "-"));
    L.push("");

    // Skills
    L.push("## Skills");
    const key = (s) => (s.actives[0] ? s.actives[0].name : "?");
    const mapB = {}; B.skills.forEach((s) => { mapB[key(s)] = s; });
    const seen = {};
    A.skills.forEach((s) => {
      const k = key(s); seen[k] = 1;
      const t = mapB[k];
      if (!t) { L.push("- **" + k + "** — only mine. Supports: " + (s.supports.join(", ") || "-")); return; }
      const dA = s.dps.filter((x) => x.dps > 0)[0], dB = t.dps.filter((x) => x.dps > 0)[0];
      let line = "- **" + k + "** — both";
      const la = s.actives[0], lb = t.actives[0];
      if (la && lb && (la.level !== lb.level || la.quality !== lb.quality)) line += "; gem L" + la.level + "/Q" + la.quality + " vs theirs L" + lb.level + "/Q" + lb.quality;
      if (dA || dB) line += "; DPS mine " + num(dA && dA.dps) + " vs theirs " + num(dB && dB.dps);
      L.push(line);
      // Supports with tiers (Bidding II vs Bidding III) count as the same support
      const sd = supportDiff(s.supports, t.supports);
      if (sd.tier.length) L.push("  - Same support, different tier: " + sd.tier.join("; "));
      if (sd.onlyB.length || sd.onlyA.length) {
        L.push("  - Supports only theirs: " + (sd.onlyB.join(", ") || "-"));
        L.push("  - Supports only mine: " + (sd.onlyA.join(", ") || "-"));
      }
      if (sd.same.length) L.push("  - Same supports: " + sd.same.join(", "));
    });
    B.skills.forEach((s) => {
      const k = key(s);
      if (!seen[k]) L.push("- **" + k + "** — only theirs. Supports: " + (s.supports.join(", ") || "-"));
    });
    L.push("");

    // Gear by slot
    L.push("## Gear by slot");
    const slotsA = {}; A.items.forEach((i) => { slotsA[i.slot] = i; });
    const slotsB = {}; B.items.forEach((i) => { slotsB[i.slot] = i; });
    const slots = Object.keys(Object.assign({}, slotsA, slotsB)).sort((x, y) => slotRank(x) - slotRank(y));
    const title = (it) => (it ? (it.name ? it.name + ", " : "") + it.base + " (" + it.rarity + ")" : "empty");
    slots.forEach((slot) => {
      const a = slotsA[slot], b = slotsB[slot];
      L.push("### " + slot);
      L.push("- Mine: " + title(a));
      L.push("- Theirs: " + title(b));
      const d = modDiff(a, b);
      if (d.same.length) L.push("- Same: " + d.same.join("; "));
      if (d.rolls.length) {
        L.push("- Same mod, different roll:");
        d.rolls.forEach((r) => L.push("  - " + r));
      }
      L.push("- Only mine:");
      (d.onlyA.length ? d.onlyA : ["-"]).forEach((m) => L.push("  - " + m));
      L.push("- Only theirs:");
      (d.onlyB.length ? d.onlyB : ["-"]).forEach((m) => L.push("  - " + m));
    });
    L.push("");

    // Jewels and flasks: list both
    [["Jewels", "jewels"], ["Flasks and charms", "flasks"]].forEach((pair) => {
      L.push("## " + pair[0]);
      L.push("### Mine");
      A[pair[1]].forEach((it) => L.push(itemBlock(it)));
      L.push("### Theirs");
      B[pair[1]].forEach((it) => L.push(itemBlock(it)));
      L.push("");
    });

    // Passives
    const pa = A.passives, pb = B.passives;
    const ra = resolvePassives(A), rb = resolvePassives(B);
    L.push("## Passives" + (ra ? " (tree " + ra.ver + ")" : ""));
    if (pa.counts && pb.counts) L.push("- Points: mine " + pa.counts.passives + " (asc " + pa.counts.ascendancy + "), theirs " + pb.counts.passives + " (asc " + pb.counts.ascendancy + ")");
    if (ra && rb) {
      // Keyed by name + stats: some notables share a name (e.g. "Puppet Master chance")
      const byName = (list) => { const o = {}; list.forEach((n) => { o[n.name + " | " + n.stats.join("; ")] = n; }); return o; };
      [["Ascendancy notables", "ascNotable"], ["Notables", "notable"]].forEach((pair) => {
        const ma = byName(ra[pair[1]]), mb = byName(rb[pair[1]]);
        const d = diff(Object.keys(ma), Object.keys(mb));
        L.push("### " + pair[0]);
        L.push("- Both (" + d.both.length + "): " + (d.both.map((k) => ma[k].name).join(", ") || "-"));
        L.push("- Only theirs (" + d.onlyB.length + "):");
        (d.onlyB.length ? d.onlyB : []).forEach((n) => L.push("  - " + nodeLine(mb[n])));
        if (!d.onlyB.length) L.push("  - -");
        L.push("- Only mine (" + d.onlyA.length + "):");
        (d.onlyA.length ? d.onlyA : []).forEach((n) => L.push("  - " + nodeLine(ma[n])));
        if (!d.onlyA.length) L.push("  - -");
      });
      L.push("### Small passives (count mine / theirs, differences only)");
      const keys = Object.keys(Object.assign({}, ra.small, rb.small));
      const rows = keys.map((k) => {
        const a = ra.small[k], b = rb.small[k], n = a || b;
        return { n: n, ca: a ? a.count : 0, cb: b ? b.count : 0 };
      }).filter((x) => x.ca !== x.cb).sort((x, y) => (y.cb - y.ca) - (x.cb - x.ca));
      if (!rows.length) L.push("- Same small passives");
      rows.forEach((x) => L.push("- " + x.n.name + ": " + x.ca + " / " + x.cb + (x.n.stats.length ? " (" + x.n.stats.join("; ") + " each)" : "")));
      L.push("- Attribute nodes: " + ra.attribute + " / " + rb.attribute + ", jewel sockets: " + ra.socket + " / " + rb.socket);
    } else {
      const d = diff(pa.ids, pb.ids);
      L.push("- Node names not available. Node ids only theirs (" + d.onlyB.length + "): " + d.onlyB.join(", "));
      L.push("- Node ids only mine (" + d.onlyA.length + "): " + d.onlyA.join(", "));
    }
    L.push("");
    return L.join("\n");
  }

  return { clean, findCharModel, buildTreeIndex, normalize, characterMarkdown, compareMarkdown, statRows, sortItems, modDiff };
})();

if (typeof module !== "undefined") module.exports = PoeCore;
