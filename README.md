# PoE2 Character Compare (browser extension)

![PoE2 Character Compare](assets/logo.png)

Firefox extension (MV3, also loads in Chrome and Edge) that reads Path of Exile 2 character data from poe.ninja character pages, compares two characters side by side, and exports the result as Markdown. It is the first way the builder web app gets real character data while GGG OAuth is unavailable (see `docs/DESIGN.md`, section 5 and gap 1).

Design notes, data format and comparison rules are in [PROJECT.md](PROJECT.md).

- Add-on ID: `poe-ninja-compare@jaquatech.com`
- Current version: 0.5.0 (0.4.0 is signed on AMO as unlisted; 0.4.2 added the icon; 0.5.0 adds Mobalytics copy). Changes: [CHANGELOG.md](CHANGELOG.md), privacy: [PRIVACY.md](PRIVACY.md)
- Needs Firefox 140+ on desktop, 142+ on Android

## How it gets data

`hook.js` runs in the page (`world: "MAIN"`) and copies the responses that poe.ninja's own page already requested from its `/api/` routes. `bridge.js` (isolated content script) parses them and keeps the latest character model. The extension never sends requests to poe.ninja or anywhere else. Keep it that way: poe.ninja's builds and profile API is internal and not offered for third-party use.

## Mobalytics characters and guides (temporary, manual use only)

Until the builder can read characters through GGG OAuth, the extension also adds a small **Copy as Markdown** panel on your own Mobalytics character page (`https://mobalytics.gg/poe-2/profile/<account>/characters/<name>`). It copies the character in the same Markdown format as the poe.ninja export, so the builder's character import (paste or `.md` upload) reads it unchanged.

How it works (`mobalytics.js`):

- Nothing runs until you click the button on a page you opened yourself. There is no background work, no crawling, no bulk or scheduled access, and no request to Mobalytics or anywhere else.
- On click it reads this page only: the character data the page embedded when it loaded (`window.__PRELOADED_STATE__` script) and the item tooltips the page draws when each item is hovered. Item rolls come from the trade search values the page already holds; a mod keeps its range when the roll cannot be matched for sure.
- Items the page does not show (for example weapon set 2 until you open that tab) are listed with Mobalytics' mod ids instead of mod text.
- Not available from Mobalytics: defensive stats, DPS, gem levels and the passive tree version. Those rows stay "-". Passive names come from the bundled tree data; they are read from the 1.0 tree. If the page data has no character, the page is copied as shown, with its item tooltips.
- After moving to another character inside Mobalytics, reload the page (F5) before copying: the embedded data is only for the character the page first loaded.

### Build guides and guides (0.5.2)

On a Mobalytics build guide (`/poe-2/builds/<slug>`) or guide (`/poe-2/guides/<slug>`) page the same button copies the whole guide as Markdown, from the guide data the page embedded when it loaded:

- It starts with a **credit block**: "this guide is the work of <author>", the author's links, the source URL, tags, the author's last update and the date copied. The last line repeats the source. Keep that block when you paste, so the author and the link stay visible.
- Build variants (for example "Lvl 1-23", "Endgame") become `## ` sections with **Skill gems** (each skill with its supports), **Gear** and **Passive tree** (key passives in the author's order) as list lines, then the author's notes for that stage. That fits the builder's creator build form, where `## ` headings become stages and list lines become steps. Put the source URL and author in the form's own fields too.
- Text guides keep the author's sections as `## ` headings and sub-headings as `### `, which fits the admin guide paste.
- Not copied: comments, loot filter text, atlas tree, quest reward lists, embedded promos.

**Terms risk.** Mobalytics' Terms of Service forbid spiders, robots, crawlers and data mining, and allow only personal, non-commercial use. This feature is meant for copying your own character, or a guide you are reading, by hand, one click at a time, for your personal reference with the author credited and linked. Do not automate it, do not use it to collect other players' data in bulk, and do not use it for anything commercial. It is a stopgap: remove it once GGG OAuth import works (delete `mobalytics.js` and its `content_scripts` entry in `manifest.json`, and the panel goes away).

Permission: the extension's content script now also matches `https://mobalytics.gg/poe-2/*` (the site changes pages without reloading, so it loads on any PoE2 page; the button only works on a character page). Firefox lists it as access to mobalytics.gg; it has no other host access.

## Layout

| Path | What |
|---|---|
| `manifest.json` | MV3 manifest |
| `hook.js`, `bridge.js`, `core.js`, `panel.css` | Content scripts on `https://poe.ninja/poe2/*` |
| `compare.html/.js/.css`, `treeview.js` | Compare page (extension page) |
| `mobalytics.js` | Content script on `https://mobalytics.gg/poe-2/*`: Copy as Markdown for one character |
| `test/` | `node --test test/mobalytics.test.js` checks the Mobalytics conversion with a made-up fixture; not shipped |
| `tree-0_5.js`, `tree-0_5-layout.js` | Passive tree data generated from Path of Building `tree.json` |
| `tools/gen_tree.py` | Regenerates the tree files; not shipped in the package |
| `PROJECT.md` | Design notes; not shipped in the package |
| `assets/icon-*.png` | Toolbar, add-ons manager and AMO icons (16, 32, 48, 96, 128 px) |
| `assets/icon.svg`, `icon-16.svg`, `icon-32.svg` | Icon sources (16 and 32 are pixel-aligned redraws); not shipped |
| `assets/logo.svg`, `logo.png` | Wide logo for the landing page and README; not shipped |

## Build and test locally

Prerequisites: Node.js 18+. `web-ext` is Mozilla's CLI.

```powershell
cd C:\Tools\poe_ninja_compare
node --test test/mobalytics.test.js
npx web-ext lint --ignore-files "tools/**" "test/**" PROJECT.md CHANGELOG.md README.md "assets/*.svg" assets/logo.png
npx web-ext run --ignore-files "tools/**" "test/**" PROJECT.md CHANGELOG.md README.md "assets/*.svg" assets/logo.png
npx web-ext build --ignore-files "tools/**" "test/**" PROJECT.md CHANGELOG.md README.md "assets/*.svg" assets/logo.png --overwrite-dest
```

`lint` must report 0 errors and 0 warnings before submitting. `run` opens a temporary Firefox profile with the extension loaded. `build` writes `web-ext-artifacts/poe_ninja_build_compare-<version>.zip`, with `manifest.json` at the zip root. That folder is build output; do not commit it.

Before every release, bump `version` in `manifest.json` and `VERSION` in `bridge.js`, and add a line to `CHANGELOG.md`. `mobalytics.js` reads the version from the manifest.

## Sign and submit to AMO as a public listing

The 0.4.0 file is signed in the **unlisted** channel. A version's channel cannot be changed after upload, so going public means uploading a new version in the **listed** channel under the same add-on (same ID, so installed copies and their saved characters update normally). Do not create a new add-on.

1. Check the remaining blockers in "Before going public" below.
2. Get AMO API credentials at https://addons.mozilla.org/developers/addon/api/key/ (JWT issuer and secret). Keep them out of the repo, for example as environment variables `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`.
3. Submit:

   ```powershell
   npx web-ext sign --channel=listed --ignore-files "tools/**" "test/**" PROJECT.md CHANGELOG.md README.md "assets/*.svg" assets/logo.png
   ```

   Or by hand: Developer Hub, My Add-ons, PoE2 Character Compare, "Upload New Version", choose "On this site" (listed), upload the zip from `web-ext build`.
4. Fill in the listing: summary, description, category, a support contact, screenshots of the panel and the compare page, and a privacy note that says it stores two characters in `storage.local` and sends nothing anywhere (matches `data_collection_permissions: none`). Use [PRIVACY.md](PRIVACY.md) as the privacy policy text; it covers the Mobalytics page too.
5. Source code: the shipped files are not minified, but `tree-0_5*.js` are generated. If a reviewer asks, upload this folder as source and point to `tools/gen_tree.py` and the PoB `tree.json` it reads.
6. A listed version goes through review before it is public. Unlisted versions are signed automatically; listed ones can take days.

### Before going public

- **Path of Building license and credit.** The tree files come from PathOfBuilding-PoE2 data. Check its license and credit it in the listing and in the compare page.
- **poe.ninja.** The extension reads the pages' own API responses. Consider asking poe.ninja before a public listing; their API docs say the builds API is not for third parties.
- **GGG disclaimer.** Add "This product isn't affiliated with or endorsed by Grinding Gear Games in any way." to the listing.
- **Mobalytics.** Their terms forbid automated extraction. Before a public listing, decide whether to keep the Mobalytics copy (manual, own character only) or ship it only in your own unlisted build. Say in the listing that it reads the open page on click only.
- **Name.** Renamed to "PoE2 Character Compare" in 0.5.3 because the extension now works on poe.ninja and Mobalytics. The add-on ID (`poe-ninja-compare@jaquatech.com`) is kept, since AMO does not allow it to change.

### Minimum version tradeoff

`browser_specific_settings.gecko.data_collection_permissions` (now required for new AMO submissions) is understood only by Firefox 140+ on desktop and 142+ on Android. With the old `strict_min_version: 128.0` the linter warns because 128 to 139 do not know the key. Two options:

- **Raise the minimum (chosen).** `gecko.strict_min_version: "140.0"` and `gecko_android.strict_min_version: "142.0"`. No warnings, and Firefox shows the built-in data consent text. Users on Firefox 128 ESR or older cannot install or update. 128 ESR is no longer supported by Mozilla, so this costs almost nothing.
- **Keep 128 and accept the warning.** Older Firefox ignores the unknown key, and since the add-on collects nothing there is no consent to manage. But AMO keeps showing the warning, and Mozilla's policy asks add-ons that support versions before 140 to provide their own data-collection controls.

## How the web app will use it

The web app cannot read poe.ninja itself (no public API for it), and GGG's character API needs OAuth, which is blocked until GGG reopens app registration. The extension already holds normalized character data, so it becomes the import path.

Planned flow (not built yet):

1. On a poe.ninja character page the panel gets a **Send to builder** button.
2. The extension opens `https://poe2builder.jaquatech.com/import` and hands it the normalized character (the same object `PoeCore.normalize` already builds, `v: 2` format).
3. Handoff: add a third content script that runs only on `https://poe2builder.jaquatech.com/*`. When the import page loads, it posts a `poe2builder:ready` message; the content script answers with the character from `storage.local`. Both sides check `event.origin` and `event.source === window`, and the page validates the JSON shape before using it. This needs no new host permission for poe.ninja and no network calls from the extension.
4. The app saves the character as a build (`saved_builds.poe_character_name`, gear, skills, passive IDs) and Claude works from it.
5. Fallback without the extension: **Dump raw data** or **Copy as Markdown** in the panel, then upload or paste into the import page. The app must accept that too, so the extension stays optional.

The `v: 2` character object is the contract between the two. Version it, and have the import page reject versions it does not know.

### What the extension cannot do

- **poe.ninja login is not GGG OAuth.** If a user signs in on poe.ninja (to show private characters), that session and any GGG token behind it belong to poe.ninja's own client. The extension must not read or reuse them, and it cannot call `api.pathofexile.com` with them. Character import from GGG and item filter push still need our own GGG OAuth app.
- **No item filter push.** Pushing filters to a PoE account needs the `account:item_filter` scope on our own OAuth client. Until then the app offers ".filter download".
- **Only public data.** It sees what poe.ninja shows: characters on public profiles, as of poe.ninja's last snapshot, not live in-game state.

## License

MIT, see [LICENSE](LICENSE). Bundled passive tree data comes from Path of Building Community (MIT); see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

This product isn't affiliated with or endorsed by Grinding Gear Games or poe.ninja in any way.
