// Incoming rallies tab (garrison job): the list of possible rallies, plus the editor for one.
import { state, save, activeThreat, addThreat, removeThreat, enemyKey } from '../state.js';
import { marchTroops } from '../engine.js';
import { fightSide } from '../roles.js';
import { presetWarning } from '../presets.js';
import { clone } from '../roles.js';
import { $, fmt, esc, sum, numIn, keepFocus, registerActions, toast, trioNames } from './dom.js';
import { renderSide } from './side.js';

export function renderThreats() {
  const { threats } = state.garrison;
  const cur = activeThreat();
  keepFocus(() => {
    $('#tab-enemy').innerHTML = `
    <div class="card">
      <h2>Rallies that might hit you</h2>
      <p class="muted small">Add every rally you might face. Tick the ones that count for "All ticked rallies" on "Find a winning garrison". Each is a separate fight against your full garrison. For rallies that land one after another, use "Hold successive rallies". Weights are optional (blank = 1): they change the averages, not the worst case.</p>
      <div class="tablewrap"><table class="small">
        <tr><th>Edit</th><th>Name</th><th>Counts</th><th class="num">Weight</th><th>Leaders</th><th class="num">Troops</th><th></th></tr>
        ${threats.map((t, i) => `<tr class="${t.id === cur.id ? 'selected' : ''}">
          <td><button class="ghost small" data-act="editthreat" data-id="${t.id}" aria-pressed="${t.id === cur.id}">${t.id === cur.id ? 'Editing' : 'Edit'}</button></td>
          <td><input type="text" data-bind="garrison.threats.${i}.name" data-rename value="${esc(t.name)}" aria-label="Rally name"></td>
          <td><input type="checkbox" data-bind="garrison.threats.${i}.on" aria-label="Include in the threat list" ${t.on ? 'checked' : ''}></td>
          <td class="num">${numIn(`garrison.threats.${i}.weight`, 'placeholder="1" style="width:60px" aria-label="Weight"')}</td>
          <td>${esc(trioNames(t.side))}${presetWarning(t.side, 'rally') ? ` <span class="badge warn" title="${esc(presetWarning(t.side, 'rally'))}">preset overstated</span>` : ''}</td>
          <td class="num">${fmt(sum(marchTroops(fightSide(t.side, 'rally')).n))}</td>
          <td class="nowrap">
            <button class="icon" data-act="dupthreat" data-id="${t.id}" title="Duplicate this rally" aria-label="Duplicate this rally">⧉</button>
            <button class="icon danger" data-act="rmthreat" data-id="${t.id}" title="Remove this rally" aria-label="Remove this rally" ${threats.length < 2 ? 'disabled' : ''}>✕</button>
          </td></tr>`).join('')}
      </table></div>
      <div class="row" style="margin-top:8px"><button data-act="addthreat">+ Add a rally</button></div>
    </div>
    <h2 class="section">Editing: <span data-threat-title>${esc(cur.name)}</span></h2>
    <div id="threat-editor"></div>`;
  });
  renderSide(enemyKey('garrison'));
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
