# Kingshot Rally & Garrison Calculator

A static web app that runs Kingshot Expedition fights on the
[kingshotsim.com damage formula](https://kingshotsim.com/damage-formula). It has two separate
jobs, with a switch at the top of the page:

- **Rally:** find a rally that breaks a garrison.
- **Garrison:** find a garrison that holds against one rally, several possible rallies, or
  rallies that arrive one after another.

```
python3 scripts/serve.py 8765    # then open http://localhost:8765 (no-cache dev server)
for t in test/*.test.js; do node "$t" || break; done
```

`test/ui.test.js` runs the whole app in Node on a small DOM stub. It can't check layout, so
changes to the page still need a look in a browser.

## Jobs and tabs
Each job has its own setups, search settings, joiner pool, waves, casualty settings and results.
Switching jobs never changes the other one. The job and the open tab of each job are remembered.
Server gen, Mixed tiers, Fatigue and custom heroes are shared by both jobs.

| | Rally | Garrison |
|---|---|---|
| 1 | Target garrison | Incoming rallies (as many as you like) |
| 2 | My rally | My garrison |
| 3 | Simulate | Simulate, against each incoming rally |
| 4 | Find rallies | Find garrisons |
| 5 | Rally chain (double and successive rallies) | Hold successive rallies |

The **Database** tab is the same in both jobs: formula, troop stats, op codes, heroes, gear
and charms.

- **Setup tabs:** upload, drop or paste a battle report or scout screenshot. Tesseract.js reads it
  in the browser, and you choose which side the values go to. A report can't tell which side is
  attacking, so a side's role never changes. Then set the leader trio and the joiners. The 4
  counted joiners (highest first-skill level, ties broken by join order) are highlighted.
- **Copy from another setup** copies only the account stats (default tiers, bonuses, hero stats,
  gear, passives) or the whole setup. It shows the new values and asks before replacing anything.
- **Simulate** runs one average-luck fight plus 400 random ones, and shows win, draw and hold
  chances, casualties, SkillMod families and a round-by-round log.
- **Garrison leader:** only the active leader's stats and heroes count. If a higher-power player
  joins a garrison, they replace the leader. The app doesn't check for this, so enter the active
  leader.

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

**Random fights decide the top rows.** Average-luck fights choose a shortlist: the top 6, the best
split of other joiner sets up to 12 rows, and the best result of each army type. Joiner sets that
tie in average luck but roll different chance skills are added (up to 2 for each). The shortlist is
then ordered by 200 random fights per opponent (rows marked MC):
- **Rally:** win chance in 5-point steps, then fewest average losses. If the chance is about 0:
  most garrison destroyed, then fewest losses.
- **Possible rallies:** the worst hold chance, the average hold chance (both in 5-point steps),
  the worst average margin, then the average margin.
- **Successive rallies:** average waves held (in 0.05 steps), average troops left, then fewest
  attackers left.

The rows below the shortlist are ordered by average luck only. "Check" shows a row's chances
without changing the order. The chain optimizer also shows chances but ranks by average luck. The
random fights use a fixed seed, so the same search gives the same order. Each run starts with the
same random numbers for every candidate. They only stay matched while the candidates roll the same
number of times, so this makes results repeatable but doesn't remove all the noise.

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

1. **Screening.** With a fixed troop split, joiners change only six average-luck numbers: attack
   and defense skill strength for each troop type. Apart from rounding, a set that's no better on
   all six can't do better, whether attacking or defending. The search keeps every undominated set
   for each leader trio, then more layers until there are at least 25. If there are more than 90,
   it picks between them with quick fights in the real scenario, and the results say so. With
   every hero available, about 13 sets per trio are undominated, out of thousands. A
   defensive set is never dropped just because it's weak in attack.
2. **Splits.** Every set is tested on every troop split, all at the same total size. With the real
   army, this includes the extreme splits your players can send, such as the most infantry
   possible.
3. **Random fights** reorder the shortlist, as described above.

`test/search.test.js` checks this against brute force in six small cases, covering both jobs. The
best result has the same score in all six. It also has a case where the best garrison against one
rally falls to a second rally, while the best garrison for both holds.

**Limits**
- Splits are tested in steps (5-25%), so a better one can fall between two steps.
- The shortlist comes from average-luck fights. An army that's only better with luck can be missed.
- Chances have random error: about 3.5 percentage points (one standard error) near 50% with 200
  fights.
- The chain optimizer's beam search (6 plans kept, 24 joiner sets per wave) isn't guaranteed to
  find the best plan.
- **Smallest size** uses average luck with the same troop mix and tiers. Success isn't always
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
  Each wave is a copy of an incoming rally, so it only changes when you update it. "Find garrisons
  for these waves" searches for the garrison that holds longest.

## Leader trio presets
The kingshotsim presets are fixed totals that include level-10 widget skills. Each one only fits
one role:

| Preset | Works for | Widgets that don't work in the other role |
|---|---|---|
| Offensive (Amadeus, Petra, Marlin) | Rally | Amadeus and Petra: only when leading a rally |
| Defensive (Eric, Hilde, Jaeger) | Garrison | Eric: only when defending |

So rallies can only use the Offensive preset, and garrisons only the Defensive one (`js/presets.js`,
which also checks the server generation). Older saves keep their preset. If it doesn't fit the
side's role, the app warns that the result is overstated, and never ranks it, even as "Your trio".
To try the other trio, pick its heroes one by one. The preset totals in `js/db.js` haven't changed.

## Saved data
- Your data is saved in this browser under `kingshot-calc-v2`. The save from the previous version
  (`kingshot-rally-calc-v1`) is only ever read, so it stays as it was even if the upgrade fails.
- A v2 save that can't be read is kept under another name before anything replaces it. If that
  isn't possible, the app stops saving and says so.
- The upgrade (`js/migrate.js`) is also used for imports. A save or export from the previous
  version becomes the Rally job, and fields this version doesn't know are kept. Importing one keeps
  your current Garrison job. Importing a new export replaces both jobs. If a file can't be read,
  nothing changes.
- Each side's role comes from its slot (My rally, Target garrison, My garrison, incoming rallies
  and waves). It never comes from a file, a copy or a screenshot.

## Code
| File | What it does |
|---|---|
| `js/engine.js`, `js/db.js`, `js/heroes-data.js`, `js/army.js` | Fights, game data, player limits |
| `js/objectives.js` | Ranking rules and the size scan (no engine or page code) |
| `js/scenarios.js`, `js/solver.js`, `js/roster.js` | What each search fights, the search itself, and roster matching at each player's skill level |
| `js/chain.js`, `js/chainopt.js` | Successive rallies and the rally chain optimizer |
| `js/roles.js`, `js/presets.js` | Roles, copying and merging sides, and which presets fit which role |
| `js/migrate.js`, `js/side-upgrade.js`, `js/storage.js` | Saved-data format, upgrades, loading and saving |
| `js/state.js` | Current data, side addresses, unsaved results, and `applySidePatch` |
| `js/app.js` | Startup, job and tab switching, form fields, header buttons |
| `js/ui/` | One module per tab, plus `dom.js` (shared helpers) and `ocr-panel.js` (screenshots) |

## Data
| What | Source | File |
|---|---|---|
| Formula, SkillMod op codes, troop base stats T6–T11, rally rules, kingshotsim joiner values | kingshotsim.com | `js/db.js` |
| Hero roster, Expedition skill values per level, max-star Expedition %, exclusive gear, gear/charm ladders | KingshotPro API (CC-BY-4.0) | `data/kingshotpro/` |
| Skill → op-code mapping (hand-curated) | ours | `js/heroes-data.js` |

Refresh the raw KingshotPro data with `scripts/fetch_kingshotpro.sh`. After a refresh, check
`js/heroes-data.js` for new heroes or changed skills.

## Stats, hero gear and army count
- **Stat source** (per side): either *battle-report totals*, where hero stats and gear are already
  included, or *account only*. With account only, each leader adds to its own troop class:
  Expedition Atk/Def % from its stars, exclusive-gear Let/HP %, and the 4 hero-gear pieces.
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
then split the way battle reports do (`js/casualties.js`, settings on the Simulate tab):
- **Rally on a city:** 35% of the attacker's casualties die. Defenders lose nobody until their
  infirmary is full, and the overflow dies (official Kingshot Combat FAQ).
- **King's Castle / fortress:** all casualties go to the infirmary until it's full.
- **Enlistment Office:** saves 70% of the attacker's overflow. It's inactive when defending.
- **Lightly injured share:** not published. "Calibrate" derives it, and the dead %, from a real
  report.
- **Rally chain:** the target's infirmary fills up across waves.

## Server generation
The **Server gen** selector in the header hides legendary heroes from later generations in every
hero dropdown and in both joiner pools. Searches also never try them. Epic, rare and custom
heroes are always shown. A kingshotsim preset isn't offered when one of its leaders is above the
limit, and every search only uses joiners within it. If a hero you already picked is above the limit, it stays selected and is
labelled "(Gen N: above server gen)", so nothing changes behind your back.

## Troop entry & availability
- **⇄ Entry** swaps each troop table between *troop counts* and *ratio % + march size*. The
  other format is always shown on the line underneath (e.g. `= 50% / 20% / 30% · march 200K`).
  Ratios that don't add to 100 are scaled.
- **Availability for the optimizer** (per leader and joiner row): max Inf/Cav/Arc the player can
  send, their march size, and which first heroes they can bring. Empty fields mean "exactly what
  they send now / their picked hero".
- Searches with "Use the real army" and the chain optimizer (for new waves) only use troop splits the
  players can actually send. That's an exact check over the per-player caps (`js/army.js`,
  Gale/Hall condition), not just per-type totals.
- **Joiners → My rally's / garrison's joiners**: the search picks one hero per player from the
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
- **Not in the KingshotPro API**: hero stats for each star level (only the max-star Expedition
  %), and combat stats for T6+ troops. Report bonuses already include hero star stats, so the
  engine doesn't need them.
- Skills marked `approx` are timed, every-N-turns or extra-hit effects. They are folded into an
  expected per-round chance. Skills marked `not modelled` have no published number.
- Saul and Hilde first-skill values come from kingshotsim, because KingshotPro lists no number.
- Fatigue is speculative and off by default.
- The army factor uses the current squad size each round. armyMin is fixed at the start.
