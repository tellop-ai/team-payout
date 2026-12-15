'use client';

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

import type { Locale } from '../lib/i18n/index.js';

import { waitView, watchChanges } from './wallet-wait.ts';
import type { ChangeWait } from './wallet-wait.ts';

/**
 * A button whose work takes a while: connecting the wallet, getting test XLM,
 * building a payment step, signing it in Varial, sending it. Taken out of the
 * kit's wallet card, so the wallet card and "Pay everyone" wait the same way.
 * The one thing added is `big`, a larger size for the page's main act.
 */

/**
 * One button's wait (`wallet-wait.ts`): followed while the button is on the
 * page, and ended however its work ends.
 */
export function useWait() {
  const [wait, setWait] = useState<ChangeWait | null>(null);
  const [watch] = useState(() => watchChanges(setWait));
  useEffect(() => {
    watch.start();
    return watch.stop;
  }, [watch]);
  return { wait, run: watch.run };
}

/**
 * The button: its own words at rest; while it works, a working mark and its
 * busy words instead, and under it the lines about Varial. Those sit in a
 * status area that is always there, so a screen reader hears each line once
 * as it arrives. Where the button shares a row with another button
 * (`.payout-sign-row`), the stylesheet moves those lines under the whole row.
 */
export function WaitButton(props: {
  readonly wait: ChangeWait | null;
  readonly locale: Locale;
  /** Whether the button rests, as it does while anything on the page is underway. */
  readonly busy: boolean;
  readonly variant?: 'outline';
  /** A larger button, for the one main act of a view ("Pay everyone", "Sign once and pay"). */
  readonly big?: boolean;
  readonly onClick?: () => void;
  readonly children: ReactNode;
}) {
  const view = waitView(props.wait, props.locale);
  return (
    <div className="payout-wait">
      <Button className={props.big ? 'h-10 px-5 text-base' : undefined} disabled={props.busy} onClick={props.onClick} variant={props.variant}>
        {view.working ? (
          <Spinner
            aria-hidden="true"
            aria-label={undefined}
            className="motion-reduce:animate-none"
            data-icon="inline-start"
            role={undefined}
          />
        ) : null}
        {view.step ?? props.children}
      </Button>
      <div aria-atomic="false" className="payout-wait-lines" role="status">
        {view.lines.map((line) => (
          <p className="m-0 mt-2 text-sm text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
