# Kingshot Rally & Garrison Calculator

A static web app that runs Kingshot Expedition fights on the
[kingshotsim.com damage formula](https://kingshotsim.com/damage-formula). Each job has its own
page, and `index.html` links to both:

- **`rally.html`:** find a rally that breaks a garrison.
- **`garrison.html`:** find a garrison that holds against one rally, several possible rallies, or
  rallies that arrive one after another.

```
python3 scripts/serve.py 8765    # then open http://localhost:8765 (no-cache dev server)
for t in test/*.test.js; do node "$t" || break; done
```

`test/ui.test.js`, `garrison.test.js` and `windows.test.js` run the real pages in Node on a small
DOM stub. `windows.test.js` runs both pages at once on one fake storage. They need a recent Node
version with `module.registerHooks` (tested on 24). They can't check layout or how browsers open
windows, so page changes still need a look in a browser.

## Using the two windows side by side
Open **Rally** and **Garrison** from the start page. Your browser decides whether each opens in a
tab or a window. To see them next to each other, drag one tab out into its own window. Each page
also has a link to the other one, which never replaces the page you're on. Using a link again
normally goes back to the page it opened before. Cmd, Ctrl or Shift-clicking works as usual, and
can open another copy.

- **Each page has its own** setups, search settings, joiner pool, waves, casualty settings,
  results, and its own Settings menu (server generation, mixed tiers and fatigue). It never changes the other job, except
  when you import a file and tick that job.
- **Only custom heroes are shared.** If you add or delete one, the other page uses the change
  straight away. It refreshes its hero lists only when that won't disturb your typing. Search
  results stay, and are marked as out of date.
- **If the same page is open twice** and both change it, the window that's behind stops saving and
  asks you: load the newer version, or keep this window's version (after confirming). It never
  replaces either one without asking.
- **If saving fails** (storage is full or blocked), a bar at the top says so and lets you try
  again. Your changes stay in that window, so you can still export them.

## Tabs

| | `rally.html` | `garrison.html` |
|---|---|---|
| 1 | Target garrison | Incoming rallies (as many as you like) |
| 2 | My rally | My garrison |
| 3 | Player stats | Player stats |
| 4 | Simulate | Simulate, against each incoming rally |
| 5 | **Find a winning rally** | **Find a winning garrison** |
| 6 | Rally chain (double and successive rallies) | Hold successive rallies |

The **Database** tab is the same on both pages: formula, troop stats, op codes, heroes, gear and
charms.

- **Setup tabs:** upload, drop or paste battle-report screenshots. They're read in the browser. You
  check the values, choose which side they go to, and press Apply (see "Reading screenshots"). A
  report can't tell which side is attacking, so a side's role never changes. Then set the leader trio and the joiners. The 4
  counted joiners (highest first-skill level, ties broken by join order) are highlighted.
- **Copy from another setup** copies into the setup you're editing, from this page or from what the
  other page last saved. It copies the account stats (default tiers, bonuses, hero stats, gear,
  passives) or the whole setup. It shows the new values and asks first. If the other page changes
  them in the meantime, it shows the new values and you copy again. The source never changes.
- **Simulate** runs one expected-value fight (chances count as averages) plus 400 random ones, and shows win, draw and hold
  chances, casualties, SkillMod families and a round-by-round log.
- **Find a winning garrison** changes only your garrison: leader trio, joiners and troop split,
  within its capacity, player limits and tiers. It never changes the incoming rallies.
  - **Labels** come from average fights. "Holds all" means a clean hold against every attacker searched.
    Otherwise it says "holds X of Y", and names the attackers that beat it and any draws.
  - **Chances:** hold and draw chances come from random fights and are shown separately, so they
    can disagree with a close label.
  - **If nothing holds**, it says so. The results are only the closest options, not wins.
  - **Use** loads a result into My garrison, then replays the fights. If they differ from the
    search (for example, because the players send other troop tiers), it says so.
  - **Check waves** tests a result against your successive rallies without loading it.
- **Garrison leader:** only the active leader's stats and heroes count. If a higher-power player
  joins a garrison, they replace the leader. The app doesn't check for this, so enter the active
  leader.

## File versions
GitHub Pages lets browsers reuse files for 10 minutes. Without file versions, an update could mix
new pages with old cached scripts, and the app wouldn't start. So each script and stylesheet has a
version based on its contents, such as `js/app.js?v=1a2b3c4d5e`. **After changing any script or
stylesheet, run this before committing:**

```
node scripts/version_files.mjs
```

- It updates the stylesheet and script addresses in the pages, and the import map that gives every
  script its version. Keep import lines in the code as normal relative paths, without versions.
- Don't use `import()` or workers. The map and load check only cover normal imports.
- `test/versions.test.js` fails if a page is out of date. `--check` does the same without changing
  anything.
- Browsers can also reuse an old page, which might then load a script from a newer update. If the
  app doesn't start for any reason, the page shows a message with a **Reload** button that gets a
  fresh copy of every file. This check is in `rally.html` and `garrison.html`, so it doesn't need
  the app's scripts.

## Interface rules
Keep the pages short and lined up: show what's needed now, and keep the rest one click away.
- **One layout for every section:** use `section(title, body, { info, tools })`. Its heading, info
  icon and options go in the left column, and its content goes in the right one, so everything
  starts on the same line. Use `full: true` only for long tables. There are no boxes around
  sections, only a line between them.
- **Rally and Garrison line up:** the same tab has the same sections, at the same height, on both
  pages. Rally is the compact one to match. Put anything only Garrison needs on an existing line.
- **Explanations** go in a `help(topic, text)` info icon, straight after the heading or label they
  explain. Keep them short, and say "average fight", not "expected value".
- **Sections people rarely need** use `panel(id, title, body)`. Closed, they're one line with a short
  summary (`meta`). They stay as the user left them until the page is reloaded. Use
  `keepOpen(id)` for a small `<details>`.
- **Warnings that can change a result or lose data stay visible**, outside closed sections and info
  icons. Examples: possible double counting, troops over the capacity, presets in the wrong role,
  out-of-date results and saving conflicts. `test/ui.test.js` checks several of these.
- **Hidden settings** that change results also show a label: next to the Settings menu, or on a
  closed section. Players' own tiers always show if they're set.
- **Tables you type in** use `<table class="fixed">` with the shared column widths (`w-type`,
  `w-tier`, `w-hero` and so on), so columns line up between tables. Controls fill their cells and
  are all the same height. Anything worked out from a box goes under it (`.alt`).
- **Labelled fields** use `<dl class="form">`: labels on the left, controls on the right.
- **Results** start with the answer, then one bar for the chances (`oddsBar` in `simulate.js`), then
  a few numbers. Put the rest under "More" or in a panel. Don't repeat what every row shares: say it
  once above the table. Each section has at most one main (gold) button.
- **Choosing one of a few options** uses `.segmented`. Everything works with a keyboard, and nothing
  scrolls sideways on a 375px-wide phone, except inside a table.

`section`, `panel`, `help` and `keepOpen` are in `js/ui/dom.js`. `styles.css` is ordered by part:
layout, controls, tables, results. Change the rule that's there instead of adding one that overrides it.

## How armies are ranked
The exact rules are in `js/objectives.js`. Goals are compared in order and never added into one
score, so a lower goal can't outweigh a higher one.

**Rally**
1. It wins.
2. Between wins: fewest own losses. Without a win: most garrison destroyed, then fewest own
   losses.

**Garrison against possible rallies** (one, or every ticked rally). Each hits the full garrison.
1. It holds against every rally (the worst case).
2. The weighted share of rallies it holds against (the average).
3. The lowest margin. Gaps under 0.5 percentage points count as ties, so the average can decide.
4. The weighted average margin.

The margin is the share of your troops left minus the share of attackers left. A held fight gives
your surviving share, a draw gives 0, and a loss gives minus the attackers' surviving share. With
one rally, this is simply: hold, then most troops left, else fewest attackers left. Survival comes
before margin, so a rally nobody can stop doesn't decide how you do against the others. Attacker
losses can't separate two holds, because a held fight always wipes out the whole rally. Weights
change only the averages (2 and 4).

**Garrison against successive rallies**
1. Waves held before the first one that isn't a clean hold.
2. Troops left at the end (0 unless every wave is held).
3. Fewest attackers left in the wave that ended the streak, as a share of that rally.

**Rally chain optimizer:** breaks the garrison with a clean win (fewest own losses first), then
leaves the least garrison. A draw ranks between the two.

**Random fights decide the top rows.** Expected-value fights choose a shortlist: the top 6, the best
split of other joiner sets up to 12 rows, and the best result of each army type. Joiner sets that
tie in expected value but roll different chance skills are added (up to 2 for each). Quick random
fights then look for better splits and joiner sets, starting from the shortlist, and add what they
find. All of these are then ordered by 200 random fights per opponent (rows with a chance shown):
- **Rally:** win chance in 5-point steps, then fewest average losses. If the chance is about 0:
  most garrison destroyed, then fewest losses.
- **Possible rallies:** the worst hold chance, the average hold chance (both in 5-point steps),
  the worst average margin, then the average margin.
- **Successive rallies:** average waves held (in 0.05 steps), average troops left, then fewest
  attackers left.

The rows below the shortlist are ordered by expected value only. "Check" shows a row's chances
without changing the order. The chain optimizer also shows chances but ranks by expected value. The
random fights use a fixed seed, so the same search gives the same order. Each run starts with the
same random numbers for every candidate. They only stay matched while the candidates roll the same
number of times, so this makes results repeatable but doesn't remove all the noise.

**Best of each army type** (infantry-, cavalry- or archer-heavy, balanced) uses the same order. If
any checked result of that type succeeds in expected value, the card shows one that does.

**Draws:** both sides can be wiped out in the same round. That isn't a win or a hold. It's shown
separately, and the app doesn't guess who keeps the building. A fight stopped by the simulator's
round limit isn't a win or a hold either. So the hold chance is **not** 100% minus the win chance.

**Changes from earlier versions**
- Losing rallies used to be ranked mostly by trade ratio. A 3-troop rally that killed 6 of 900
  could rank above an 810-troop rally that killed 628. Armies of the same size, which is what one
  search compares, keep the same order as before.
- **Earlier rally rankings that used the Defensive preset were overstated**, so don't rely on them
  (see Leader trio presets).
- The shortlist's random-fight ranking is new, so the top results can be in a different order.

## How the search works (`js/solver.js`)
One search is used for both jobs. It changes one side and scores it in a scenario
(`js/scenarios.js`). The opponents are prepared first and never changed.

1. **Screening.** With a fixed troop split, joiners change only six expected-value numbers: attack
   and defense skill strength for each troop type. Apart from rounding, a set that's no better on
   all six can't do better, whether attacking or defending. The search keeps every undominated set
   for each leader trio, then more layers until there are at least 25. If there are more than 90,
   it picks between them with quick fights in the real scenario, and the results say so. With
   every hero available, about 13 sets per trio are undominated, out of thousands. A
   defensive set is never dropped just because it's weak in attack.
2. **Splits.** Every set is tested on every troop split, all at the same total size. With the real
   army, this includes the extreme splits your players can send, such as the most infantry
   possible.
3. **Random fights** check the shortlist.
4. **Searching outward.** The average fight can put a cluster of fragile splits on top, while a safer
   split ranks 30th. So the search starts from the best checked army of up to 3 army types and moves
   20, 10, then 5% of the troops between types while 60 random fights say it helps. It then tries up
   to 8 other joiner sets on the best split, and repeats the 10 and 5% moves from each find with all
   200 fights, because 60 can't tell a 96% chance from 99.8%. The best finds get the full check and join the ranking.

`test/search.test.js` checks this against brute force in six small cases, covering both jobs. The
best result has the same score in all six. It also has a case where the best garrison against one
rally falls to a second rally, while the best garrison for both holds.

**Limits**
- Splits are tested in steps (5-25%), so a better one can fall between two steps.
- The outward search starts from an expected-value shortlist and only follows improvements, so a
  better army far from all its starting points can be missed.
- Chances have random error: about 3.5 percentage points (one standard error) near 50% with 200
  fights.
- The chain optimizer's beam search (6 plans kept, 24 joiner sets per wave) isn't guaranteed to
  find the best plan.
- **Smallest size** uses expected value with the same troop mix and tiers. Success isn't always
  steady as size grows, so it samples about 60 sizes, then narrows down the first step from failing
  to working. It warns when a larger size it tested fails. It can miss changes between sampled
  sizes, so treat it as a tested size, not a proven minimum.

## Several rallies in a row (`js/chain.js`)
Both jobs use the same rules. Wave 1 hits the full garrison. Each later wave hits what's left, with
the same garrison stats and skills, and armyMin is fixed again for each fight. Reinforcements can
arrive before a wave, up to the garrison capacity.

- **Rally chain** shows losses per wave, the garrison left, and the chance that it's broken by each
  wave. "Find next rally" searches against what's left after a wave, and "+ Wave" adds a search
  result. **Optimize the chain** (`js/chainopt.js`) picks joiners and splits for 1-4 waves. Each
  wave keeps its leader account, size, tier mix and reinforcements, and extra waves use "My rally".
  In a *double rally*, each player joins one wave. In *successive* rallies, players can rejoin.
- **Hold successive rallies** counts clean holds in a row, and stops at the first wave that isn't
  one. Later waves are still shown, because reinforcements may keep fighting, but they don't count.
  Each wave is a copy of an incoming rally, so it only changes when you update it. "Find a garrison
  for these waves" searches for one garrison to face the whole sequence. **A garrison can't be
  rebuilt between waves:** leaders, joiners and troop types don't change, and lost troops aren't
  replaced. Only add reinforcements that can really arrive. They fight with the garrison's average
  tiers, which is an approximation.

## Leader trio presets
The kingshotsim presets are fixed totals that include level-10 widget skills. Each one only fits
one role:

| Preset | Works for | Widgets that don't work in the other role |
|---|---|---|
| Offensive (Amadeus, Petra, Marlin) | Rally | Amadeus and Petra: only when leading a rally |
| Defensive (Eric, Hilde, Jaeger) | Garrison | Eric: only when defending |

So searches for rallies can only use the Offensive preset, and garrisons only the Defensive one (`js/presets.js`,
which also checks the server generation). Older saves keep their preset. If it doesn't fit the
side's role, the app warns that the result is overstated, and never ranks it, even as "Your trio".
To try the other trio, pick its heroes one by one. The preset totals in `js/db.js` haven't changed.

## Saved data (`js/storage.js`, `js/migrate.js`)
Everything is saved in this browser. Both pages can be open at once, so each kind of data has its
own key:

| Key | What's in it | Written by |
|---|---|---|
| `kingshot-calc-rally` | The Rally job and its revision | Rally pages, or an import where you tick Rally |
| `kingshot-calc-garrison` | The Garrison job and its revision | Garrison pages, or an import where you tick Garrison |
| `kingshot-calc-shared` | Custom heroes, and any old fields this version doesn't use | Both pages, merged item by item |
| `kingshot-calc-tab-rally`, `kingshot-calc-tab-garrison` | The open tab | That page |
| `kingshot-rally-calc-v1` | The old app's save | **Never written.** It stays as a backup |

- **Jobs:** every save gets a new revision. Before writing, a page checks that the saved revision
  is the one it last loaded or saved. If it isn't, nothing is written and the page asks you.
- **Custom heroes:** just before each write, the page re-reads them and merges each hero, keeping
  the newest change. Deletions are kept as markers, so a window with older data can't bring a hero
  back. The markers are never removed, but they're small.
- **Locks:** saves use `navigator.locks` where the browser supports it. Without it, the check and
  the write still happen in one step, but two windows can save at almost the same moment. Then one
  save is lost, until the other window notices. A custom hero change is merged back in
  automatically. For a job, the window whose save was lost shows the conflict notice. This needs
  that window to still be open: if it's closed first, its last change can be lost. As a page
  closes, its last save can't wait for a lock, but it still checks the revision.
- **Upgrading:** the first time each page opens, it creates its own job from the old save. The
  result is always the same, so it's safe to open both pages at once. The old save becomes the
  Rally job, and its custom heroes become shared. A new Garrison job only takes its server generation,
  Mixed tiers and Fatigue settings. Once the new keys exist, later changes made in the old app
  aren't picked up.
- **Unreadable data** is copied to another key (ending in `-unreadable`) before anything replaces
  it. If that fails, or if the data is from a newer version, the page doesn't save over it.
- **Roles:** each side's role comes from its slot (My rally, Target garrison, My garrison, incoming
  rallies and waves), never from a file, a copy or a screenshot.

**Export** saves both jobs and the custom heroes in one file. It uses this page as it is now, even
if it isn't saved yet, and reads the rest from storage. Another window's unsaved changes aren't
included. Any saved data this version can't read is added as raw text. The app doesn't import that
part. You choose the filename. In desktop Chrome, Edge and similar browsers the system Save window
opens, so you also choose the folder. Other browsers don't let websites choose a folder, so their
download settings decide where the file goes (`js/save-file.js`).

**Exporting one side:** choose it under Settings → Export. The file has only that side and the custom
heroes it uses. The other side, fight rules and waves aren't in it.

**Importing one side:** any export works. With a full export, choose "One side only", then the side
in the file and the side it replaces. A garrison page can also add a rally as a new incoming one.
Nothing else in the job changes (`importSide()` in `js/state.js`). If the side had the other job in
the file, capacity and territory stay as they are. A custom hero you already have under the same
name is kept unless you tick the box to replace it, because heroes are shared by every side.

**Import** checks the whole file, shows what's in it, and lets you choose Rally, Garrison and
custom heroes. The other page's job is never ticked for you. A job is replaced completely. Custom
heroes are added or replaced by name, and the others are kept. Files from the old app only have the
Rally job and custom heroes. If the saved data changes while you're choosing, nothing is imported.
If a write fails, the earlier data is put back, and if that fails too, the app says so. If the
other page is open, it asks which version to keep.

**Reset** only resets the page you're on. The other job and the custom heroes don't change.

## Code
| File | What it does |
|---|---|
| `index.html`, `rally.html`, `garrison.html` | Start page (plain links, no script) and the two pages. `<body data-job>` sets the job (`js/job.js`) when the page loads, and it never changes |
| `js/app.js` | Startup for both pages: tabs, form fields, header buttons |
| `js/engine.js`, `js/db.js`, `js/heroes-data.js`, `js/army.js` | Fights, game data, player limits |
| `js/objectives.js` | Ranking rules, labels and the size scan (no engine or page code) |
| `js/scenarios.js`, `js/solver.js`, `js/roster.js` | What each search fights, the search itself, and roster matching at each player's skill level |
| `js/chain.js`, `js/chainopt.js` | Successive rallies and the rally chain optimizer |
| `js/roles.js`, `js/presets.js` | Roles, copying and merging sides, and which presets fit which role |
| `js/migrate.js`, `js/side-upgrade.js` | Job format, filling gaps, the old save, and checking files |
| `js/storage.js` | Keys, revisions, merging, locks, import and export. No page code |
| `js/state.js` | This page's job only, saving, unsaved results, and `applySidePatch` |
| `js/ui/` | One module per tab, plus `dom.js` (shared helpers, including help tips, closed sections and menus), `data.js` (notices, conflicts, import, reset) and `ocr-panel.js` (screenshots) |

## Data
| What | Source | File |
|---|---|---|
| Formula, SkillMod op codes, rally rules, kingshotsim joiner values, troop base stats T6, T9, T10 (TG0–5) and T11 | kingshotsim.com | `js/db.js` |
| Troop base stats T1–T5, T7, T8, TG multipliers, TG skill numbers | [Absy's open-source simulator](https://github.com/Absyyyyyyy/ksbattlehelp_public) (MIT, commit `463dba7`, same author as kingshotsim) | `js/db.js` |
| Widget Expedition skills | kingshotguide.com, ks.h5joy-games.com (formerly kingshot-data.com), kingshotmastery.com, checked against Absy's code | `js/heroes-data.js` |
| Hero roster, Expedition skill values per level, max-star Expedition %, exclusive gear, gear/charm ladders | KingshotPro API (CC-BY-4.0) | `data/kingshotpro/` |
| Skill → op-code mapping (hand-curated) | ours | `js/heroes-data.js` |

Refresh the raw KingshotPro data with `scripts/fetch_kingshotpro.sh`. After a refresh, check
`js/heroes-data.js` for new heroes or changed skills.

## TrueGold troops
Each tier (T1–T11) has TrueGold levels TG0–TG8, picked separately from the tier. Compared with
plain (TG0) troops:
- **Base Attack and Health go up** by ×1.04 / 1.092 / 1.147 / 1.204 / 1.265 at TG1–5. Base
  Lethality and Defense stay at 10.
- **Troop skills unlock at TG3, improve at TG5, and gain extras at TG8.** They come on top of
  cavalry bypass (20%) and archer volley (10%), which troops have from T7 on (reported by a player,
  no published source). In a mixed squad only the T7+ share uses them, and an average level like 6.5
  counts as half T7:

| | TG3 | TG5 | TG8 |
|---|---|---|---|
| Infantry, Unyielding Shield | 25%: −36% damage taken | 37.5%: −36% | 37.5%: −46%, and +4% Defense |
| Cavalry, Assault Lance | 10%: double damage | 15%: double damage | also 10%: half damage taken |
| Archers, Howling Wind | 20%: +50% damage | 30%: +50% | 30%: +75%, and +4% Attack |

How sure we are:
- **TG3: confirmed.** kingshotmastery.com's [Castle Battle guide](https://kingshotmastery.com/guides/kingshot-castle-battle-guide)
  quotes the in-game tooltip, and Absy's code has the same numbers.
- **TG5: probable.** All of it is in Absy's code. kingshotguide.org's
  [TG5–TG8 guide](https://www.kingshotguide.org/guide/kingshot-tg5-to-tg8-upgrade-guide) confirms
  only the cavalry 15%.
- **TG8: probable.** That guide and Absy agree on the extras. The infantry and archer extras only
  count when the TG5 skill fires, and add to it. Adding the +4% as percentage points, and whether
  reports already include it, is an assumption.
- **No source gives a minimum troop tier** for these skills, so they depend on TG level only.
- **In the formula** (probable, follows Absy's engine): a multiplier outside SkillMod, equal to the
  attacker's "dealt" × the target's "taken". Monte Carlo rolls each once per squad per round. In
  Blend, a partly covered squad gets the effect scaled by its share of troops. In the batch modes
  the front batch counts.
- **Switch:** "TrueGold troop skills" under each side's Troop stats table (`side.tgSkills`, on by
  default). Off also removes the TG8 +4%, but keeps the TG base stats. With it on, saves that use
  TG3+ troops (the old T10.3–T10.5) give different results than before.

Stat grades are shown in the Database tab:
- **confirmed**: T6, T9, T10 and T10 TG1–5, as graded by kingshotsim.
- **probable**: T1–T5, T7, T8 and T11 at TG0.
- **derived**: every other TG cell (TG0 × the multiplier). TG1–5 were checked against a second table
  labelled by tier and TG ([kingslop](https://github.com/ReubeyWynne/kingslop)): all 396 cells are
  within 1 point, 361 exactly. **The TG6–8 multipliers have one source and no stated basis.** Both
  tables go back to State of Survival data, so they aren't fully independent.

**Old ids:** T10.1–T10.5 were T10 at TG1–TG5. Absy's parser and the labelled table both show this.
They still work as aliases of `T10-TG1`–`T10-TG5`. T11 is T11 at TG0. T12 isn't available.

**Batch order** is tier first, then TG, so T11 TG0 goes ahead of T10 TG5 even though its stats are
lower. Kingshot doesn't publish the real order.

### Average troop levels from battle reports
A report's "Lv. 8.4" is the average level of that troop type, and the TrueGold badge is an average
too (kingshotguide.org's battle report guide, seen only in search results because the page was
gone). "Lv. 10.1" is not T10 TG1. Pick "Avg" in a tier menu, or in code:

```js
import { resolveLevel } from './db.js';
const r = resolveLevel({ level: 8.4, tg: null }); // one troop type; tg null = no badge = TG0
// { ok: true, id: 'L8.4', stats, approx: true, conf: 'approx', note }
// { ok: false, unsupported: true, reason }   e.g. above 11, below 1, or a TG that isn't 0-8
if (r.ok) side.tiers[type] = r.id;            // or a row's tiers[type]
```

- Stats are a straight line between the two nearest tiers at the same TG. This is an
  **approximation**: 8.4 can be many different mixes, and the stats of an average level aren't the
  average of the real stats. A TG badge is applied to every troop, skills included.
- A report average covers the whole army, so set the side default and clear row tiers that don't
  apply. The id works in row tiers, `tierMix()`, saved wave mixes and all three mixed-tier modes.
- In Strongest / Weakest first an average level is **one batch**, placed by its number. The real
  batches are unknown, so a side using only an average level gets the same result in all three modes.

## Widgets (exclusive gear)
Each legendary leader has a **Widget level** (0 = not owned, up to 10).
- **Expedition skill:** +5 / 7.5 / 10 / 12.5 / 15% at level 2 / 4 / 6 / 8 / 10. Odd levels upgrade
  the Conquest skill, which rallies don't use. Each skill works in **one role only**:

| Stat (op) | Only when leading a rally | Only when defending |
|---|---|---|
| Attack (102) | Amadeus, Petra | Saul, Zoe, Long Fei, Wee & Woo |
| Lethality (101) | Helga, Marlin, Rosa, Thrud, Yang, Ava | Jabel, Margot, Sophia |
| Defense (112) | | Eric, Vivian, Triton |
| Health (113) | | Hilde, Jaeger, Alcar, Charles |

- The role comes from `side.role` (`'rally'` or `'garrison'`). A widget does nothing when its role
  doesn't match, or when the side has no role.
- The skill raises the stat itself, together with territory, pets and buffs (see the next section).
- **Values, stats and roles: confirmed** (three sites agree on all 19 Gen 1-6 heroes; Gen 7
  comes only from Absy). **Levels where the
  skill improves: probable** (kingshotmastery.com and Absy). **Op codes: probable** (Absy's code; the
  kingshotsim presets only add up with +15 on these ops for their six heroes).
- **Lethality/Health stat:** only level 10 is published. Lower levels are **derived** (maximum ×
  level / 10, as in Absy's code). They only apply in account-only mode, and typed numbers win.
- **Report totals already include an active widget skill**, so it's only added with Account only.
  The guide below shows this in its reports, and Absy's importer agrees. If a side's totals don't
  include it (a report from the other job, or an older widget level), tick "Mine don't, add them"
  (`side.widgetNotInReport`). The note shows whenever an active widget meets report totals. Saves
  from before this change drop the old, opposite setting (`widgetInReport`).
- Kingshotsim presets already include widgets, so levels are ignored with one. Epic and rare leaders
  and joiners never use widgets.
- **Older saves** start at level 0. Account-only saves always used the level-10 stats, so those are
  kept as typed overrides and results don't change. Clear them to follow the widget level.

## Pets, buffs and debuffs
`js/pets.js` has the data and `boosts()`, which adds up everything that raises a stat in a fight.
The formula is from the community guide "How Much Power Do You Really Have?" (r/KingShot, based on
Whiteout Survival research). `test/pets.test.js` checks its worked examples.

    C = (A × (1 + x) + x − y) / (1 + y)      the same as  1 + C = (1 + A)(1 + x) / (1 + y)

- **x** adds up the side's own boosts to a stat: active widget, territory (10%), pets and typed buffs.
- **y** adds up the enemy's debuffs. Damage is attack ÷ defense, so `perTroopStats` counts a debuff
  as the same factor on the side that uses it. "Per troop" numbers therefore include it.
- **Pet levels** also give Attack and Defense. The guide counts those as basic bonuses, so report
  totals and the Bonus Overview already include them and the app doesn't ask for them.
- **Pet skills** are Off by default. With Report totals, a visible note says to turn off any that
  were active in that battle. The same goes for the territory box.
- **Great Moose** raises a rally's Capacity, if one is set. **Mighty Bison** raises the leader's
  march limit in searches, if one is set in the player details.
- **Pet generation** only filters the list. A pet that's on stays listed and keeps counting.
- **Sources:** skill values and generations are from kingshotguide.org, a single fan site (the top
  Moose and Grizzly Bear values also match kingshot.net). KingshotPro has pet levels but no skills.
- **Assumption:** only the leader's pets count. The guide's author says so about gem buffs.

## Player stats tab
`js/player-stats.js` has the maths, `js/ui/stats.js` the tab. It works on any side of the page.
- **Raise stats** (`side.statPlus`) adds points to the stats entered for the side. Only the benchmark fight
  on this tab uses it, and it averages the Simulate tab's fight over the same random rolls before and after.
- **All troops** (`statPlus.all`) counts for every type, on top of the type's own points.
- **What helps most** (`js/stat-impact.js`) raises each stat on its own and shows the change in
  battle score: own troops left % minus enemy troops left %, averaged over 200 random fights. One
  average fight isn't used, because it changes in jumps and small raises can look worthless. Below a
  target win chance (50% unless changed), it also finds about how many points in that stat reach it, up
  to 1,000. Equal points are
  compared, not what they cost in the game. The file has no page code, so an optimizer can use it.
- **Fewest points to win** (`js/min-stats.js`) searches for the smallest total that reaches the target,
  split over the 12 stats. It adds points where they help most until the fight is won, tries going
  all in on one type for damage and one for taking hits, moves points
  between stats while that lowers the total, and settles the total so it also wins 500 fights with other rolls.
  Slower random searches found totals 0 to 2% lower.

## Stats, hero gear and army count
- **Troop stats** (per side): either *Report totals*, where hero stats and gear are already
  included, or *Account only*. With Account only, each leader adds to its own troop class:
  Expedition Atk/Def % from its stars, exclusive-gear Let/HP % for its widget level, and the 4
  hero-gear pieces.
  Helga and Amadeus passives apply account-wide. Hero placeholders are max-star values, so type
  your real ones over them.
- **Capacity**: the leader fills first, then joiners in join order. Marches past the rally or
  garrison cap are cut off.
- **Search** uses your real army by default: what each player on "My rally" or "My garrison" can
  send, capped by capacity. Splits are clamped to what you actually have.
- **Fail-safe**: rare heroes (Edwin, Forrest, Olive, Seth), heroes with a non-combat first skill
  (Diana) and any unknown name still take a joiner/leader slot but have zero effect. In the
  search they only fill slots that real heroes can't.

## Casualties vs deaths
Fights run until one side has no troops left. Kingshot PvP has no round cap or retreat point;
only Bear Hunt caps at 10 rounds. So the loser's **casualties** are always 100%. Casualties are
then split the way battle reports do (`js/casualties.js`, under **Dead and injured** on the Simulate tab):
- **Rally on a city:** 35% of the attacker's casualties die. Defenders lose nobody until their
  infirmary is full, and the overflow dies (official Kingshot Combat FAQ).
- **King's Castle / fortress:** all casualties go to the infirmary until it's full.
- **Enlistment Office:** saves 70% of the attacker's overflow. It's inactive when defending.
- **Lightly injured share:** not published. "Calibrate" derives it, and the dead %, from a real
  report.
- **Rally chain:** the target's infirmary fills up across waves.

## Server generation
**Settings → Server generation** (separate on each page) hides legendary heroes from later generations in every
hero dropdown and every joiner pool. Searches also never try them. Epic, rare and custom
heroes are always shown. A kingshotsim preset isn't offered when one of its leaders is above the
limit, and every search only uses joiners within it. If a hero you already picked is above the limit, it stays selected and is
labelled "(Gen N: above server gen)", so nothing changes behind your back.

## Reading screenshots
Images are read on your device and never uploaded. The reader needs an internet connection the
first time, to download Tesseract.js and its English data.

**What it reads**
- The *Stat Bonuses* table, the troop counts, the decimal level under each troop icon, and the
  TrueGold badge.
- *Hero Comparison*: class badge, hero, hero level, stars, widget level, gear +N and mastery.

**How it works**
- `js/ocr-layout.js` finds each section by its shapes, with no fixed pixel positions.
- `js/ocr-cells.js` reads each value separately, several times with different processing. A value
  is accepted only when the reads agree **and** match the digits and decimal point counted in the
  pixels. Every digit is also compared with the same digit elsewhere in the screenshot.
- Anything else is flagged or left blank. Flagged values aren't applied until you tick "correct" or
  type over them, and blanks never overwrite existing values.
- Stats go by the row's **label**. If the label and the row order disagree, the row is flagged.
- If only a quarter of the stat labels or fewer can be read (such as in another language), stats
  are read **by order**. See below.
  Stats are shown as Attack, Defense, Lethality, Health, and types as Infantry, Cavalry, Archer.
- Heroes go by their **class badge**, because the game lists infantry, *archer*, cavalry.
- Governor gear on a hero page looks like a row of troops. On a hero page without a stats table,
  `dropFalseTroops` drops that row unless it has a clear level or three clear counts on one side.
- Hero levels are white, or **yellow when the level comes from the Drill Camp**. Yellow is only
  tried when the white read isn't clear, and has to pass the same checks. If the two reads give
  different values, the level is flagged. Levels aren't used in calculations.
- A percentage with a shape wider than it is tall is flagged, because compression can join two
  digits ("71").
- Unknown layouts use the old text reader, and every value it finds needs confirming. "Left side
  only" and "right side only" read the whole image and keep one side.
- **Remove** clears a screenshot and its results, before or after applying. Applied values stay.
- Each screenshot keeps its own results, because they can be from different battles. You choose
  where each side goes, since the game's left side isn't always the attacker. Stats, counts,
  levels and heroes can be applied separately.

**Other languages (reading by order):** this works for both sides at once.
- **Full table:** it can only fit one way, so all 12 stats are filled in without asking. This needs
  exactly 12 rows, at least one readable value in each, and no label that disagrees (`autoTop`). A
  note that's always visible asks the user to check one row, and they can turn the stats off.
- **Anything else**, such as some rows cut off: the app shows one row's values and asks which stat
  it is. **No stats are used until the user answers**, because a wrong answer puts every value in
  the wrong place. Only stats that fit the number of rows are offered.
- If a label that was read doesn't fit the answer, every value is flagged.
- Only when reading by order can numbers also look like `313,6%`, `397.569`, `397 569` or `397'569`, and a comma
  can be the decimal point. They still have to pass the same checks. English reports still only
  use the English format.
- **Traditional Chinese is confirmed for the stats page, from one real screenshot.** Its order,
  number format and "Lv." match English. Its hero page hasn't been tested.
- **Other languages aren't confirmed.** This assumes they list stats in the same order. Also
  untested: layouts that run right to left, other number formats in the game's own font, and
  translated versions of "Lv.". Levels after one may be flagged or left blank.
- The code is `readByOrder` (`js/ocr-report.js`), `orderQuestion` and `statsByOrder`
  (`js/ocr-order.js`), and `worldNumbers` (`js/ocr-cells.js`). To test it with real OCR, add
  `--order` to the command below. It covers the labels on the real screenshots, and makes reports
  in six languages. These use approximate labels, not the game's own wording, and ordinary fonts.

**Troop levels and TrueGold:** a level such as 8.4 is shown as an average, not a troop tier
(`T10.1`–`T10.5` are something else). "No badge", "badge not readable" and "badge number" are kept
apart. **Average levels** is ticked by default. If it's unticked, the result says the tiers weren't
changed. Applying a level sets that type's default tier to the average
and clears its per-player tiers, which would otherwise override it. A type whose badge is unknown
isn't applied. Changes go through `changeSide()` in `js/state.js`.

**Assumed skill levels:** screenshots don't show Expedition skill levels. `js/skill-rule.js` only
assumes what Kingshot guides say: a hero with **4 or more stars can have skill level 5** (3 skills
for legendary heroes, 2 for epic). Below 4★ no Kingshot source gives the limit, so nothing is
assumed. The same goes when the hero or stars are unknown, or the hero is rare. This is a maximum,
not what the player has. It's always labelled "assumed" and can be edited. Sources and confidence
are in the file.

**No double counting:** report bonuses already include hero stats and gear, so applying stats also
switches that side to "battle-report totals". Gear levels are never turned into stats.

**Hero matching** (`js/hero-match.js`): compares the uncovered middle of the portrait with a 12×6
grid of average colours for each hero of that class. No artwork is stored. A hero is preselected
only with a score of at least 0.80 and a 0.12 lead over the next one. Otherwise it shows
"Unknown: pick a hero" with the closest three. Heroes missing from `HERO_DB`, new hero skins and new
portrait art can't be recognized. Wrong heroes scored up to 0.78 in tests, close to the 0.80 limit,
so check the hero name.

**Limits**
- Only eight real screenshots were available (seven English from one phone size, and one cropped
  Traditional Chinese stats page, all with positive bonuses).
- Partly filled stars aren't counted on portraits under 100 px. Full stars still are.
- Text over artwork that is less than about 9 px high is always flagged, so full-size screenshots
  work best. Very small or heavily compressed images mostly come out flagged or blank.
- Darkened or filtered images can hide the white portrait frames, so no heroes are found.
- If a side shows fewer than three troop types, its troops are left out, because there are no type
  labels to go by.
- Gear and widgets are tested with orange tiles only. A hero without a widget, or with other gear
  colours, may be flagged or left blank.
- Negative bonuses are always flagged.

**Private end-to-end tests:** the real screenshots contain player names, so they stay in the
git-ignored `test_human/ocr/` folder along with `truth.json`. The runner prints only numbers. In a
directory outside the repo, run `npm i --save-exact tesseract.js@5.1.1 sharp@0.34.4`, then:

```
OCR_NODE_MODULES=<that directory>/node_modules \
KINGSHOT_OCR_FIXTURES=./test_human/ocr \
node test/ocr-fixtures.mjs --variants --holdout --holdout2 --holdout3 --synthetic --order -v
```

It exits with 0 if everything passed and 1 if anything failed, including any wrong value that was
accepted. **77 means it was skipped** and nothing was tested, so it isn't a pass.
`--synthetic` and `--order` also work without the private screenshots, and say so.
`scripts/eval_heroes.mjs` tests hero matching on public portraits only. Use
`scripts/build_hero_refs.mjs` and `scripts/build_badge_refs.mjs` to rebuild the comparison data
after adding a hero. Each script explains its setup at the top.

## Troop entry & availability
- **⇄ Troop counts / ⇄ Ratio and march** shows the current format and swaps each troop table between *troop counts* and *ratio % + march size*. The
  other format is always shown on the line underneath (e.g. `= 50% / 20% / 30% · march 200K`).
  Ratios that don't add to 100 are scaled.
- **Show player details** (for the leader and each joiner): their own troop tiers, max Inf/Cav/Arc the player can
  send, their march size, and which first heroes they can bring. Empty fields mean "exactly what
  they send now / their picked hero".
- Searches with "Use my real army" and the chain optimizer (for new waves) only use troop splits the
  players can actually send. That's an exact check over the per-player caps (`js/army.js`,
  Gale/Hall condition), not just per-type totals.
- **Joiners → All joiners**: finds the best joiners possible, whoever your players are. It can use
  every hero whose first skill affects fights (including custom heroes), at level 5, any number of
  times. The server generation still applies. Troops are a separate choice: turn off "Use my real
  army" to test any mix. The chain optimizer uses this choice too. With no player limit,
  "Players join once" makes no difference.
- **Joiners → Choose heroes**: enter how many players can bring each hero, and its skill level.
- **Joiners → My rally's / garrison's players**: the search picks one hero per player from the
  heroes they own, at that player's skill level (bipartite matching). If four can't be matched, it
  uses as many as it can.
- **Use** assigns the chosen heroes to the players who own them and divides the troop mix across
  players within their caps (max-flow). Unused joiners become troops-only.

## Who wins, and mixed troop tiers
- **Winner:** the side with troops left when the other side reaches zero. Kingshot PvP fights run
  until one army is gone, with no round cap or timeout (kingshotsim, confirmed from the engine).
  Kills and trade ratio don't decide the battle, and searches don't rank by trade ratio. Both
  sides can reach zero in the same round (a draw).
- **Per-player tiers:** every player row has a tier for each troop type (blank = the side's
  default tier in the Troop stats table). The search and the chain optimizer use the tier mix that
  each troop split actually produces from who sends what.
- **Mixed tiers** (header setting). Kingshot doesn't publish how several tiers of one troop type
  fight, so you can pick and compare against your battle reports:
  - *Blend* (default): one squad with troop-weighted average attack/defense per troop. Losses come
    off every tier proportionally.
  - *Strongest first*: tiers fight in batches, highest tier in front. Only the front batch attacks
    (its own troop count feeds the army factor) and takes hits. Damage beyond it carries into the
    next batch, converted by the defense ratio.
  - *Weakest first*: the same, with the lowest tier in front.

## Number entry
Number boxes accept K/M/B shorthand (`250k`, `1.5M`, `2B`) and separators (`1,200,000`).
Troop and capacity boxes redisplay compactly when you leave them (`40000` → `40K`), and hovering
shows the full number. Invalid entries get a red outline and aren't saved.

## Known gaps / assumptions
- **TrueGold:** no stats for T12, no second source for TG6–8 stats or the TG5 infantry and archer
  chances, and nothing official for any TG number. See "TrueGold troops" for the assumptions.
- **Widgets:** no published stats below level 10. Gen 7+ heroes aren't in the hero list.
- **Presets with Report totals:** kingshotsim's preset totals include widgets, and so may the report.
  Picking the heroes one by one avoids counting them twice.
- kingslop also models infantry taking less damage from cavalry ("Bands of Steel", +10% defense).
  kingshotsim says there's no defensive type bonus, so it isn't modelled.
- Absy blends mixed tiers with a geometric mean and uses the most common TG for skills. This app
  uses a troop-weighted average and the share of troops that have each skill.
- **Not in the KingshotPro API**: hero stats for each star level (only the max-star Expedition
  %), and combat stats for T6+ troops. Report bonuses already include hero star stats, so the
  engine doesn't need them.
- Skills marked `approx` are timed, every-N-turns or extra-hit effects. They are folded into an
  expected per-round chance: a skill with chance p that lasts n turns is active 1 - (1 - p)^n of the
  time. Skills marked `not modelled` do nothing in battle.
- **Leader skills follow Absy's simulator** (`data/catalog.py`). KingshotPro disagrees on Jabel's
  third skill (it says Lethality, Absy says damage), and on what grows with level for Jaeger's first,
  Long Fei's first and Yang's third. **Gen 7 (Charles, Ava, Wee & Woo) comes only from Absy.**
  The screenshot reader has no Gen 7 portraits, so those heroes must be picked by hand.
- Absy adds widget skills to other bonuses of the same kind. This app multiplies them, because the
  guide's battle reports show that.
- **Average and random fights differ on purpose**, as in Absy's simulator. Random fights roll per-hit
  skills (Petra's Evil Eye, Margot's Sleight Hand and dodge, Yang's Ice Zone, Long Fei's Art of War,
  Thrud's Reckless Charge) for each troop type's hit, multiplied with everything else. Average fights
  add them to other bonuses of their kind. Evil Eye counts as active 87.5% of the time there (three
  chances at 50%), but kingshotsim's preset still says 50%.
- Skills on a fixed schedule (Alcar, Vivian, Yang, Thrud, Ava) happen on set turns in random fights,
  and copies from several joiners add up. Copies of a chance skill share one roll.
- Lasting effects run for their full duration. Absy's random mode ends them a turn early, ends Zoe's
  3-turn skill after one hit, and never triggers Sophia's Terror bonus. Its average mode doesn't.
- Wee & Woo's bonus against infantry and archers counts in fights, but not in the skill summary.
- Saul and Hilde first-skill values come from kingshotsim, because KingshotPro lists no number.
- Fatigue is speculative and off by default.
- The army factor uses the current squad size each round. armyMin is fixed at the start.
