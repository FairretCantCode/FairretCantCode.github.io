// The one place where migrate.js upgrades a single saved side. It passes the role, which always
// comes from the slot the side sits in.
//
// MERGE NOTE (feat/truegold-widgets): replace the function below with
//   export { migrateSide as upgradeSide } from './ui-troops.js';
// That version sets the same role, converts old tier ids, and upgrades leaders without a widget
// level once. Sides made by newSide() already have widget: 0, so it doesn't change those.
export function upgradeSide(side, role) {
  side.role = role;
  return side;
}
