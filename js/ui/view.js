// What's on screen now. No imports from other UI modules, so any of them can use this.
import { JOB } from '../job.js';
import { enemyKey, sideRef } from '../state.js';

export const view = { tab: 'enemy' };

// Filled in by app.js, so other modules can switch tabs without importing it.
export const nav = { show: () => {}, renderCurrent: () => {} };

const ALL_TABS = {
  rally: [['enemy', 'Target garrison'], ['mine', 'My rally'], ['stats', 'Player stats'], ['sim', 'Simulate'], ['search', 'Find a winning rally'], ['chain', 'Rally chain'], ['db', 'Database']],
  garrison: [['enemy', 'Incoming rallies'], ['mine', 'My garrison'], ['stats', 'Player stats'], ['sim', 'Simulate'], ['search', 'Find a winning garrison'], ['chain', 'Hold successive rallies'], ['db', 'Database']],
};
export const TABS = ALL_TABS[JOB];

// The side editor on screen, as { mode, sideId }, or null. Pasted screenshots go there.
export function currentSide() {
  if (view.tab === 'mine') return { mode: JOB, sideId: 'mine' };
  return view.tab === 'enemy' ? sideRef(enemyKey()) : null;
}
