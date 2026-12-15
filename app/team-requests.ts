/**
 * The page's requests to the app's own address for the team list
 * (`app/api/team/route.js`): add a person, change one, remove one.
 *
 * Each sends JSON and reads the answer the way `note-form.jsx` does: a save
 * counts only when the app confirms it with the saved person, and a refusal
 * comes back as a message key for `t(key, locale)`, never as a sentence. An
 * answer that cannot be read is `error.saveUnconfirmed`: the page then asks
 * the person to check before trying again.
 */

import type { TeamMember } from './payout-view.ts';

const TEAM_ADDRESS = '/api/team';
const UNCONFIRMED = 'error.saveUnconfirmed';

/** What a person typed for one line, checked by the form: the amount as whole stroops in digits. */
export type TypedMember = { readonly name: string; readonly walletAddress: string; readonly amountStroops: string };

export type SaveAnswer = { readonly ok: true; readonly member: TeamMember } | { readonly ok: false; readonly problem: string };
export type RemoveAnswer = { readonly ok: true } | { readonly ok: false; readonly problem: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The saved person in an answer, or `null` when the answer does not hold one. */
function memberIn(payload: unknown): TeamMember | null {
  if (!isRecord(payload) || !isRecord(payload.member)) return null;
  const { id, name, walletAddress, amountStroops } = payload.member;
  if (typeof id !== 'string' || id === '' || typeof name !== 'string') return null;
  if (typeof walletAddress !== 'string' || typeof amountStroops !== 'string') return null;
  return { id, name, walletAddress, amountStroops };
}

function problemIn(payload: unknown): string {
  return isRecord(payload) && typeof payload.problem === 'string' && payload.problem !== '' ? payload.problem : UNCONFIRMED;
}

async function send(method: 'POST' | 'PUT' | 'DELETE', values: Record<string, string>): Promise<{ readonly ok: boolean; readonly payload: unknown }> {
  const response = await fetch(TEAM_ADDRESS, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(values),
  });
  return { ok: response.ok, payload: await response.json() };
}

/** Adds a person (`id` is `null`) or changes the person with that `id`. */
export async function saveMember(id: string | null, typed: TypedMember): Promise<SaveAnswer> {
  try {
    const answer = id === null ? await send('POST', { ...typed }) : await send('PUT', { id, ...typed });
    if (!answer.ok) return { ok: false, problem: problemIn(answer.payload) };
    const member = memberIn(answer.payload);
    return member === null ? { ok: false, problem: UNCONFIRMED } : { ok: true, member };
  } catch {
    return { ok: false, problem: UNCONFIRMED };
  }
}

/** Removes the person with that `id`. A person who was already gone counts as removed. */
export async function removeMember(id: string): Promise<RemoveAnswer> {
  try {
    const answer = await send('DELETE', { id });
    if (!answer.ok) return { ok: false, problem: problemIn(answer.payload) };
    return isRecord(answer.payload) && typeof answer.payload.removed === 'boolean' ? { ok: true } : { ok: false, problem: UNCONFIRMED };
  } catch {
    return { ok: false, problem: UNCONFIRMED };
  }
}
