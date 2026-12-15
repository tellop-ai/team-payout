'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { AppWindow, TriangleAlert, Unplug } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Spinner } from '@/components/ui/spinner';

import { formatDecimal } from '../lib/format.js';
import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { connectWallet, freighterStatus, insideTellopPreview } from '../lib/stellar/freighter.ts';
import { fundWithTestMoney } from '../lib/stellar/friendbot.ts';
import { loadBalances } from '../lib/stellar/horizon.ts';
import { balanceToStroops, explorerTxUrl, formatTestMoney } from '../lib/stellar/network.ts';
import type { StellarProblem } from '../lib/stellar/network.ts';

import { shortAddress } from './payout-view.ts';
import { problemWords } from './stellar-problems.ts';
import { WaitButton, useWait } from './wait-button.tsx';
import type { ChangeWait } from './wallet-wait.ts';
import { afterConnect, walletReport } from './wallet-state.ts';
import type { Balance, Wallet, WalletReport } from './wallet-state.ts';

/**
 * The wallet card: the kit's own, and the app's only way to a wallet.
 *
 * It looks for Varial (formerly Freighter), connects it, shows the connected
 * wallet's test XLM and gets free test XLM for a wallet that has none. The
 * kit's form that sends one payment is taken out: this app pays from "Pay
 * everyone" (`pay-panel.tsx`), which learns the connected wallet from this
 * card through `onWallet` and never asks Varial to connect a second time.
 *
 * The states, each an ordinary one with its own words:
 *  - inside Tellop's preview no wallet can run: one line says to open the app
 *    in a browser, and no connect button is drawn;
 *  - no Varial in this browser: words, a resting button and a way to get it;
 *  - not connected, and waiting for Varial;
 *  - Varial set to another network: switch, then "Check again";
 *  - connected with no test XLM (a new wallet, or the test network was
 *    cleared): "Get test XLM";
 *  - connected with test XLM: the amount, and "Check again", which reads it
 *    once more on a press (after a payment whose end the page does not know,
 *    or when someone sent this wallet test XLM). Nothing is read on a timer.
 *
 * `WalletCardView` draws a state it is handed and knows nothing else, so the
 * checks in `tests/` can draw every state without a wallet.
 */

const VARIAL_SITE = 'https://varialwallet.com/';

/** What getting test XLM ended with. */
export type FundingOutcome = { readonly hash: string | null; readonly words: string };

function testMoneyWords(amount: string, locale: Locale): string {
  const stroops = balanceToStroops(amount);
  const readable = stroops === null ? amount : formatDecimal(formatTestMoney(stroops), locale);
  return t('stellar.testMoney', locale, { amount: readable });
}

function FundingLine({ outcome, locale }: { readonly outcome: FundingOutcome | null; readonly locale: Locale }) {
  if (outcome === null) return null;
  const link = outcome.hash !== null && !insideTellopPreview() ? explorerTxUrl(outcome.hash) : null;
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="m-0 text-sm" role="status">
        {outcome.words}
      </p>
      {link === null ? null : (
        <a className="text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
          {t('wallet.seeOnExplorer', locale)}
        </a>
      )}
    </div>
  );
}

export function WalletCardView(props: {
  readonly locale: Locale;
  readonly wallet: Wallet;
  readonly balance: Balance;
  readonly fundingProblem: StellarProblem | null;
  readonly fundingOutcome: FundingOutcome | null;
  /** Whether every button rests: something on the page is underway. */
  readonly busy: boolean;
  readonly connectWait: ChangeWait | null;
  readonly fundingWait: ChangeWait | null;
  readonly onConnect: () => void;
  readonly onGetTestMoney: (address: string) => void;
  readonly onReadBalance: (address: string) => void;
}) {
  const { locale, wallet, balance, busy } = props;
  return (
    <Card className="payout-wallet rounded-t-none rounded-b-lg ring-0 [--card-spacing:--spacing(5)]" data-stellar-wallet-panel="">
      <CardHeader>
        <h2 className="payout-card-title">{t('wallet.title', locale)}</h2>
        <CardDescription>{t('wallet.introStart', locale)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {wallet.kind === 'checking' ? (
          <p className="payout-state text-muted-foreground" role="status">
            <Spinner aria-hidden="true" aria-label={undefined} className="motion-reduce:animate-none" role={undefined} />
            <span>{t('wallet.checking', locale)}</span>
          </p>
        ) : null}

        {wallet.kind === 'preview' ? (
          <p className="payout-state">
            <AppWindow aria-hidden="true" />
            <span>{problemWords('open-in-browser', locale)}</span>
          </p>
        ) : null}

        {wallet.kind === 'missing' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="payout-state">
              <Unplug aria-hidden="true" />
              <span>{problemWords('wallet-missing', locale)}</span>
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <Button disabled>{t('wallet.connect', locale)}</Button>
              <a className="text-sm underline underline-offset-4" href={VARIAL_SITE} rel="noopener noreferrer" target="_blank">
                {t('wallet.getFreighter', locale)}
              </a>
            </div>
          </div>
        ) : null}

        {wallet.kind === 'ready' || wallet.kind === 'connecting' ? (
          <div className="flex flex-col items-start gap-3">
            {wallet.kind === 'ready' && wallet.problem !== null ? (
              <p className="m-0 text-sm text-destructive" role="alert">
                {problemWords(wallet.problem, locale)}
              </p>
            ) : null}
            <WaitButton busy={busy || wallet.kind === 'connecting'} locale={locale} onClick={props.onConnect} wait={props.connectWait}>
              {t('wallet.connect', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'wrong-network' ? (
          <div className="flex flex-col items-start gap-3">
            <dl className="payout-payer">
              <dt>{t('wallet.address', locale)}</dt>
              <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
            </dl>
            <p className="payout-state" role="alert">
              <TriangleAlert aria-hidden="true" />
              <span>{t('wallet.wrongNetwork', locale)}</span>
            </p>
            <WaitButton busy={busy || wallet.busy} locale={locale} onClick={props.onConnect} variant="outline" wait={props.connectWait}>
              {t('wallet.checkAgain', locale)}
            </WaitButton>
          </div>
        ) : null}

        {wallet.kind === 'connected' ? (
          <>
            <dl className="payout-payer">
              <dt>{t('wallet.address', locale)}</dt>
              <dd title={wallet.address}>{shortAddress(wallet.address)}</dd>
              {/* When the test XLM could not be read there is no figure, so its label is not drawn either. */}
              {balance.kind === 'problem' ? null : (
                <>
                  <dt>{t('wallet.balance', locale)}</dt>
                  <dd className="payout-figure">
                    {balance.kind === 'funded' ? testMoneyWords(balance.testMoney, locale) : null}
                    {balance.kind === 'not-funded' ? testMoneyWords('0', locale) : null}
                    {balance.kind === 'reading' ? (
                      <span className="text-muted-foreground" role="status">
                        {t('wallet.balanceReading', locale)}
                      </span>
                    ) : null}
                  </dd>
                </>
              )}
            </dl>

            <FundingLine locale={locale} outcome={props.fundingOutcome} />

            {balance.kind === 'funded' ? (
              <div>
                <Button disabled={busy} onClick={() => props.onReadBalance(wallet.address)} size="sm" variant="outline">
                  {t('wallet.checkAgain', locale)}
                </Button>
              </div>
            ) : null}

            {balance.kind === 'not-funded' ? (
              <div className="flex flex-col items-start gap-3">
                {props.fundingProblem === null ? null : (
                  <p className="m-0 text-sm text-destructive" role="alert">
                    {problemWords(props.fundingProblem, locale)}
                  </p>
                )}
                <WaitButton busy={busy} locale={locale} onClick={() => props.onGetTestMoney(wallet.address)} wait={props.fundingWait}>
                  {t('wallet.getTestMoney', locale)}
                </WaitButton>
              </div>
            ) : null}

            {balance.kind === 'problem' ? (
              <div className="flex flex-col items-start gap-3">
                <p className="m-0 text-sm text-destructive" role="alert">
                  {problemWords(balance.reason, locale)}
                </p>
                <Button disabled={busy} onClick={() => props.onReadBalance(wallet.address)} variant="outline">
                  {t('wallet.tryAgain', locale)}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function WalletCard(props: {
  readonly locale: Locale;
  /** Told about the wallet each time it changes: its state, its address, whether it has test XLM. */
  readonly onWallet?: (report: WalletReport) => void;
  /** Whether the card's buttons rest because a payment is open elsewhere on the page. */
  readonly locked?: boolean;
  /** Grows each time test XLM may have left the wallet (a payout, or one whose end is not known): the test XLM is then read again, once. */
  readonly readAgain?: number;
}) {
  const { locale, onWallet, locked = false, readAgain = 0 } = props;
  const [wallet, setWallet] = useState<Wallet>({ kind: 'checking' });
  const [balance, setBalance] = useState<Balance>({ kind: 'reading' });
  const [fundingProblem, setFundingProblem] = useState<StellarProblem | null>(null);
  const [fundingOutcome, setFundingOutcome] = useState<FundingOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const connectWait = useWait();
  const fundingWait = useWait();
  const balanceTurn = useRef(0);
  const readSeen = useRef(readAgain);

  // As the page loads, the one wallet call is `freighterStatus()`, and only its `available` is used.
  useEffect(() => {
    if (insideTellopPreview()) {
      setWallet({ kind: 'preview' });
      return undefined;
    }
    let wanted = true;
    void freighterStatus().then((status) => {
      if (wanted) setWallet(status.available ? { kind: 'ready', problem: null } : { kind: 'missing' });
    });
    return () => {
      wanted = false;
    };
  }, []);

  const readBalance = useCallback((address: string, keep: boolean) => {
    balanceTurn.current += 1;
    const turn = balanceTurn.current;
    if (!keep) setBalance({ kind: 'reading' });
    void loadBalances(address).then((answer) => {
      if (turn !== balanceTurn.current) return;
      if (!answer.ok) setBalance({ kind: 'problem', reason: answer.reason });
      else setBalance(answer.state === 'funded' ? { kind: 'funded', testMoney: answer.testMoney } : { kind: 'not-funded' });
    });
  }, []);

  useEffect(() => {
    onWallet?.(walletReport(wallet, balance));
  }, [wallet, balance, onWallet]);

  // When test XLM may have left the wallet, it is read again once; never on a timer.
  useEffect(() => {
    if (readAgain === readSeen.current) return;
    readSeen.current = readAgain;
    if (wallet.kind === 'connected') readBalance(wallet.address, true);
  }, [readAgain, wallet, readBalance]);

  const connect = async () => {
    setWallet(wallet.kind === 'wrong-network' ? { ...wallet, busy: true } : { kind: 'connecting' });
    const answer = await connectWait.run((onStage) => {
      onStage('connecting');
      return connectWallet();
    });
    const next = afterConnect(answer);
    setWallet(next);
    if (next.kind === 'connected') readBalance(next.address, false);
  };

  const getTestMoney = async (address: string) => {
    setFundingProblem(null);
    const answer = await fundingWait.run((onStage) => {
      onStage('funding');
      return fundWithTestMoney(address);
    }, setBusy);
    setFundingProblem(answer.ok ? null : answer.reason);
    if (!answer.ok) return;
    if (answer.state === 'funded') setFundingOutcome({ hash: answer.hash, words: t('wallet.funded', locale) });
    readBalance(address, true);
  };

  return (
    <WalletCardView
      balance={balance}
      busy={busy || locked}
      connectWait={connectWait.wait}
      fundingOutcome={fundingOutcome}
      fundingProblem={fundingProblem}
      fundingWait={fundingWait.wait}
      locale={locale}
      onConnect={() => void connect()}
      onGetTestMoney={(address) => void getTestMoney(address)}
      onReadBalance={(address) => readBalance(address, false)}
      wallet={wallet}
    />
  );
}
