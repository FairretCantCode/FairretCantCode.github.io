// "Find a winning garrison" from start to finish on the real garrison page: search, labels, Use,
// Simulate and the successive-rally check. The rally data and the attackers must never change.
import assert from 'node:assert';
import { openPage, sharedStorage, wait, until } from './helpers/dom.js';
import { defaultJob, newThreat, newSide } from '../js/migrate.js';
import { KEYS } from '../js/storage.js';
import { threatVerdict } from '../js/objectives.js';
import { searchSide } from '../js/solver.js';
import { HERO_DB } from '../js/heroes-data.js';

const copy = o => JSON.parse(JSON.stringify(o));
const errors = [];
console.error = e => errors.push(e);
const troops = (inf, cav = 0, arc = 0) => ({ inf, cav, arc });
const rally = (id, name, t) => newThreat(id, name, { ...newSide(name, t, [250, 250, 250, 250], 'rally') });
const total = n => n.inf + n.cav + n.arc;
const RALLY = JSON.stringify({ version: 3, rev: '7-saved', job: defaultJob('rally') });

// Opens the garrison page on a saved job. The rally job is saved too, to check it never changes.
async function openGarrison(change) {
  const job = defaultJob('garrison');
  for (const p of Object.values(job.search.pool)) p.count = 0;
  for (const h of ['Saul', 'Gordon', 'Howard', 'Chenko', 'Amane']) job.search.pool[h].count = 2;
  job.search.step = 25;
  change(job);
  const storage = sharedStorage({ [KEYS.garrison]: JSON.stringify({ version: 3, rev: '1-x', job }), [KEYS.rally]: RALLY });
  const page = await openPage('garrison.html', storage);
  page.storage = storage;
  page.attackers = () => JSON.stringify([page.S.job().threats, page.S.job().chain]);
  page.search = async () => {
    page.tab('search');
    const before = page.attackers();
    page.click('[data-act="search"]');
    await until(() => page.S.session.lastSearch, 'search');
    assert.strictEqual(page.attackers(), before, 'the search never changes the attackers');
    return page.S.session.lastSearch;
  };
  page.out = () => page.$('#search-out').textContent;
  page.badges = () => page.$('#search-out').querySelector('table').querySelectorAll('.badge').map(b => b.textContent);
  return page;
}
async function finish(page) {
  await wait(30);
  assert.strictEqual(page.storage.map.get(KEYS.rally), RALLY, 'the saved rally job never changes');
  assert.ok(!page.storage.writes.some(w => w.key === KEYS.rally), 'or is even written');
  assert.deepStrictEqual(errors.map(e => e.stack || e), []);
}

// ---------- labels (pure) ----------
{
  const f = w => ({ winner: w });
  const names = ['A', 'B', 'C', 'D'];
  assert.deepStrictEqual(threatVerdict([f('defender'), f('defender')], names.slice(0, 2)), { success: true, held: 2, total: 2, label: 'holds all', beatenBy: [], draws: [], noResult: [] });
  assert.deepStrictEqual(threatVerdict(['defender', 'attacker', 'draw', 'timeout'].map(f), names),
    { success: false, held: 1, total: 4, label: 'holds 1 of 4', beatenBy: ['B'], draws: ['C'], noResult: ['D'] });
  for (const w of ['attacker', 'draw', 'timeout']) assert.ok(!/all/.test(threatVerdict([f('defender'), f(w)], ['A', 'B']).label));
  assert.deepStrictEqual(['defender', 'attacker', 'draw', 'timeout'].map(w => threatVerdict([f(w)], ['A']).label), ['holds', 'falls', 'draw', 'no result']);
  assert.strictEqual(threatVerdict([], []).success, false);
}

// ---------- search → Use → Simulate gives the same fights, and so does the wave check ----------
const roster = job => {
  Object.assign(job.mine, {
    cap: 90001, leaderTroops: troops(0), leaderTiers: { inf: 'T11' }, territory: true,
    leaderAvail: { march: 30001, max: troops(30001, 20000, 5000) },
    joiners: [
      { player: 'P1', hero: 'Saul', level: 5, troops: troops(0), tiers: { inf: 'T9', arc: 'T10.2' }, avail: { march: 25000, max: troops(25000, 10000, 20000), heroes: ['Saul', 'Gordon'] } },
      { player: 'P2', hero: 'Chenko', level: 3, troops: troops(0), avail: { march: 20000, max: troops(5000, 20000, 20000), heroes: ['Chenko', 'Amane'] } },
      { player: 'P3', hero: 'Amane', level: 5, troops: troops(0), tiers: { cav: 'T9' }, avail: { march: 20000, max: troops(20000, 20000, 0) } },
    ],
  });
  job.search.poolSource = 'roster';
};
for (const [label, change] of [['manual pool', job => { Object.assign(job.mine, { cap: 90000, leaderTroops: troops(50000, 30000, 30000) }); }], ['roster with limits and tiers', roster]]) {
  for (const tierMode of ['blend', 'strong']) {
    const G = await openGarrison(job => {
      change(job);
      job.tierMode = tierMode;
      job.threats = [rally('t1', 'Balanced', troops(20000, 20000, 20000)), rally('t2', 'Archers', troops(5000, 5000, 60000)), rally('t3', 'Not counted', troops(900000))];
      job.threats[2].on = false;
      job.search.presets.defense = true;
      job.chain.waves = job.threats.slice(0, 2).map(t => ({ name: t.name, side: copy(t.side), troops: copy(t.side.leaderTroops), reinforceTroops: troops(1000) }));
    });
    const L = await G.search();
    assert.deepStrictEqual(L.scenario.threats.map(t => t.name), ['Balanced', 'Archers'], 'ticked rallies only');
    for (const text of ['Worst attacker', 'Troops left', 'Attacker losses', 'Hold chance', 'Smallest size', 'in average fights']) assert.ok(G.out().includes(text), text);
    assert.match(G.out(), /draw \d+%/, 'draw chances are shown next to the hold chance');
    const attackers = G.attackers();
    const x = L.out.results[0];
    assert.ok(L.out.results.length > 3 && x.joiners.length >= 2);
    if (label !== 'manual pool') assert.ok(L.out.results.some(r => Object.values(r.mix).some(m => Object.keys(m).length > 1)), 'mixed tiers really happen here');
    G.click('[data-act="checkwaves"][data-i="0"]');
    assert.strictEqual(G.view.tab, 'chain');
    assert.match(G.$('#tab-chain').textContent, /Checking search result 1.*not My garrison/);
    const wavesBefore = G.$('#chain-out').textContent;
    G.click('[data-act="clearcandidate"]');
    G.tab('search');
    // Use the second-best first. The best must still load correctly afterwards.
    for (const i of [1, 0]) {
      G.click(`[data-act="applyres"][data-i="${i}"]`);
      const r = L.out.results[i], mine = G.S.job().mine;
      assert.ok(/Loaded into My garrison, with heroes and troops for each player/.test(G.toasts()) && !/will differ|don't match/.test(G.toasts()), G.toasts());
      assert.deepStrictEqual([mine.role, mine.territory], ['garrison', label !== 'manual pool']);
      // Every player stays within their limits, and roster players only get heroes they own.
      if (label !== 'manual pool') {
        mine.joiners.forEach(j => {
          const max = j.avail.max;
          for (const t of ['inf', 'cav', 'arc']) assert.ok(j.troops[t] <= max[t]);
          assert.ok(total(j.troops) <= j.avail.march);
          assert.ok(!j.hero || (j.avail.heroes || ['Amane']).includes(j.hero), `${j.player} ${j.hero}`);
        });
        assert.deepStrictEqual(mine.joiners.map(j => j.level), [5, 3, 5], 'their skill levels don\'t change');
      }
      for (const [k, id] of [[0, 't1'], [1, 't2']]) {
        G.S.job().simThreat = id;
        G.tab('sim');
        const sim = G.S.session.lastSim;
        assert.deepStrictEqual([sim.winner, sim.remaining, sim.lost, sim.rounds], [r.results[k].winner, r.results[k].remaining, r.results[k].lost, r.results[k].rounds], `${label}, ${tierMode}, result ${i}, ${id}`);
      }
      G.tab('search');
    }
    G.tab('chain');
    assert.strictEqual(G.$('#chain-out').textContent, wavesBefore, 'the wave check matches the garrison after Use');
    assert.strictEqual(G.attackers(), attackers);
    await finish(G);
    console.log(`  ${label}, ${tierMode}: search → Use → Simulate matches exactly (${x.joiners.join('/')}, ${JSON.stringify(x.split.n)})`);
  }
}

// ---------- matching troops aren't enough: a different tier mix is reported ----------
{
  const G = await openGarrison(job => {
    Object.assign(job.mine, { leaderTroops: troops(1000, 1000, 1000), leaderTiers: { inf: 'T11' }, joiners: [{ player: 'P', hero: '', level: 5, troops: troops(20000), tiers: { inf: 'T6' } }] });
    job.threats = [rally('t1', 'A', troops(9000, 9000, 9000))];
    Object.assign(job.search, { useActual: false, capacity: 60000, limits: { inf: '', cav: 10000, arc: 10000 } });
  });
  const L = await G.search();
  const i = L.out.results.findIndex(x => x.split.n.inf > 30000);
  assert.ok(i >= 0);
  G.click(`[data-act="applyres"][data-i="${i}"]`);
  assert.match(G.toasts(), /the result will differ from the search: these players send a different mix of troop tiers/);
  await finish(G);
}

// ---------- holds all, holds X of Y, and nothing holds ----------
const strong = job => { Object.assign(job.mine, { cap: 60000, leaderTroops: troops(60000, 60000, 60000) }); };
{
  const G = await openGarrison(job => { strong(job); job.threats = [rally('t1', 'Small', troops(3000, 3000, 3000)), rally('t2', 'Medium', troops(5000, 5000, 5000))]; });
  await G.search();
  assert.ok(G.badges().includes('holds all') && /hold against all the attackers searched/.test(G.out()) && G.$('.arch.win'));
  assert.ok(!/No tested garrison|Closest/.test(G.out()));
  // One attacker: it just "holds".
  G.set('[data-bind="garrison.search.objective"][value="single"]', 'single');
  G.set('[data-bind="garrison.search.single"]', 't2');
  const L = await G.search();
  assert.deepStrictEqual(L.scenario.threats.map(t => t.name), ['Medium']);
  assert.ok(G.badges().includes('holds') && !G.badges().includes('holds all'));
  await finish(G);
}
{
  const G = await openGarrison(job => { strong(job); job.threats = [rally('t1', 'Small', troops(3000, 3000, 3000)), rally('t2', 'Huge', troops(900000, 900000, 900000))]; });
  const L = await G.search();
  assert.ok(!G.badges().some(b => /holds all/.test(b)) && G.badges().includes('holds 1 of 2'));
  assert.match(G.out(), /No tested garrison holds against all 2 attackers/);
  assert.match(G.out(), /Beaten by Huge/);
  assert.match(G.out(), /not winning garrisons\. The most any of them holds is 1 of 2 attackers/);
  assert.match(G.out(), /Closest options/);
  assert.ok(!G.$('#search-out').querySelector('.arch.win'));
  assert.ok(L.out.results.every(x => !x.success && x.chance?.worstHold !== 1));
  assert.strictEqual(L.scenario.threats[L.out.results[0].summary.worst].name, 'Huge');
  await finish(G);
}
{
  const G = await openGarrison(job => { strong(job); job.threats = [rally('t1', 'Huge', troops(900000, 900000, 900000))]; });
  await G.search();
  assert.match(G.out(), /No tested garrison holds against Huge/);
  assert.match(G.out(), /only the closest options, not winning garrisons/);
  assert.strictEqual(G.$('#search-out').querySelectorAll('.badge.ok').length, 0, 'nothing is labelled as a win');
  assert.ok(G.$('#search-out').querySelectorAll('.arch').length === 4 && !G.$('.arch.win'));
  await finish(G);
}

// ---------- a draw isn't a hold ----------
{
  // Identical infantry-only armies without heroes always wipe each other out.
  const G = await openGarrison(job => {
    for (const p of Object.values(job.search.pool)) p.count = 0;
    job.mine = { ...newSide('Mine', troops(1000), [250, 250, 250, 250], 'garrison') };
    job.threats = [rally('t1', 'Mirror', troops(1000)), rally('t2', 'Tiny', troops(10))];
  });
  const L = await G.search();
  assert.deepStrictEqual(L.out.results[0].results.map(r => r.winner), ['draw', 'defender']);
  assert.ok(G.badges().includes('holds 1 of 2'));
  assert.match(G.out(), /Draw with Mirror/);
  assert.ok(!/Beaten by/.test(G.out()));
  const c = L.out.results[0].chance;
  assert.deepStrictEqual([c.worstHold, c.worstDraw, L.out.results[0].success], [0, 1, false]);
  assert.match(G.out(), /No tested garrison holds against all 2 attackers/);
  // In a sequence, a draw ends the streak.
  G.S.job().chain.waves = [{ name: 'Mirror', side: copy(G.S.job().threats[0].side), troops: troops(1000), reinforceTroops: troops(0) }];
  G.set('[data-bind="garrison.search.objective"][value="waves"]', 'waves');
  const W = await G.search();
  assert.deepStrictEqual([W.out.results[0].hold.held, W.out.results[0].success], [0, false]);
  assert.match(G.out(), /holds 0 of 1 waves/); assert.match(G.out(), /Draw in wave 1 \(Mirror\)/); assert.match(G.out(), /No tested garrison holds every wave/);
  await finish(G);
}

// ---------- one garrison for the whole sequence ----------
{
  const G = await openGarrison(job => {
    strong(job);
    job.threats = [rally('t1', 'First', troops(8000, 8000, 8000)), rally('t2', 'Second', troops(8000, 8000, 8000))];
  });
  G.tab('chain');
  for (const id of ['t1', 't2']) { G.set('[data-bind="garrison.active"]', id); G.click('[data-act="addwave"]'); }
  G.set('[data-bind="garrison.chain.waves.1.reinforceTroops.inf"]', '2K');
  const text = G.$('#tab-chain').textContent;
  const helpText = G.$$('#tab-chain [data-help]').map(b => b.dataset.help).join(' ');
  assert.match(text, /Only add reinforcements you know can arrive/, 'always visible');
  assert.match(helpText, /can't be rebuilt between waves/); assert.match(helpText, /lost troops aren't replaced/);
  G.click('[data-act="searchwaves"]');
  await until(() => G.S.session.lastSearch, 'waves');
  const L = G.S.session.lastSearch, x = L.out.results[0];
  assert.strictEqual(L.scenario.kind, 'waves');
  assert.ok(x.hold.allHeld && G.badges().includes('holds all 2 waves'));
  assert.ok(x.hold.foeLost === 48000 && x.hold.hardest >= 0);
  const waves = x.chain.waves;
  assert.strictEqual(total(waves[1].defStart), total(waves[0].defLeft) + waves[1].reinforced, 'wave 2 meets the survivors plus reinforcements, never a fresh garrison');
  G.click('[data-act="applyres"][data-i="0"]');
  G.tab('chain');
  assert.match(G.$('#chain-out').textContent, /Holds all 2 waves/);
  assert.ok(G.$('#chain-out').textContent.includes(x.hold.left.toLocaleString()), 'the wave check gives the same troops left');
  // Waves can be opened as new rallies, and the rallies themselves don't change.
  const first = JSON.stringify(G.S.job().threats[0]);
  G.click('[data-act="wavetothreat"][data-i="0"]');
  assert.ok(G.view.tab === 'enemy' && G.S.job().threats.length === 3 && JSON.stringify(G.S.job().threats[0]) === first);
  await finish(G);
}

// ---------- an army-type card never says a type fails if one of that type succeeds ----------
{
  // Set B fails in expected value but has better random odds than set A, which succeeds.
  const scenario = {
    role: 'garrison', kind: 'test', fights: 1, foeTotal: 1,
    evaluate: P => { const ok = P.skills.fixed['113'] > 0; return { key: [+ok], success: ok, r: {} }; },
    chance: async P => ({ key: [P.skills.fixed['113'] > 0 ? 0 : 1] }),
  };
  const out = await searchSide({
    side: newSide('x', troops(0), [1, 1, 1, 1], 'garrison'), scenario, heroes: HERO_DB, capacity: 1000, step: 25, presets: ['current'], mcRuns: 1,
    pool: [{ hero: 'Gordon', count: 1, level: 5 }, { hero: 'Chenko', count: 1, level: 5 }], setOk: names => names.length < 2, shortlist: 40,
  });
  assert.strictEqual(out.results[0].success, false, 'the random-fight order is kept');
  assert.ok(Object.values(out.bestByArch).every(e => e.success), 'but each card uses a garrison of that type that holds');
}
console.log('ok: garrison');
process.exit(0);
