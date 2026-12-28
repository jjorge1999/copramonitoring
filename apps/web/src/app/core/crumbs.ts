import type { Key } from './dict';

/** One step of the "you are here" trail above a page's title. */
export interface Crumb {
  link: string;
  key: Key;
}

const HOME: Crumb = { link: '/', key: 'common.home' };
const MORE: Crumb = { link: '/more', key: 'home.more' };

/** Pages opened from the home screen's big buttons (and its alerts). */
const FROM_HOME = new Set(['more', 'buy', 'deliver', 'cash-out', 'advance', 'receipt']);
/** Pages opened from More. */
const FROM_MORE = new Set([
  'summary', 'approvals', 'price', 'count', 'bodega', 'farmers', 'loaders', 'pay', 'workers',
  'capital', 'list', 'pca', 'whats-new', 'checks', 'settings',
]);

/**
 * The pages above this one, from Home down, for a path such as
 * `/farmer/abc`. The page itself is not in the list: its title is.
 * Home, and screens outside the phone app (setup, tablet, lock), have none.
 */
export function crumbsFor(path: string): Crumb[] {
  const first = path.split(/[?#]/)[0]!.replace(/^\/+/, '').split('/')[0] ?? '';
  if (!first) return [];
  if (FROM_HOME.has(first)) return [HOME];
  if (FROM_MORE.has(first)) return [HOME, MORE];
  if (first === 'farmer') return [HOME, MORE, { link: '/farmers', key: 'more.farmers' }];
  if (first === 'shareholders') {
    return path.split(/[?#]/)[0]!.split('/').filter(Boolean).length > 1 ? [HOME, MORE, { link: '/shareholders', key: 'sh.title' }] : [HOME, MORE];
  }
  if (first === 'paid-back') return [HOME, MORE, { link: '/list/advances', key: 'list.advances' }];
  if (first === 'delivery') return [HOME, MORE, { link: '/list/deliveries', key: 'list.deliveries' }];
  return [];
}
