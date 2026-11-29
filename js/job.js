// Which job this page is for: <body data-job="rally"> or <body data-job="garrison">.
// It's fixed when the page loads, and never saved or switched.
import { JOBS } from './migrate.js';

export const JOB = document.body.dataset.job;
if (!JOBS.includes(JOB)) throw new Error('This page needs <body data-job="rally"> or <body data-job="garrison">');
export const OTHER_JOB = JOB === 'rally' ? 'garrison' : 'rally';
export const JOB_NAMES = { rally: 'Rally', garrison: 'Garrison' };
