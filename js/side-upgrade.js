// The one place where migrate.js upgrades a single saved side. It passes the role, which always
// comes from the slot the side sits in. migrateSide() also converts old tier ids and upgrades
// leaders that have no widget level yet, once.
export { migrateSide as upgradeSide } from './ui-troops.js';
