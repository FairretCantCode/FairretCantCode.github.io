# Kingshot Rally Calculator

A static web app that runs Kingshot Expedition rally-vs-garrison fights on the
[kingshotsim.com damage formula](https://kingshotsim.com/damage-formula). It also searches for
leader trios, joiners and troop splits that beat a target.

```
python3 scripts/serve.py 8765    # then open http://localhost:8765 (no-cache dev server)
node test/anchor.test.js && node test/engine.test.js && node test/numfmt.test.js && node test/chain.test.js && node test/casualties.test.js && node test/chainopt.test.js && node test/army.test.js && node test/tiers.test.js && node test/truegold.test.js && node test/widgets.test.js
```

## Tabs
1. **Target**: upload a battle report or scout screenshot. OCR runs in the browser with
   Tesseract.js and fills the stat bonuses and troop counts. Then set the garrison leader trio
   and the joiners.
2. **Your rally**: the same, for your side. The 4 counted joiners (highest first-skill level,
   ties broken by join order) are highlighted.
3. **Simulate**: an expected-value fight plus a 400-run Monte Carlo win rate, casualties,
   SkillMod families and a round-by-round log.
4. **Find a winning rally**: screens every leader trio × joiner set you can field, then runs
   the best 25 across every troop split. Shows which archetypes can win (Inf-, Cav- or
   Arc-heavy, or Balanced). "check" gives the Monte Carlo win rate and the smallest rally that
   still wins.
5. **Rally chain**: double and successive rallies. Wave 1 hits the Target, and each later wave
   hits what the previous one left: same garrison stats and skills, fewer troops, armyMin
   re-fixed per fight. Optional reinforcements arrive before a wave (capped by garrison
   capacity). Shows per-wave losses, the garrison left, a Monte Carlo "broken by this wave"
   chance, and "Find next rally", which runs the search against the garrison left after that wave.
   "+ Wave" on a search result adds it to the chain. Engine: `js/chain.js`.
   **Optimize the chain** (`js/chainopt.js`) picks joiners and the troop split for every wave
   (1–4 waves) to break the garrison with the fewest losses on your side. Each wave keeps its
   leader account and size; extra waves use "Your rally". In *double rally* mode each player
   joins one wave only. In *successive* mode players can rejoin. It's a beam search: joiner sets
   are screened once per wave template, then the 6 best partial chains are expanded wave by
   wave. The top 3 plans get a Monte Carlo break chance, and "Use this plan" loads one into the
   chain.
6. **Database**: the formula, troop base stats, op codes, heroes and skills, and the gear and
   charm ladders.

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
  cavalry bypass (20%) and archer volley (10%):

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
gone). "Lv. 10.1" is not T10 TG1. Pick "Avg Lv" in a tier menu, or in code:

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
| Attack (102) | Amadeus, Petra | Saul, Zoe, Long Fei |
| Lethality (101) | Helga, Marlin, Rosa, Thrud, Yang | Jabel, Margot, Sophia |
| Defense (112) | | Eric, Vivian, Triton |
| Health (113) | | Hilde, Jaeger, Alcar |

- The role comes from `side.role` (`'rally'` or `'garrison'`). A skill with a `role` is skipped when
  it doesn't match, or when the side has no role.
- **Values, stats and roles: confirmed** (three sites agree on all 19 heroes). **Levels where the
  skill improves: probable** (kingshotmastery.com and Absy). **Op codes: probable** (Absy's code; the
  kingshotsim presets only add up with +15 on these ops for their six heroes).
- **Lethality/Health stat:** only level 10 is published. Lower levels are **derived** (maximum ×
  level / 10, as in Absy's code). They only apply in account-only mode, and typed numbers win.
- **Report totals may already include an active widget skill.** Absy's report importer divides it
  out of the totals, but kingshotsim says hero skills never show in reports. By default the app
  counts the skill in both modes. If your totals include it, tick "My report totals already include
  the widget skill" so it isn't counted twice (`side.widgetInReport`).
- Kingshotsim presets already include widgets, so levels are ignored with one. Epic and rare leaders
  and joiners never use widgets.
- **Older saves** start at level 0. Account-only saves always used the level-10 stats, so those are
  kept as typed overrides and results don't change. Clear them to follow the widget level.

## Stats, hero gear and army count
- **Stat source** (per side): either *battle-report totals*, where hero stats and gear are already
  included, or *account only*. With account only, each leader adds to its own troop class:
  Expedition Atk/Def % from its stars, exclusive-gear Let/HP % for its widget level, and the 4
  hero-gear pieces.
  Helga and Amadeus passives apply account-wide. Hero placeholders are max-star values, so type
  your real ones over them.
- **Capacity**: the leader fills first, then joiners in join order. Marches past the rally or
  garrison cap are cut off.
- **Search** uses your real army by default: troops per type from "Your rally", capped by
  capacity. Splits are clamped to what you actually have.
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
hero dropdown and in the search's joiner pool. Searches also never try them. Epic, rare and custom
heroes are always shown. The kingshotsim preset trios are disabled when one of their leaders is
above the limit, and both optimizers only use joiners within it. If a hero you already picked is above the limit, it stays selected and is
labelled "(Gen N: above server gen)", so nothing changes behind your back.

## Troop entry & availability
- **⇄ Entry** swaps each troop table between *troop counts* and *ratio % + march size*. The
  other format is always shown on the line underneath (e.g. `= 50% / 20% / 30% · march 200K`).
  Ratios that don't add to 100 are scaled.
- **Availability for the optimizer** (per leader and joiner row): max Inf/Cav/Arc the player can
  send, their march size, and which first heroes they can bring. Empty fields mean "exactly what
  they send now / their picked hero".
- The search ("Use my rally's real army") and the chain optimizer only use troop splits the
  players can actually send. That's an exact check over the per-player caps (`js/army.js`,
  Gale/Hall condition), not just per-type totals.
- **Joiner pool → My rally's joiners**: the search picks one hero per player from the heroes they
  own (bipartite matching).
- **Use** assigns the chosen heroes to the players who own them and divides the troop mix across
  players within their caps (max-flow). Unused joiners become troops-only.

## Who wins, and mixed troop tiers
- **Winner:** the side with troops left when the other side reaches zero. Kingshot PvP fights run
  until one army is gone, with no round cap or timeout (kingshotsim, confirmed from the engine).
  Kills and trade ratio don't decide the battle. The search only uses trade ratio to rank
  attempts that lose.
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
- **Widgets:** no published stats below level 10. Gen 7+ heroes aren't in the hero list. Whether
  reports include active widget skills is unresolved.
- kingslop also models infantry taking less damage from cavalry ("Bands of Steel", +10% defense).
  kingshotsim says there's no defensive type bonus, so it isn't modelled.
- Absy blends mixed tiers with a geometric mean and uses the most common TG for skills. This app
  uses a troop-weighted average and the share of troops that have each skill.
- **Not in the KingshotPro API**: hero stats for each star level (only the max-star Expedition
  %), and combat stats for T6+ troops. Report bonuses already include hero star stats, so the
  engine doesn't need them.
- Skills marked `approx` are timed, every-N-turns or extra-hit effects. They are folded into an
  expected per-round chance. Skills marked `not modelled` have no published number.
- Saul and Hilde first-skill values come from kingshotsim, because KingshotPro lists no number.
- Fatigue is speculative and off by default.
- The army factor uses the current squad size each round. armyMin is fixed at the start.
