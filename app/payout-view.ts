/**
 * What the Team Payout page shows, decided from what it knows.
 *
 * Everything here is pure: no network, no wallet and no React. The page's
 * pieces (`team-list.tsx`, `pay-panel.tsx`, `payout-lines.tsx`) draw what
 * these functions answer, and `tests/team-payout-page.test.mjs` asks them
 * directly.
 */

import { formatDecimal, formatTime } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { formatTestMoney } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';
import { TEAM_MOST } from '../lib/team/limits.js';

import { problemWords } from './stellar-problems.ts';
import type { WalletReport } from './wallet-state.ts';

/** One person of the team list, as `lib/data/team.js` answers them. */
export type TeamMember = {
  readonly id: string;
  readonly name: string;
  /** Their wallet: a `G...` address. */
  readonly walletAddress: string;
  /** Their amount in whole stroops, written in digits: 10,000,000 make 1 test XLM. */
  readonly amountStroops: string;
};

/** One payment of a payout, as the page shows it. `to` is `null` only in the example, which has no wallets. */
export type PayLine = { readonly name: string; readonly to: string | null; readonly stroops: bigint };

/** A payment to a real wallet. */
export type WalletPayLine = PayLine & { readonly to: string };

const ZERO = BigInt(0);

/** Whole stroops written in digits, as the records keep an amount. */
const STROOPS_TEXT = /^[0-9]{1,19}$/;

/** A saved amount as a number of stroops. Anything that is not digits counts as nothing. */
export function savedStroops(amountStroops: string): bigint {
  return STROOPS_TEXT.test(amountStroops) ? BigInt(amountStroops) : ZERO;
}

/** The payments one payout makes: one for each person, in the list's order. */
export function payLines(team: readonly TeamMember[]): WalletPayLine[] {
  return team.map((person) => ({ name: person.name, to: person.walletAddress, stroops: savedStroops(person.amountStroops) }));
}

/** Every line added up, in stroops. */
export function totalOf(lines: readonly PayLine[]): bigint {
  return lines.reduce((sum, line) => sum + line.stroops, ZERO);
}

/** An amount in words, written the reader's way: "12.5 test XLM", "12,5 test XLM". */
export function moneyWords(stroops: bigint, locale: Locale): string {
  return t('stellar.testMoney', locale, { amount: formatDecimal(formatTestMoney(stroops), locale) });
}

/**
 * A saved amount as a person would type it, for the form that changes it:
 * digits with the reader's own decimal mark and no separators, so
 * `readAmount` reads it back as the same amount.
 */
export function amountAsTyped(stroops: bigint, locale: Locale): string {
  const ownMark = formatDecimal('0.5', locale).charAt(1);
  return formatTestMoney(stroops).replace('.', ownMark);
}

/** A wallet address shortened for reading: its first and last four characters. */
export function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** The lines whose wallet is one of `notActive`, in the list's order. A wallet named twice names both people. */
export function peopleAt(lines: readonly WalletPayLine[], notActive: readonly string[]): WalletPayLine[] {
  return lines.filter((line) => notActive.includes(line.to));
}

/** Why "Pay everyone" rests, or `ready`. */
export type PayGate =
  /** Inside Tellop's preview: no wallet can run, so there is no button, only the hint. */
  | 'preview'
  | 'no-people'
  /** Nobody to pay, and this person may only look: they cannot keep a list, so "add a person" would be no help. */
  | 'no-list'
  | 'too-many'
  /** The page is still finding out: the wallet, or its test XLM. */
  | 'looking'
  /** No Varial in this browser: there is nothing to connect yet. */
  | 'no-varial'
  | 'no-wallet'
  | 'wrong-network'
  | 'no-test-money'
  | 'ready';

/**
 * Whether a payout of `count` people can start from `wallet`, and if not, why.
 * `canList` is false for someone who may only look (a Viewer).
 */
export function payGate(count: number, wallet: WalletReport, canList: boolean): PayGate {
  if (wallet.kind === 'preview') return 'preview';
  if (count < 1) return canList ? 'no-people' : 'no-list';
  if (count > TEAM_MOST) return 'too-many';
  switch (wallet.kind) {
    case 'checking':
      return 'looking';
    case 'missing':
      return 'no-varial';
    case 'not-connected':
      return 'no-wallet';
    case 'wrong-network':
      return 'wrong-network';
    case 'connected':
      if (wallet.testMoney === 'reading') return 'looking';
      return wallet.testMoney === 'none' ? 'no-test-money' : 'ready';
  }
}

/** The line under a resting "Pay everyone": what to do first. `null` when there is nothing to say. */
export function gateWords(gate: PayGate, locale: Locale): string | null {
  switch (gate) {
    case 'preview':
      return problemWords('open-in-browser', locale);
    case 'no-people':
      return t('payout.gateNoPeople', locale);
    case 'no-list':
      return t('payout.gateNoList', locale);
    case 'too-many':
      return problemWords('invalid-payment-count', locale);
    case 'no-varial':
      return problemWords('wallet-missing', locale);
    case 'no-wallet':
      return t('payout.gateWallet', locale);
    case 'wrong-network':
      return t('payout.gateNetwork', locale);
    case 'no-test-money':
      return t('payout.gateNoTestMoney', locale);
    case 'looking':
    case 'ready':
      return null;
  }
}

/**
 * What is known after the test network did not confirm a sent payment step:
 *
 *  - `name-receivers`: a receiver's wallet is not active. Nobody was paid; ask
 *    again which wallets, to name the people.
 *  - `may-arrive`: no answer came, so the step may still go through. Building
 *    a new step now could pay everyone twice.
 *  - `check-first`: the network refused this step because the wallet had
 *    already made another payment. This step paid nobody, but the other one
 *    may be an earlier payout from this page that did go through. So the page
 *    never says "nobody was paid" here: it asks the person to check first.
 *  - `nobody-paid`: the network refused the step, and every payment with it.
 */
export type SendEnd = 'name-receivers' | 'may-arrive' | 'check-first' | 'nobody-paid';

/** The reasons `submitSigned` gives when the network gave no verdict on the step. */
const NO_VERDICT: readonly StellarProblem[] = Object.freeze(['still-pending', 'unreachable', 'unexpected-answer']);

export function afterSend(reason: StellarProblem): SendEnd {
  if (reason === 'destination-not-funded') return 'name-receivers';
  if (reason === 'out-of-date') return 'check-first';
  return NO_VERDICT.includes(reason) ? 'may-arrive' : 'nobody-paid';
}

/** Where the payment is, between presses. A press that is underway is shown by its button (`wait-button.tsx`). */
export type PayPhase =
  /** Nothing open. `problem` is the last refusal; `nobodyPaid` says the step was sent and refused. */
  | { readonly kind: 'rest'; readonly problem: StellarProblem | null; readonly nobodyPaid: boolean }
  /** Some receivers' wallets are not active on the test network, so nothing can be paid yet. */
  | { readonly kind: 'not-active'; readonly people: readonly WalletPayLine[] }
  /** The step is built and waits for the person to read it and sign once. `validUntil` is the step's own time limit. */
  | {
      readonly kind: 'review';
      readonly from: string;
      readonly lines: readonly WalletPayLine[];
      readonly feeLimit: bigint;
      readonly validUntil: number;
      readonly xdr: string;
      readonly problem: StellarProblem | null;
    }
  /** Everyone was paid: the receipt. `hash` names the step on Stellar Expert. */
  | { readonly kind: 'paid'; readonly lines: readonly WalletPayLine[]; readonly hash: string }
  /**
   * The step was sent and no verdict came back. Until `validUntil` (and a
   * little longer, `holdEnds`) it can still go through, so the page keeps this
   * open and offers no new payment.
   */
  | { readonly kind: 'may-arrive'; readonly reason: StellarProblem; readonly hash: string | null; readonly validUntil: number }
  /** The sent step was refused because the wallet had already paid something else: check before paying again. */
  | { readonly kind: 'check-first' };

export const AT_REST: PayPhase = Object.freeze({ kind: 'rest', problem: null, nobodyPaid: false });

/** Whether the team list and the wallet must stay as they are: a built step is open. */
export function payIsOpen(phase: PayPhase): boolean {
  return phase.kind === 'review';
}

/** Whether "Pay everyone" may start a new payout from this phase: only when nothing is open and nothing waits for a check. */
export function payMayStart(phase: PayPhase): boolean {
  return phase.kind === 'rest' || phase.kind === 'not-active';
}

/**
 * The phase after the team list changed. A notice that names people whose
 * wallets are not active is about the list as it was, so it goes; everything
 * else stays.
 */
export function afterListChange(phase: PayPhase): PayPhase {
  return phase.kind === 'not-active' ? AT_REST : phase;
}

/**
 * Seconds the page waits beyond a sent step's own time limit before it lets
 * go of the step. The limit was counted on this computer's clock and the test
 * network counts on its own, so this covers a small difference between them.
 */
export const HOLD_MARGIN_SECONDS = 60;

/** The longest wait a browser's timer takes. */
const MOST_TIMER_MS = 2_147_483_647;

/** The moment, in seconds since 1970, from which a sent step with no verdict can no longer go through. */
export function holdEnds(validUntil: number): number {
  return validUntil + HOLD_MARGIN_SECONDS;
}

/**
 * How long, in milliseconds from `nowMs`, a sent step with no verdict can
 * still go through. 0 once it cannot. While this is above 0 the page offers
 * no new payment: a second step could pay everyone twice.
 */
export function holdLeftMs(validUntil: number, nowMs: number): number {
  return Math.min(Math.max(0, holdEnds(validUntil) * 1000 - nowMs), MOST_TIMER_MS);
}

/**
 * Whether the page still holds `phase` at `nowMs`, this computer's clock in
 * milliseconds: it is a sent step with no verdict that can still go through.
 * A clock that was not read yet is 0, and that always counts as held: only a
 * reading at or past the end of the hold lets a step go.
 */
export function isHeld(phase: PayPhase, nowMs: number): boolean {
  return phase.kind === 'may-arrive' && holdLeftMs(phase.validUntil, nowMs) > 0;
}

/** The time of day at which the hold ends, written the reader's way: "14:05", "2:05 PM". */
export function holdEndsWords(validUntil: number, locale: Locale): string {
  return formatTime(new Date(holdEnds(validUntil) * 1000), locale);
}
