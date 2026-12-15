'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';

import type { Locale } from '../lib/i18n/index.js';

import { PayPanel } from './pay-panel.tsx';
import type { TeamMember } from './payout-view.ts';
import { TeamList } from './team-list.tsx';
import { WalletCard } from './wallet-card.tsx';
import type { WalletReport } from './wallet-state.ts';

/**
 * The working part of the page. The team list and "Pay everyone" are one run
 * sheet, joined edge to edge: the people, then the approval bar and the
 * button. The wallet card sits in a side column on a wide screen and under the
 * sheet on a narrow one, with whatever the page hands in as `children` under
 * it ("How it works").
 *
 * It holds the three things those pieces share and nothing else: the list as
 * it is now (it starts as the server read it), what the wallet card found,
 * and whether a payment is open. While one is open, the list and the wallet
 * rest, so what the person signs is what they read.
 */
export function PayoutDesk(props: {
  readonly locale: Locale;
  /** The person's team list as the server read it when the page was drawn. */
  readonly team: readonly TeamMember[];
  /** False for someone who may only look. */
  readonly canChange: boolean;
  /** Drawn under the wallet card, as the server drew it. */
  readonly children?: ReactNode;
}) {
  const { locale, canChange } = props;
  const [team, setTeam] = useState<readonly TeamMember[]>(props.team);
  const [wallet, setWallet] = useState<WalletReport>({ kind: 'checking' });
  const [payOpen, setPayOpen] = useState(false);
  const [moneyMoved, setMoneyMoved] = useState(0);

  return (
    <div className="payout-desk">
      <div className="payout-sheet">
        <TeamList canChange={canChange} locale={locale} onTeam={setTeam} resting={payOpen} team={team} />
        <PayPanel
          canList={canChange}
          locale={locale}
          onMoneyMoved={() => setMoneyMoved((count) => count + 1)}
          onOpen={setPayOpen}
          team={team}
          wallet={wallet}
        />
      </div>
      <div className="payout-side">
        <WalletCard locale={locale} locked={payOpen} onWallet={setWallet} readAgain={moneyMoved} />
        {props.children}
      </div>
    </div>
  );
}
