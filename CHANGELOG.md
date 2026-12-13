# Changelog

## 0.5.8
- Passive tree 1.0.0 added (from GGG's poe2-skilltree-export), so passives new in 1.0 are named instead of listed as unknown ids. Characters that say they use the 0.5 tree still use it; Mobalytics characters (no version given) use 1.0.
- Fix: on a Mobalytics character page whose embedded data has no character, the extension now copies the page **as shown**, with the item tooltips, a credit block and the source link, instead of only reporting that the data was not found.

## 0.5.7
- Fix: in Firefox, Mobalytics guide and build pages arrive with empty embedded data (the guide is loaded afterwards), so nothing could be copied. When the page data has no guide, the extension now copies the guide **as shown on the page**: headings, text, lists, tables and outside links, with the same credit block and source line. For build guides only the build variant that is open is copied (switch variants and copy again for the others).

## 0.5.6
- Fix: Firefox found the Mobalytics page data but no queries in the expected place ("page data: script, 0 queries"). The character, guide and build data are now looked up anywhere in the page data instead of at one fixed path, and a state with queries is preferred over one without. The not-found message also lists the data's top-level keys.

## 0.5.5
- Fix: on Mobalytics guide and build pages Firefox could report "guide data is not loaded" after a reload. The page data is now also read from the page's own `window.__PRELOADED_STATE__` when the inline script is not usable, the guide is also found by its slug in any loaded query, and the message says what the extension saw (data source and number of queries) so a remaining failure can be traced.

## 0.5.4
- Fix: item names that poe.ninja sends HTML-escaped (`Investigator&#39;s Silver Charm`) are now decoded in the copied Markdown.
- Fix: on Mobalytics, **Copy as Markdown** could seem to do nothing. Reading the item tooltips takes a few seconds, and Firefox may then refuse the clipboard write because the click no longer counts as a user action. The panel now always says what it is doing ("Working…", then the result or the error), and shows the Markdown in a box with **Copy** (copies inside your click, so the browser allows it) and **Download .md** buttons. Errors are also logged to the page console.

## 0.5.3
- Renamed to **PoE2 Character Compare** (was "poe.ninja Build Compare"), since it now covers poe.ninja and Mobalytics. Same add-on ID, same features. The panel titles and copied credit lines use the new name.

## 0.5.2 (2026-12-12)
- New: **Copy as Markdown** on Mobalytics build guide pages (`/poe-2/builds/<slug>`, also creator builds under a profile) and text guide pages (`/poe-2/guides/<slug>`). The Markdown starts with a credit block: author, their links, page title, source URL, the author's last update and the date copied, and ends with the source line again. Build variants (leveling stages such as "Lvl 1-23") become `## ` sections with skill gems and supports, gear and key passives as list lines, followed by the author's notes. Text guides keep the author's sections as `## ` headings.
- Same rules as before: only when you click, only the open page, nothing sent or stored. Manual personal reference use only.

## 0.5.1 (2026-12-12)
- Fix: the Mobalytics panel did not appear when you reached a character page by clicking inside the site. The content script now loads on any `mobalytics.gg/poe-2/*` page; the panel shows there and the button is enabled on character pages only. Still click-only, nothing runs before you click.

## 0.5.0 (2026-12-12)
- New: **Copy as Markdown** panel on your Mobalytics PoE2 character page (`mobalytics.gg/poe-2/profile/<account>/characters/<name>`). Same Markdown format as the poe.ninja export, so the builder's character import reads it. Click-only and local: reads the open page (embedded character data and item tooltips) when you click, sends nothing. Temporary until GGG OAuth import works; manual personal use only (Mobalytics' terms forbid automated extraction).
- New host access: `https://mobalytics.gg/poe-2/profile/*` (content script only).
- Markdown: gem levels are left out when the source does not give them; the header says which site the data came from ("Mobalytics data: ...").

## 0.4.3
- Version bump for the listed AMO submission.

## 0.4.2
- Original extension icon and logo.

## 0.4.1
- MIT license, AMO lint fixes (no innerHTML), Firefox 140+ minimum for data collection permissions.

## 0.4.0
- Compare two poe.ninja characters, passive tree overlay, Copy as Markdown, Download .md.
