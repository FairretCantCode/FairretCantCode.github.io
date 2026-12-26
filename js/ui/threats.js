// Incoming rallies tab (garrison job): the list of possible rallies, plus the editor for one.
import { state, save, activeThreat, addThreat, removeThreat, enemyKey } from '../state.js';
import { marchTroops } from '../engine.js';
import { fightSide } from '../roles.js';
import { presetWarning } from '../presets.js';
import { clone } from '../roles.js';
import { $, fmt, esc, sum, numIn, help, section, keepFocus, registerActions, toast, trioNames } from './dom.js';
import { renderSide } from './side.js';

const ICON = {
  copy: t => `<button class="icon" data-act="dupthreat" data-id="${t.id}" title="Duplicate this rally" aria-label="Duplicate this rally">⧉</button>`,
  remove: t => `<button class="icon danger" data-act="rmthreat" data-id="${t.id}" title="Remove this rally" aria-label="Remove this rally">✕</button>`,
};
const nameBox = i => `<input type="text" data-bind="garrison.threats.${i}.name" data-rename value="${esc(state.garrison.threats[i].name)}" aria-label="Rally name">`;
const includeBox = (t, i, label = '') => `<label class="chk"><input type="checkbox" data-bind="garrison.threats.${i}.on" aria-label="Include in the threat list" ${t.on ? 'checked' : ''}>${label}</label>`;
const ADD = '<button data-act="addthreat">+ Rally</button>';

// One rally takes one line: its leaders and troops are right below, and weight has no effect. Include
// only shows if it's off, because then searches have nothing to use.
const oneRally = t => `<div class="actionbar">${nameBox(0)}${t.on ? '' : includeBox(t, 0, 'Include in searches')}${ADD}${ICON.copy(t)}</div>`;

// refreshSide() in side.js keeps the leaders and troops up to date (data-trio, data-sum).
const rallyTable = (threats, cur) => `<div class="tablewrap"><table class="fixed rallies">
        <tr><th class="w-tier">Name</th><th class="w-skill">Include</th><th class="num w-skill">Weight</th><th>Leaders</th><th class="num w-qty">Troops</th><th class="w-acts"></th></tr>
        ${threats.map((t, i) => `<tr class="${t.id === cur.id ? 'selected' : ''}">
          <td>${nameBox(i)}</td>
          <td>${includeBox(t, i)}</td>
          <td class="num">${numIn(`garrison.threats.${i}.weight`, 'placeholder="1" aria-label="Weight"')}</td>
          <td><span data-trio="garrison.threats.${i}.side">${esc(trioNames(t.side))}</span>${presetWarning(t.side, 'rally') ? ` <span class="badge warn" title="${esc(presetWarning(t.side, 'rally'))}">preset overstated</span>` : ''}</td>
          <td class="num" data-sum="garrison.threats.${i}.side">${fmt(sum(marchTroops(fightSide(t.side, 'rally')).n))}</td>
          <td><div class="acts"><button data-act="editthreat" data-id="${t.id}" aria-pressed="${t.id === cur.id}">${t.id === cur.id ? 'Editing' : 'Edit'}</button>${ICON.copy(t)}${ICON.remove(t)}</div></td></tr>`).join('')}
      </table></div>
      <div class="row">${ADD}</div>`;

export function renderThreats() {
  const { threats } = state.garrison;
  const cur = activeThreat();
  keepFocus(() => {
    $('#tab-enemy').innerHTML = `<div>${section('Incoming rallies', threats.length > 1 ? rallyTable(threats, cur) : oneRally(cur), {
    info: help('incoming rallies', 'Add each rally you might face. Ticked rallies are used when you search for a garrison to hold against all of them. Each one fights your full garrison.\n\nFor rallies that land one after another, use Hold successive rallies.\n\nWeight is optional. A higher weight counts more in averages, but never changes the worst case.'),
  })}</div>
    <div id="threat-editor"></div>`;
  });
  renderSide(enemyKey());
}

registerActions({
  editthreat: ({ id }) => { state.garrison.active = id; save(); renderThreats(); },
  addthreat: () => { addThreat(); renderThreats(); },
  dupthreat: ({ id }) => {
    const t = state.garrison.threats.find(x => x.id === id);
    if (!t) return;
    addThreat(clone(t.side), `${t.name} (copy)`);
    renderThreats();
  },
  rmthreat: ({ id }) => {
    const t = state.garrison.threats.find(x => x.id === id);
    if (!t || !confirm(`Remove "${t.name}" and its setup?`)) return;
    if (!removeThreat(id)) toast('Keep at least one incoming rally');
    renderThreats();
  },
});
