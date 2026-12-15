'use client';

import { useEffect, useState } from 'react';

import { CircleAlert, CircleCheck, Hourglass, SearchCheck, TriangleAlert } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription } from '@/components/ui/card';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { insideTellopPreview } from '../lib/stellar/freighter.ts';
import { explorerTxUrl } from '../lib/stellar/network.ts';

import { ApprovalBar } from './approval-bar.tsx';
import { preparePayout, signAndSend } from './pay-flow.ts';
import { PayoutLines } from './payout-lines.tsx';
import {
  AT_REST,
  afterListChange,
  gateWords,
  holdEndsWords,
  holdLeftMs,
  isHeld,
  moneyWords,
  payGate,
  payIsOpen,
  payLines,
  payMayStart,
  shortAddress,
  totalOf,
} from './payout-view.ts';
import type { PayGate, PayLine, PayPhase, TeamMember } from './payout-view.ts';
import { problemWords } from './stellar-problems.ts';
import { WaitButton, useWait } from './wait-button.tsx';
import type { ChangeWait } from './wallet-wait.ts';
import type { WalletReport } from './wallet-state.ts';

/**
 * "Pay everyone": the whole team list in ONE payment step, signed once.
 *
 * The two presses are in `pay-flow.ts`, which reaches Stellar only through
 * `lib/stellar/`:
 *  1. "Pay everyone" asks which receivers' wallets the test network has not
 *     seen. If there are any, the people are named and nothing is built: one
 *     such wallet would stop every payment in the step. Otherwise it builds
 *     the step, and the page shows each payment and the total (`review`).
 *  2. "Sign once and pay" opens Varial for one signature and sends the step.
 *     Then the receipt, with one Stellar Expert link that is drawn only
 *     outside Tellop's preview.
 *
 * Every refusal is shown in the kit's words (`problemWords`), with two
 * exceptions that have words of the page's own, because "try again" would
 * be the wrong advice:
 *  - No verdict came back for a sent step. It may still go through, so a new
 *    step now could pay everyone twice. The notice stays open, and "Pay
 *    everyone" stays away, until the step's own time limit has passed
 *    (`holdLeftMs`). After that the step either paid everyone or nobody, and
 *    the page asks the person to check which before they pay again.
 *  - The network refused the step because the wallet had already made another
 *    payment. That other payment may be an earlier payout from this page, so
 *    the page never says "nobody was paid" here: it asks the person to check.
 *
 * It is the lower half of the run sheet (`team-list.tsx` is the upper half).
 * Its heading stands on the list's rail, and right under it comes the approval
 * bar for the list as it is now: how many payments, one signature, the total.
 * That bar is drawn in every state but the review and the receipt, which draw
 * the same sheet with the step's own lines. So the page always says what the
 * list adds up to, also while a sent step has no verdict and the person
 * compares with their wallet. The bar is under the highlighter only when a
 * payout can start (the gate is `ready` and nothing waits for a check).
 *
 * `PayPanelView` draws a state it is handed and knows nothing else, so the
 * checks in `tests/` can draw every state without a wallet or a network.
 */

/** The Stellar Expert link of a sent step. Drawn only where `allowed`: never inside Tellop's preview, which opens no new window. */
function StepLink({ hash, allowed, locale }: { readonly hash: string | null; readonly allowed: boolean; readonly locale: Locale }) {
  const link = hash === null || !allowed ? null : explorerTxUrl(hash);
  if (link === null) return null;
  return (
    <a className="text-sm underline underline-offset-4" href={link} rel="noopener noreferrer" target="_blank">
      {t('wallet.seeOnExplorer', locale)}
    </a>
  );
}

export function PayPanelView(props: {
  readonly locale: Locale;
  readonly gate: PayGate;
  /** The team list as it is now, one line for each person: what the approval bar counts and adds up at rest. */
  readonly lines: readonly PayLine[];
  readonly phase: PayPhase;
  /** The press underway, or `null`. */
  readonly wait: ChangeWait | null;
  /** Whether a link that leaves the app may be drawn: false inside Tellop's preview. */
  readonly outsideLinks: boolean;
  /**
   * This computer's clock as the page last read it for the step on show, in
   * milliseconds, or 0 when it was not read yet. A sent step with no verdict
   * is held until this passes the end of its hold (`isHeld`): until then its
   * notice cannot be closed, so no new payment can start.
   */
  readonly nowMs: number;
  readonly onPay: () => void;
  readonly onSign: () => void;
  readonly onClose: () => void;
}) {
  const { locale, gate, lines, phase, wait } = props;
  const hint = gateWords(gate, locale);
  const held = isHeld(phase, props.nowMs);
  // The review and the receipt end in a bar of their own, for the step's lines. Every other state shows the list's.
  const listBar = phase.kind !== 'review' && phase.kind !== 'paid';
  const mayStart = phase.kind === 'rest' || phase.kind === 'not-active';
  return (
    <Card
      className="payout-pay gap-0 rounded-none pt-0 ring-0 [--card-spacing:--spacing(5)]"
      data-payout-list={lines.length === 0 ? 'empty' : 'filled'}
      data-payout-phase={phase.kind}
    >
      <div className="payout-join">
        <h2 className="payout-card-title">{t('payout.title', locale)}</h2>
        <CardDescription>{t('payout.lead', locale)}</CardDescription>
      </div>
      <CardContent className="flex flex-col gap-4">
        {listBar ? (
          <ApprovalBar count={lines.length} locale={locale} tone={gate === 'ready' && mayStart ? 'marked' : 'rest'} total={totalOf(lines)} />
        ) : null}

        {phase.kind === 'not-active' ? (
          <div className="payout-notice" role="alert">
            <h3 className="payout-notice-title">
              <TriangleAlert aria-hidden="true" />
              {t('payout.notActiveTitle', locale)}
            </h3>
            <p className="m-0 text-sm">{t('payout.notActiveLead', locale)}</p>
            <ul className="payout-names">
              {phase.people.map((person, place) => (
                <li key={place}>
                  <span className="payout-line-name">{person.name}</span>
                  <span className="payout-line-wallet" title={person.to}>
                    {shortAddress(person.to)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="m-0 text-sm">{t('payout.notActiveHow', locale)}</p>
            <p className="m-0 text-sm text-muted-foreground">{t('payout.notActiveCleared', locale)}</p>
          </div>
        ) : null}

        {phase.kind === 'rest' && phase.problem !== null ? (
          <div className="payout-refusal" role="alert">
            <CircleAlert aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <p className="m-0 text-sm text-destructive">{problemWords(phase.problem, locale)}</p>
              {phase.nobodyPaid ? <p className="m-0 text-sm">{t('payout.nobodyPaid', locale)}</p> : null}
            </div>
          </div>
        ) : null}

        {mayStart && gate === 'preview' ? <p className="m-0">{hint}</p> : null}
        {mayStart && gate !== 'preview' ? (
          <div className="payout-act">
            <WaitButton big busy={gate !== 'ready' || wait !== null} locale={locale} onClick={props.onPay} wait={wait}>
              {t('payout.action', locale)}
            </WaitButton>
            {hint === null ? null : <p className="payout-why">{hint}</p>}
          </div>
        ) : null}

        {phase.kind === 'review' ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h3 className="payout-form-title">{t('payout.reviewTitle', locale)}</h3>
              <p className="m-0 text-sm">{t('payout.reviewLead', locale, { count: String(phase.lines.length) })}</p>
            </div>
            <PayoutLines lines={phase.lines} locale={locale} whole />
            <p className="m-0 text-sm text-muted-foreground">
              {t('payout.feeNote', locale, { amount: moneyWords(phase.feeLimit, locale) })}
            </p>
            {phase.problem === null ? null : (
              <p className="m-0 text-sm text-destructive" role="alert">
                {problemWords(phase.problem, locale)}
              </p>
            )}
            <div className="payout-sign-row">
              <WaitButton big busy={wait !== null} locale={locale} onClick={props.onSign} wait={wait}>
                {t('payout.sign', locale)}
              </WaitButton>
              <Button className="h-10 px-4 text-base" disabled={wait !== null} onClick={props.onClose} variant="outline">
                {t('payout.backToList', locale)}
              </Button>
            </div>
          </div>
        ) : null}

        {phase.kind === 'paid' ? (
          <div className="flex flex-col gap-4" role="status">
            <div className="payout-receipt-head">
              <CircleCheck aria-hidden="true" className="payout-receipt-mark" />
              <div className="flex flex-col gap-1">
                <h3 className="payout-form-title">{t('payout.receiptTitle', locale)}</h3>
                <p className="m-0 text-sm">{t('payout.receiptLead', locale, { count: String(phase.lines.length) })}</p>
              </div>
            </div>
            <PayoutLines lines={phase.lines} locale={locale} tone="paid" />
            <StepLink allowed={props.outsideLinks} hash={phase.hash} locale={locale} />
            <p className="m-0 text-sm text-muted-foreground">{t('payout.receiptNote', locale)}</p>
            <div>
              <Button onClick={props.onClose} variant="outline">
                {t('payout.close', locale)}
              </Button>
            </div>
          </div>
        ) : null}

        {phase.kind === 'may-arrive' && held ? (
          <div className="payout-notice" role="alert">
            <h3 className="payout-notice-title">
              <Hourglass aria-hidden="true" />
              {t('payout.mayArriveTitle', locale)}
            </h3>
            <p className="m-0 text-sm">{problemWords(phase.reason, locale)}</p>
            <p className="m-0 text-sm">{t('payout.mayArriveCheck', locale, { time: holdEndsWords(phase.validUntil, locale) })}</p>
            <p className="m-0 text-sm">{t('payout.lookWallet', locale)}</p>
            <StepLink allowed={props.outsideLinks} hash={phase.hash} locale={locale} />
            <div>
              <Button disabled variant="outline">
                {t('payout.close', locale)}
              </Button>
            </div>
          </div>
        ) : null}

        {phase.kind === 'check-first' || (phase.kind === 'may-arrive' && !held) ? (
          <div className="payout-notice" role="alert">
            <h3 className="payout-notice-title">
              <SearchCheck aria-hidden="true" />
              {t('payout.settledTitle', locale)}
            </h3>
            <p className="m-0 text-sm">
              {phase.kind === 'check-first' ? t('payout.checkFirstLead', locale) : t('payout.settledLead', locale)}
            </p>
            <p className="m-0 text-sm">{t('payout.lookWallet', locale)}</p>
            {phase.kind === 'may-arrive' ? <StepLink allowed={props.outsideLinks} hash={phase.hash} locale={locale} /> : null}
            <p className="m-0 text-sm">{t('payout.payAgainOnly', locale)}</p>
            <div>
              <Button onClick={props.onClose} variant="outline">
                {t('payout.close', locale)}
              </Button>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function PayPanel(props: {
  readonly locale: Locale;
  readonly team: readonly TeamMember[];
  readonly wallet: WalletReport;
  /** False for someone who may only look: they cannot keep a list, so nobody is theirs to pay. */
  readonly canList: boolean;
  /** Told whether a payment is open: the team list and the wallet rest while it is. */
  readonly onOpen: (open: boolean) => void;
  /** Test XLM may have left the wallet: the wallet card reads it again, once. */
  readonly onMoneyMoved: () => void;
}) {
  const { locale, team, wallet, onOpen } = props;
  const [phase, setPhase] = useState<PayPhase>(AT_REST);
  /** This computer's clock as last read for a held step, with the step it was read for. */
  const [reading, setReading] = useState<{ readonly of: PayPhase; readonly ms: number } | null>(null);
  const { wait, run } = useWait();
  const open = wait !== null || payIsOpen(phase);
  // A reading made for an earlier step says nothing about this one: 0 keeps a step held.
  const nowMs = reading !== null && reading.of === phase ? reading.ms : 0;

  useEffect(() => {
    onOpen(open);
  }, [open, onOpen]);

  // A sent step with no verdict is held until it can no longer go through. When that time should have come, the clock
  // is read once: `isHeld` then lets the step go, or (the timer was early) the wait starts again for what is left.
  // Nothing is asked of the network.
  useEffect(() => {
    if (phase.kind !== 'may-arrive' || !isHeld(phase, nowMs)) return undefined;
    const timer = setTimeout(() => setReading({ of: phase, ms: Date.now() }), holdLeftMs(phase.validUntil, Date.now()));
    return () => clearTimeout(timer);
  }, [phase, reading, nowMs]);

  // A notice about the list as it was does not outlive a change to the list.
  useEffect(() => {
    setPhase(afterListChange);
  }, [team]);

  const pay = async () => {
    if (wait !== null || wallet.kind !== 'connected' || !payMayStart(phase)) return;
    const from = wallet.address;
    setPhase(AT_REST);
    setPhase(await run((onStage) => preparePayout(from, payLines(team), { onStage })));
  };

  const sign = async () => {
    if (wait !== null || phase.kind !== 'review') return;
    const review = phase;
    setPhase({ ...review, problem: null });
    const next = await run((onStage) => signAndSend(review, { onStage }));
    setPhase(next);
    if (next.kind === 'paid' || next.kind === 'check-first') props.onMoneyMoved();
  };

  const close = () => {
    if (wait !== null || isHeld(phase, nowMs)) return;
    // After a step whose end the page does not know, the wallet's test XLM shows what happened.
    if (phase.kind === 'may-arrive' || phase.kind === 'check-first') props.onMoneyMoved();
    setPhase(AT_REST);
  };

  return (
    <PayPanelView
      gate={payGate(team.length, wallet, props.canList)}
      lines={payLines(team)}
      locale={locale}
      onClose={close}
      onPay={() => void pay()}
      onSign={() => void sign()}
      outsideLinks={!insideTellopPreview()}
      nowMs={nowMs}
      phase={phase}
      wait={wait}
    />
  );
}
