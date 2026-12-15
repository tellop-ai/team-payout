/**
 * This app's own Stellar calls: paying a whole team in ONE payment step.
 *
 * On Stellar one payment step can hold many payments. The wallet signs the step
 * once, and the network makes every payment in it or none of them: if one
 * payment cannot happen, nobody is paid. No contract is needed for this.
 *
 *  - {@link checkReceivers} asks the network, one plain read for each wallet,
 *    which receivers it has not seen yet. Such a wallet is not active and
 *    cannot receive an ordinary payment, so one of them would stop the whole
 *    step. It becomes active when its owner gets their first test XLM. This
 *    app never makes an account for another person.
 *  - {@link buildTeamPayment} builds the one step: a payment for each line,
 *    from the connected wallet, for the test network, not yet signed. It also
 *    says until when the step can go through, so that the page knows how long
 *    a sent step with no answer could still pay everyone.
 *
 * A person's action goes: `checkReceivers` → `buildTeamPayment` →
 * `signWithWallet` (`freighter.ts`) → `submitSigned` (`horizon.ts`), which
 * sends any signed step and names the network's refusal.
 *
 * Call these only after the person has connected their wallet and pressed the
 * button. Every answer is `{ ok: true, ... }` or `{ ok: false, reason }`, where
 * `reason` is one of `STELLAR_PROBLEMS`. Every request goes through `http.ts`
 * (no cookies, no extra headers, bounded), and nothing here throws or writes to
 * the console for a network that cannot be reached.
 */

import { Account, Asset, Operation, TransactionBuilder } from '@stellar/stellar-sdk';

import { TEAM_MOST } from '../team/limits.js';

import { isRecord, joinUrl, requestJson } from './http.ts';
import {
  MAX_STROOPS,
  TESTNET_PASSPHRASE,
  balanceToStroops,
  formatTestMoney,
  isAccountAddress,
  resolveEndpoints,
} from './network.ts';
import type { Endpoints } from './network.ts';

/** How long one question to the network may take. */
const READ_TIMEOUT_MS = 15_000;

/**
 * The most each payment in the step offers to pay the network for carrying it,
 * in stroops (0.001 test XLM), the same offer as the kit's single payment in
 * `horizon.ts`. Only the going rate is charged, which is normally 100.
 */
const FEE_LIMIT_FOR_EACH_PAYMENT = BigInt(10_000);

/**
 * How long a built step stays valid: time for the person to read it and approve
 * it in their wallet. After that the network refuses it, so a sent step that
 * got no answer can still go through for this long and no longer.
 */
const STEP_VALID_SECONDS = 300;

/** One payment of the step: who receives, and how much, in whole stroops. */
export type PayoutLine = {
  /** The receiver's wallet: a `G...` address. */
  readonly to: string;
  /** The amount in stroops: 10,000,000 make 1 test XLM. */
  readonly stroops: bigint;
};

/** Why the network could not be asked. */
type NetworkTrouble = 'unreachable' | 'busy' | 'unexpected-answer';

type AccountReading =
  | { readonly kind: 'active'; readonly account: Record<string, unknown> }
  | { readonly kind: 'not-active' }
  | { readonly kind: 'failed'; readonly reason: NetworkTrouble };

/** Asks the network for one wallet's account. A wallet it has never seen is `not-active`: an answer, not an error. */
async function readAccount(address: string, horizonUrl: string): Promise<AccountReading> {
  const answer = await requestJson(joinUrl(horizonUrl, `accounts/${address}`), {
    method: 'GET',
    timeoutMs: READ_TIMEOUT_MS,
  });
  if (answer.kind === 'unreachable') return { kind: 'failed', reason: 'unreachable' };
  if (answer.status === 404) return { kind: 'not-active' };
  if (answer.status === 429) return { kind: 'failed', reason: 'busy' };
  if (answer.status !== 200 || !isRecord(answer.body)) {
    return { kind: 'failed', reason: answer.status >= 500 ? 'unreachable' : 'unexpected-answer' };
  }
  return { kind: 'active', account: answer.body };
}

/** The test XLM an account holds, in stroops, as the network's answer says it. `null` when the answer does not say. */
function testMoneyIn(account: Record<string, unknown>): bigint | null {
  if (!Array.isArray(account.balances)) return null;
  for (const entry of account.balances) {
    if (isRecord(entry) && entry.asset_type === 'native') return balanceToStroops(entry.balance);
  }
  return null;
}

/** Whether one step of this app can hold `count` payments: at least 1, at most `TEAM_MOST`. */
function payableCount(count: number): boolean {
  return count >= 1 && count <= TEAM_MOST;
}

export type ReceiversCheck =
  | {
      readonly ok: true;
      /** The wallets the network has not seen yet, each once, in the order given. Empty when all can be paid. */
      readonly notActive: readonly string[];
    }
  | { readonly ok: false; readonly reason: 'invalid-payment-count' | 'invalid-address' | NetworkTrouble };

/**
 * Which of `addresses` cannot receive a payment yet.
 *
 * Checked before anything is asked of the network: there are 1 to `TEAM_MOST`
 * addresses, and each is a valid `G...` address. A wallet named twice is asked
 * about once. When any wallet could not be asked about, the whole check answers
 * that reason: a list that is only partly known is not shown as checked.
 */
export async function checkReceivers(addresses: readonly string[], endpoints?: Endpoints): Promise<ReceiversCheck> {
  if (!Array.isArray(addresses) || !payableCount(addresses.length)) return { ok: false, reason: 'invalid-payment-count' };
  if (!addresses.every((address) => isAccountAddress(address))) return { ok: false, reason: 'invalid-address' };
  const { horizonUrl } = resolveEndpoints(endpoints);
  const asked = [...new Set(addresses)];
  const readings = await Promise.all(asked.map((address) => readAccount(address, horizonUrl)));
  const notActive: string[] = [];
  for (const [place, reading] of readings.entries()) {
    if (reading.kind === 'failed') return { ok: false, reason: reading.reason };
    if (reading.kind === 'not-active') notActive.push(asked[place]);
  }
  return { ok: true, notActive };
}

export type TeamPaymentRequest = {
  /** The connected wallet, which pays every line and signs once. */
  readonly from: string;
  /** One payment for each person: 1 to `TEAM_MOST` lines. */
  readonly lines: readonly PayoutLine[];
};

export type TeamPaymentBuild =
  | {
      readonly ok: true;
      /** The unsigned step: hand it to `signWithWallet`, then the signed result to `submitSigned`. */
      readonly xdr: string;
      /** Every line added up, in stroops. */
      readonly total: bigint;
      /** The most the network may charge for carrying the step, in stroops. Normally it charges far less. */
      readonly feeLimit: bigint;
      /**
       * The step's own time limit, in seconds since 1970 on this computer's
       * clock: the network refuses the step after it. It is written into the
       * step itself, so the wallet signs it with the payments.
       */
      readonly validUntil: number;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'invalid-payment-count'
        | 'invalid-address'
        | 'invalid-amount'
        | 'not-funded'
        | 'not-enough-test-money'
        | NetworkTrouble;
    };

/**
 * One payment step that pays every line, built for the test network and not
 * yet signed. The payments are in the order of `lines`.
 *
 * Checked before anything is asked of the network: there are 1 to `TEAM_MOST`
 * lines, every address is a valid `G...` address, every amount is above zero,
 * and the total is within what the network can count. Then one read: the
 * paying wallet's account, for the number its next step must carry
 * (`not-funded` when the network has not seen that wallet yet).
 *
 * The same read says how much test XLM the wallet holds. A wallet that holds
 * less than the list sends to other wallets cannot pay it, so that is answered
 * here (`not-enough-test-money`), before the person signs a step that the
 * network could only refuse. A wallet that holds just enough may still be
 * refused by the network, which also keeps a small amount in every wallet.
 */
export async function buildTeamPayment(request: TeamPaymentRequest, endpoints?: Endpoints): Promise<TeamPaymentBuild> {
  if (!isRecord(request)) return { ok: false, reason: 'invalid-payment-count' };
  const { from, lines } = request;
  if (!Array.isArray(lines) || !payableCount(lines.length)) return { ok: false, reason: 'invalid-payment-count' };
  if (!isAccountAddress(from) || !lines.every((line) => isRecord(line) && isAccountAddress(line.to))) {
    return { ok: false, reason: 'invalid-address' };
  }
  let total = BigInt(0);
  for (const line of lines) {
    if (typeof line.stroops !== 'bigint' || line.stroops <= BigInt(0) || line.stroops > MAX_STROOPS) {
      return { ok: false, reason: 'invalid-amount' };
    }
    total += line.stroops;
  }
  if (total > MAX_STROOPS) return { ok: false, reason: 'invalid-amount' };

  const { horizonUrl } = resolveEndpoints(endpoints);
  const payer = await readAccount(from, horizonUrl);
  if (payer.kind === 'failed') return { ok: false, reason: payer.reason };
  if (payer.kind === 'not-active') return { ok: false, reason: 'not-funded' };
  const sequence = payer.account.sequence;
  if (typeof sequence !== 'string' || !/^[0-9]{1,19}$/.test(sequence)) {
    return { ok: false, reason: 'unexpected-answer' };
  }
  // A payment to the paying wallet itself takes nothing out of it, so it is not counted.
  const held = testMoneyIn(payer.account);
  const leaving = lines.reduce((sum, line) => (line.to === from ? sum : sum + line.stroops), BigInt(0));
  if (held !== null && held < leaving) return { ok: false, reason: 'not-enough-test-money' };

  const validUntil = Math.floor(Date.now() / 1000) + STEP_VALID_SECONDS;
  const step = new TransactionBuilder(new Account(from, sequence), {
    fee: FEE_LIMIT_FOR_EACH_PAYMENT.toString(),
    networkPassphrase: TESTNET_PASSPHRASE,
    timebounds: { minTime: 0, maxTime: validUntil },
  });
  for (const line of lines) {
    step.addOperation(
      Operation.payment({ destination: line.to, asset: Asset.native(), amount: formatTestMoney(line.stroops) }),
    );
  }
  return {
    ok: true,
    xdr: step.build().toXDR(),
    total,
    feeLimit: FEE_LIMIT_FOR_EACH_PAYMENT * BigInt(lines.length),
    validUntil,
  };
}
