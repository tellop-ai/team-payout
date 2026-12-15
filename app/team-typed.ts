/**
 * What a person typed into the team form, checked before it is sent.
 *
 * The form (`team-form.tsx`) hands over its three fields as typed. This reads
 * them the way the records do (`lib/data/team.js` checks them again on the
 * server): a name of 1 to `NAME_MOST` characters, a `G...` wallet address, and
 * an amount of test XLM read the reader's own way (`readAmount`: "12,5" for a
 * Turkish reader, "12.5" for an English one, and never a thousand taken for a
 * one).
 *
 * Pure, with no network and no React: the form and the checks in `tests/`
 * call the same code.
 */

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { isAccountAddress } from '../lib/stellar/network.ts';
import { NAME_MOST } from '../lib/team/limits.js';

import { amountProblemWords, readAmount } from './amount-text.ts';
import { amountAsTyped, savedStroops } from './payout-view.ts';
import type { TeamMember } from './payout-view.ts';
import { problemWords } from './stellar-problems.ts';
import type { TypedMember } from './team-requests.ts';

/** The form's three fields, as typed. */
export type TypedText = { readonly name: string; readonly wallet: string; readonly amount: string };

/** The words under each field that cannot be used. `null` under a field that can. */
export type TypedProblems = { readonly name: string | null; readonly wallet: string | null; readonly amount: string | null };

export const NO_PROBLEMS: TypedProblems = Object.freeze({ name: null, wallet: null, amount: null });

export type TypedReading =
  /** Every field can be used. `member` is what the form sends: the amount as whole stroops, in digits. */
  | { readonly ok: true; readonly member: TypedMember }
  | { readonly ok: false; readonly problems: TypedProblems };

/**
 * The fields as the form opens: empty to add a person, or a saved person's own
 * name, wallet and amount to change them. The amount is written as the reader
 * would type it, so `readTyped` reads it back as the same amount.
 */
export function startingText(person: TeamMember | null, locale: Locale): TypedText {
  if (person === null) return { name: '', wallet: '', amount: '' };
  return { name: person.name, wallet: person.walletAddress, amount: amountAsTyped(savedStroops(person.amountStroops), locale) };
}

/** Reads the three fields for a reader of `locale`. Every field that cannot be used gets its words at once. */
export function readTyped(text: TypedText, locale: Locale): TypedReading {
  const name = text.name.trim();
  const wallet = text.wallet.trim();
  const amount = readAmount(text.amount, locale);
  const problems: TypedProblems = {
    name: name === '' ? t('team.nameMissing', locale) : [...name].length > NAME_MOST ? t('team.nameTooLong', locale) : null,
    wallet: isAccountAddress(wallet) ? null : problemWords('invalid-address', locale),
    amount: amount.ok ? null : amountProblemWords(amount.problem, locale),
  };
  if (!amount.ok || problems.name !== null || problems.wallet !== null) return { ok: false, problems };
  return { ok: true, member: { name, walletAddress: wallet, amountStroops: amount.stroops.toString() } };
}
