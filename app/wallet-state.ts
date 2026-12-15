/**
 * The wallet as the page knows it, and what the rest of the page is told.
 *
 * The wallet card (`wallet-card.tsx`) is the one place that looks for Varial
 * (formerly Freighter), connects it and reads its test XLM. The states it
 * moves through are named here, with no React and no network, so the page
 * around the card and the checks in `tests/` read the same decisions.
 */

import type { ConnectResult } from '../lib/stellar/freighter.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

/** The person's wallet, as far as the page has found out. */
export type Wallet =
  /** Not looked yet: the first paint, on the server and in the browser alike. */
  | { readonly kind: 'checking' }
  /** Inside Tellop's preview, where no wallet can run. */
  | { readonly kind: 'preview' }
  /** No Varial in this browser. */
  | { readonly kind: 'missing' }
  /** Varial is here; the person has not connected it on this visit. */
  | { readonly kind: 'ready'; readonly problem: StellarProblem | null }
  /** Waiting for the person to answer Varial. */
  | { readonly kind: 'connecting' }
  /** Connected, but Varial is set to another network than the test network. */
  | { readonly kind: 'wrong-network'; readonly address: string; readonly busy: boolean }
  | { readonly kind: 'connected'; readonly address: string };

/** The connected wallet's test XLM. */
export type Balance =
  | { readonly kind: 'reading' }
  /** The test network has not seen this wallet: it has no test XLM yet, or the test network was cleared. */
  | { readonly kind: 'not-funded' }
  | { readonly kind: 'funded'; readonly testMoney: string }
  | { readonly kind: 'problem'; readonly reason: StellarProblem };

/** The wallet after the person answered Varial's question to connect. */
export function afterConnect(answer: ConnectResult): Wallet {
  if (answer.ok) return { kind: 'connected', address: answer.address };
  if (answer.reason === 'wrong-network') return { kind: 'wrong-network', address: answer.address, busy: false };
  if (answer.reason === 'wallet-missing') return { kind: 'missing' };
  if (answer.reason === 'open-in-browser') return { kind: 'preview' };
  return { kind: 'ready', problem: answer.reason };
}

/**
 * What the wallet card tells the page around it: enough to decide whether a
 * payment can start, and from which wallet.
 */
export type WalletReport =
  | { readonly kind: 'checking' | 'preview' | 'missing' | 'not-connected' | 'wrong-network' }
  | {
      readonly kind: 'connected';
      readonly address: string;
      /** `none`: no test XLM yet. `unknown`: the test network could not be asked. */
      readonly testMoney: 'reading' | 'none' | 'some' | 'unknown';
    };

const MONEY_SEEN = Object.freeze({ reading: 'reading', 'not-funded': 'none', funded: 'some', problem: 'unknown' } as const);

/** The report for a wallet and its test XLM. */
export function walletReport(wallet: Wallet, balance: Balance): WalletReport {
  switch (wallet.kind) {
    case 'checking':
    case 'preview':
    case 'missing':
    case 'wrong-network':
      return { kind: wallet.kind };
    case 'ready':
    case 'connecting':
      return { kind: 'not-connected' };
    case 'connected':
      return { kind: 'connected', address: wallet.address, testMoney: MONEY_SEEN[balance.kind] };
  }
}
