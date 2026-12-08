// A person's own meeting link (meet derives the code from their email and a version kept in their prefs).
import * as Prefs from './prefs.js';
const SECRET = process.env.MEET_SECRET || '';
const MEET = (process.env.MEET_INTERNAL || 'http://meet:3000').replace(/\/$/, '');
const call = (path, body) => fetch(`${MEET}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-meet-secret': SECRET }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });

/** The person's current personal room { room, hostKey } (also re-arms its host key on meet). */
export async function current(email) {
  const version = Number((await Prefs.get(email))?.meetVersion) || 0;
  const r = await call('/api/room', { email, personal: true, version }); const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.room) { const e = new Error(j.error || 'Could not get your meeting link. Try again.'); e.status = 502; throw e; }
  return j;
}
/** Retire the person's current code: nobody can host or join it again (a new link, or the account is deleted). */
export async function retireCurrent(email) {
  if (!SECRET) return;
  const { room } = await current(email);
  const r = await call('/api/room/retire', { room }); if (!r.ok) throw new Error(`retire failed ${r.status}`);
}
