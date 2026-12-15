/**
 * The team list: the people one payout pays, each with a name, a wallet
 * address and an amount of test XLM.
 *
 * Every function takes the owner first (`(await currentPerson()).id` on the
 * server, never a value a request carries) and names it inside each statement.
 * There is no way to ask for everyone's list. Nothing here saves while a page
 * opens.
 *
 * An amount is kept as whole stroops written in digits ("125000000" is 12.5
 * test XLM): text keeps every digit, where an ordinary number would round a
 * large amount. The page turns it into a `bigint` with `BigInt(text)`.
 *
 * A refusal is a `DataError` whose `messageKey` has words in
 * `lib/i18n/locales/`:
 *
 *  - `team.nameMissing`, `team.nameTooLong`: the name is empty or too long;
 *  - `error.stellarInvalidAddress`: not a Stellar wallet address;
 *  - `error.stellarInvalidAmount`: not an amount above zero;
 *  - `team.full`: the list already holds `TEAM_MOST` people;
 *  - `error.notFound`: no such person in this owner's list.
 */

import { randomUUID } from 'node:crypto';

import { MAX_STROOPS, isAccountAddress } from '../stellar/network.ts';
import { NAME_MOST, TEAM_MOST } from '../team/limits.js';

import { DataError, modelAction } from './index.js';

/** @typedef {{ id: string, name: string, walletAddress: string, amountStroops: string }} TeamMember */

/** What a read answers of each person. */
const LISTED = Object.freeze({ id: true, name: true, walletAddress: true, amountStroops: true });

/**
 * The most people one read answers. The list holds `TEAM_MOST`; two windows
 * adding at the same moment can leave a few more, and the page still shows
 * them so the owner can remove one.
 */
const READ_MOST = TEAM_MOST * 2;

/** Whole stroops in digits: no sign, no leading zero, at most 19 digits. */
const STROOPS_TEXT = /^[1-9][0-9]{0,18}$/;

/** The ids this file makes: `crypto.randomUUID()`. */
const ID_TEXT = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** @param {unknown} value */
function ownerOf(value) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new DataError('error.ownerMissing');
  return value.trim();
}

/** @param {unknown} value */
function idOf(value) {
  if (typeof value !== 'string' || !ID_TEXT.test(value)) throw new DataError('error.notFound');
  return value;
}

/**
 * One person as typed, checked. Answers the three values to keep.
 *
 * @param {unknown} input
 * @returns {{ name: string, walletAddress: string, amountStroops: string }}
 */
function memberFrom(input) {
  const typed = /** @type {{ name?: unknown, walletAddress?: unknown, amountStroops?: unknown }} */ (
    input !== null && typeof input === 'object' ? input : {}
  );
  const name = typeof typed.name === 'string' ? typed.name.trim() : '';
  if (name.length === 0) throw new DataError('team.nameMissing');
  if ([...name].length > NAME_MOST) throw new DataError('team.nameTooLong');
  const walletAddress = typeof typed.walletAddress === 'string' ? typed.walletAddress.trim() : '';
  if (!isAccountAddress(walletAddress)) throw new DataError('error.stellarInvalidAddress');
  const amountStroops = typeof typed.amountStroops === 'string' ? typed.amountStroops : '';
  if (!STROOPS_TEXT.test(amountStroops) || BigInt(amountStroops) > MAX_STROOPS) {
    throw new DataError('error.stellarInvalidAmount');
  }
  return { name, walletAddress, amountStroops };
}

/**
 * @param {Record<string, unknown>} row
 * @returns {TeamMember}
 */
function memberOf(row) {
  return {
    id: String(row.id),
    name: String(row.name),
    walletAddress: String(row.walletAddress),
    amountStroops: String(row.amountStroops),
  };
}

/**
 * One owner's team list, in the order the people were added.
 *
 * @param {unknown} ownerId
 * @returns {Promise<TeamMember[]>}
 */
export async function listTeamFor(ownerId) {
  const owner = ownerOf(ownerId);
  const rows = await modelAction('TeamMember', 'findMany', {
    where: { ownerId: owner },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: READ_MOST,
    select: LISTED,
  });
  return rows.map(memberOf);
}

/**
 * Adds one person to an owner's list. Refused with `team.full` when the list
 * already holds `TEAM_MOST` people.
 *
 * @param {unknown} ownerId
 * @param {unknown} input `{ name, walletAddress, amountStroops }`
 * @param {{ now?: () => Date }} [options]
 * @returns {Promise<TeamMember>}
 */
export async function addTeamMemberFor(ownerId, input, options = {}) {
  const owner = ownerOf(ownerId);
  const member = memberFrom(input);
  const count = Number(await modelAction('TeamMember', 'count', { where: { ownerId: owner } }));
  if (!Number.isSafeInteger(count) || count < 0) throw new DataError('error.storageUnreadable');
  if (count >= TEAM_MOST) throw new DataError('team.full');
  const id = randomUUID();
  const createdAt = (options.now?.() ?? new Date()).toISOString();
  const created = await modelAction('TeamMember', 'create', {
    data: { id, ownerId: owner, ...member, createdAt },
    select: LISTED,
  });
  if (created?.id !== id) throw new DataError('error.saveFailed');
  return memberOf(created);
}

/**
 * Changes one person of an owner's list: all three values are written again.
 * Refused with `error.notFound` when the owner's list has no such person.
 *
 * The owner is part of the statement, never a check before it.
 *
 * @param {unknown} ownerId
 * @param {unknown} memberId
 * @param {unknown} input `{ name, walletAddress, amountStroops }`
 * @returns {Promise<TeamMember>}
 */
export async function changeTeamMemberFor(ownerId, memberId, input) {
  const owner = ownerOf(ownerId);
  const id = idOf(memberId);
  const member = memberFrom(input);
  const changed = await modelAction('TeamMember', 'updateMany', { where: { id, ownerId: owner }, data: member });
  if (!(Number(changed?.count) >= 1)) throw new DataError('error.notFound');
  return { id, ...member };
}

/**
 * Removes one person from an owner's list.
 *
 * The owner is part of the statement, never a check before it.
 *
 * @param {unknown} ownerId
 * @param {unknown} memberId
 * @returns {Promise<boolean>} whether anyone was removed
 */
export async function removeTeamMemberFor(ownerId, memberId) {
  const owner = ownerOf(ownerId);
  const id = idOf(memberId);
  const removed = await modelAction('TeamMember', 'deleteMany', { where: { id, ownerId: owner } });
  return Number(removed?.count) > 0;
}
