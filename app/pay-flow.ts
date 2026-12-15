/**
 * The two presses of a payout, from start to end, with no React.
 *
 *  - {@link preparePayout} ("Pay everyone"): asks which receivers' wallets the
 *    test network has not seen, and only when every wallet is active builds
 *    the ONE payment step for the person to read.
 *  - {@link signAndSend} ("Sign once and pay"): the wallet signs the step
 *    once, the step is sent, and the answer becomes a receipt, a named
 *    refusal, "it may still go through" (kept with the step's time limit, so
 *    the page knows how long it could still pay everyone), or "check before
 *    you pay again".
 *
 * Each answers the next thing the page shows (`PayPhase`, `payout-view.ts`).
 * Every Stellar call here is one of `lib/stellar/`'s; nothing is signed in
 * code. `sign` and `endpoints` are set only by the checks in `tests/`, which
 * have no wallet and no network.
 */

import { signWithWallet } from '../lib/stellar/freighter.ts';
import { submitSigned } from '../lib/stellar/horizon.ts';
import type { Endpoints } from '../lib/stellar/network.ts';
import { buildTeamPayment, checkReceivers } from '../lib/stellar/team-payout.ts';

import { afterSend, peopleAt } from './payout-view.ts';
import type { PayPhase, WalletPayLine } from './payout-view.ts';
import type { ChangeStage } from './wallet-wait.ts';

export type FlowOptions = {
  /** Told each step the work reaches, for the button's words. */
  readonly onStage: (stage: ChangeStage) => void;
  readonly sign?: typeof signWithWallet;
  readonly endpoints?: Endpoints;
};

type Review = Extract<PayPhase, { readonly kind: 'review' }>;

/** Checks every receiver, then builds the step. Nothing is signed and nothing is paid here. */
export async function preparePayout(from: string, lines: readonly WalletPayLine[], options: FlowOptions): Promise<PayPhase> {
  options.onStage('preparing');
  const check = await checkReceivers(lines.map((line) => line.to), options.endpoints);
  if (!check.ok) return { kind: 'rest', problem: check.reason, nobodyPaid: false };
  // One wallet that is not active would stop every payment in the step, so nothing is built.
  if (check.notActive.length > 0) return { kind: 'not-active', people: peopleAt(lines, check.notActive) };
  const built = await buildTeamPayment({ from, lines }, options.endpoints);
  if (!built.ok) return { kind: 'rest', problem: built.reason, nobodyPaid: false };
  return { kind: 'review', from, lines, feeLimit: built.feeLimit, validUntil: built.validUntil, xdr: built.xdr, problem: null };
}

/** Signs the reviewed step in the wallet, once, and sends it. */
export async function signAndSend(review: Review, options: FlowOptions): Promise<PayPhase> {
  options.onStage('approving');
  const signed = await (options.sign ?? signWithWallet)(review.xdr, review.from);
  // Nothing was sent: the step stays open, and the person may try again or go back.
  if (!signed.ok) return { ...review, problem: signed.reason };
  options.onStage('sending');
  const sent = await submitSigned(signed.signedXdr, options.endpoints);
  if (sent.ok) return { kind: 'paid', lines: review.lines, hash: sent.hash };
  const end = afterSend(sent.reason);
  if (end === 'may-arrive') {
    return { kind: 'may-arrive', reason: sent.reason, hash: sent.hash ?? null, validUntil: review.validUntil };
  }
  // The wallet had already paid something else. That may be an earlier payout from here, so "nobody was paid" is not said.
  if (end === 'check-first') return { kind: 'check-first' };
  if (end === 'name-receivers') {
    // A wallet stopped being active after the check: ask again, to name the people.
    options.onStage('preparing');
    const check = await checkReceivers(review.lines.map((line) => line.to), options.endpoints);
    if (check.ok && check.notActive.length > 0) return { kind: 'not-active', people: peopleAt(review.lines, check.notActive) };
  }
  return { kind: 'rest', problem: sent.reason, nobodyPaid: true };
}
