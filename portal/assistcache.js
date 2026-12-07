// Email summaries kept per person and message for 7 days (in memory), so reopening an email is instant and costs no AI call.
const cache = new Map(), AGE = 7 * 864e5, MAX = 2000;
export const get = (k) => { const h = cache.get(k); return h && h.at > Date.now() - AGE ? h.v : undefined; };
export function set(k, v) { cache.set(k, { at: Date.now(), v }); if (cache.size > MAX) cache.delete(cache.keys().next().value); }
/** A deleted person's summaries go with them (a re-created address must never see old ones). */
export function forget(email) { const p = `${String(email).toLowerCase()}|`; for (const k of cache.keys()) if (k.startsWith(p)) cache.delete(k); }
