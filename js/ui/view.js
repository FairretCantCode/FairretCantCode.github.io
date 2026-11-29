// What's on screen now (the tab is also saved per job in state[mode].tab). No imports from other
// UI modules, so any of them can use this.
import { state, enemyKey, sideRef } from '../state.js';

export const view = { tab: 'enemy' };

// Filled in by app.js, so other modules can switch tabs without importing it.
export const nav = { show: () => {}, renderCurrent: () => {} };

export const TABS = {
  rally: [['enemy', 'Target garrison'], ['mine', 'My rally'], ['sim', 'Simulate'], ['search', 'Find a winning rally'], ['chain', 'Rally chain'], ['db', 'Database']],
  garrison: [['enemy', 'Incoming rallies'], ['mine', 'My garrison'], ['sim', 'Simulate'], ['search', 'Find a winning garrison'], ['chain', 'Hold successive rallies'], ['db', 'Database']],
};

// The side editor on screen, as { mode, sideId }, or null. Pasted screenshots go there.
export function currentSide() {
  if (view.tab === 'mine') return { mode: state.mode, sideId: 'mine' };
  return view.tab === 'enemy' ? sideRef(enemyKey()) : null;
}
