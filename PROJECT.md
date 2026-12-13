# PoE2 Character Compare — project notes

Firefox extension (also works in Chrome/Edge) for comparing two Path of Exile 2 characters on poe.ninja, side by side, with Markdown export for LLM analysis.

## Status (2026-10-04)
- Current version: **0.4.0**, signed by Mozilla as **unlisted** (self-distributed), installed in Firefox.
- Add-on ID: `poe-ninja-compare@jaquatech.com`
- AMO Developer Hub: My Add-ons → PoE2 Character Compare (renamed from "poe.ninja Build Compare" in 0.5.3; the add-on ID stays the same)
- Signed file: https://addons.mozilla.org/firefox/downloads/file/5085430/59192ed0985f46eea863-0.4.0.xpi

## How it is used
1. Open own character on poe.ninja → **Set as mine**.
2. Open another player's character (usually from the builds list, filtered to a similar build with better damage) → **Compare with mine**.
3. Compare page opens:
   - **Comparison** tab: key stats with differences, keystones, skills/supports, gear by slot, jewels, flasks/charms, passives. **Copy as Markdown** / **Download .md** / **Swap sides**.
   - **Passive tree** tab: both builds on one tree. Orange = only mine, green = only theirs, white = both. Hover for stats, "Differences only", "Notable names", zoom/pan.
4. Panel also has **Copy as Markdown** for a single character and **Dump raw data** for debugging.

## Mobalytics copy (0.5.0, temporary)
- `mobalytics.js` on `mobalytics.gg/poe-2/*` (button enabled on character pages only): one **Copy as Markdown** button. Click-only, reads the open page (inline `window.__PRELOADED_STATE__` script, query `poe-2-live-build-character`) and hovers each item to read its tooltip. Rolls are matched from the item's trade query mins. Output goes through `PoeCore.characterMarkdown`. Since 0.5.2 also build guides and guides: `findDocument` (query key contains the page slug, `userGeneratedDocumentBySlug`), widget tree from `root` via `childrenIds` / `childrenVariants`, Lexical rich text to Markdown, credit block first. Remove when GGG OAuth import works. See README for the terms risk.

## Design decisions
- **No requests to poe.ninja.** poe.ninja's builds/profiles API is internal and not for third-party use (poe.ninja/docs/api). The extension only copies the responses the page itself already loaded (`hook.js` wraps fetch/XHR in the page). Do not add code that calls poe.ninja endpoints.
- **Firefox data passing:** `hook.js` posts captured responses as a JSON *string*; `bridge.js` parses it. Firefox wraps page objects (Xray), so writing fields onto them silently fails — that was the v0.2 "Waiting for character data" bug.
- **Passive node names/positions** come from Path of Building Community PoE2 `tree.json`, bundled as `tree-0_5.js` / `tree-1_0.js` (names, types, stats) and the matching `-layout.js` files (positions, edges; 1.0 comes from GGG's poe2-skilltree-export). poe.ninja only gives node IDs. Names are resolved at render time, so saved characters don't need re-saving after tree updates.
- **Comparison rules:**
  - Gear mods matched by template (numbers → #): same mod with different roll is shown as "mine X, theirs Y".
  - Supports with tiers (Bidding II / III) count as the same support with a different tier.
  - Skills matched by the first active gem name.
  - Notables matched by name + stats (some share a name, e.g. "Puppet Master chance").
- **Damage numbers are poe.ninja's own calculation** and don't capture mechanic chains. Example from Jan's build: Cast on Minion Death → Powered by Verisium (infusions) → Ice Nova (chilled ground) → Navira's Fracturing; Eye of Winter spreads cold. The infusion-limit notables are part of that engine, not wasted points. What matters there is the cost of triggering the chilled ground, not DPS.
- Attribute nodes are shown as a count only; the chosen attribute isn't in the data and the totals (Str/Dex/Int) are enough.

## Files
| File | Purpose |
|---|---|
| `manifest.json` | MV3 manifest; gecko id, min Firefox 140 desktop / 142 Android, `data_collection_permissions: none` |
| `hook.js` | Page-context script (`world: MAIN`): copies poe.ninja `/api/` responses |
| `bridge.js` | Content script: panel, finds character model, storage (`mine`/`theirs`), opens compare page |
| `core.js` | Shared: normalize character data, markdown for single character and comparison |
| `panel.css` | On-page panel styles |
| `compare.html/.js/.css` | Compare page (tabs, markdown renderer, copy/download/swap) |
| `treeview.js` | Passive tree overlay (SVG, zoom/pan, tooltip) |
| `tree-0_5.js` | Node id → [name, type, stats] |
| `tree-0_5-layout.js` | Node positions, edges, ascendancy flags |
| `tools/gen_tree.py` | Regenerates the two tree files from PoB `tree.json` |

## Data source details (poe.ninja)
- Character response URL pattern: `/poe2/api/profile/characters/<account>/<league>/<character>/model/<n>`; body `{type, charModel}`.
- `charModel` keys used: `name, account, league, class, level, updatedUtc, defensiveStats, skills[{allGems, dps}], items, flasks, jewels, keystones, passiveSelection (ids), passiveCounts, passiveTreeName ("PassiveTree-0.5"), questStats`.
- Item data uses GGG's item format: `implicitMods, explicitMods, enchantMods, runeMods, craftedMods, fracturedMods, desecratedMods, utilityMods, grantedSkills, properties`. Mod text contains `[Tag|Text]` markup that `clean()` strips.

## Updating
- **New version:** bump `version` in `manifest.json` and `VERSION` in `bridge.js`, zip with `manifest.json` at the zip root, upload as **New Version** on AMO (unlisted), install the new `.xpi`. Same ID keeps saved characters.
- **New passive tree (new league):** get PoB PoE2 `src/TreeData/<x_y>/tree.json`, run `python3 tools/gen_tree.py tree.json <x.y>`, add `tree-<x_y>.js` to `manifest.json` content scripts and both files to `compare.html`. Until then the extension falls back to the closest tree version and says so in the passives heading.
- **AMO warnings:** fixed in 0.4.1. All UI is built with DOM calls and `textContent`; `web-ext lint` reports 0 errors, 0 warnings. Keep it that way: no `innerHTML`/`insertAdjacentHTML`.

## Ideas not done yet
- Build notes field (explain mechanic chains to the LLM at the top of the markdown).
- Question block at the end of the markdown.
- Public listing (needs: innerHTML cleanup, PoB license check and credit, maybe ask poe.ninja first).

## Source
Since 0.4.1 the source lives in the `plugin/` folder of the poe2_character_builder repo (see `README.md` there). The old local folder `C:\Tools\poe_ninja_compare` holds v0.4.0 and the release zip.
