import { Badge } from '@/components/ui/badge';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { STROOPS_PER_UNIT } from '../lib/stellar/network.ts';

import { PayoutLines } from './payout-lines.tsx';
import type { PayLine } from './payout-view.ts';

/**
 * An example payout, shown to everyone: a run sheet with three made-up people,
 * their amounts, and the approval bar that counts three payments under one
 * signature. It is the first thing a person sees beside the claim.
 *
 * It needs no wallet and no network, so it reads the same in Tellop's preview,
 * in a browser without Varial and after the test network was cleared. It
 * shows no wallet address: a made-up address in the real list would make a
 * real payment fail, so the example stays words and the team list starts
 * empty. The names are words like any others (`payout.exampleName1`...).
 */

/** The example's amounts, in tenths of a test XLM: 120, 85.5 and 40. */
const EXAMPLE_TENTHS = Object.freeze([1200, 855, 400]);

function exampleLines(locale: Locale): PayLine[] {
  const names = [t('payout.exampleName1', locale), t('payout.exampleName2', locale), t('payout.exampleName3', locale)];
  return names.map((name, place) => ({
    name,
    to: null,
    stroops: (BigInt(EXAMPLE_TENTHS[place]) * STROOPS_PER_UNIT) / BigInt(10),
  }));
}

export function ExamplePayout({ locale }: { readonly locale: Locale }) {
  const lines = exampleLines(locale);
  return (
    <section aria-labelledby="payout-example-title" className="payout-example">
      <div className="payout-example-head">
        <h2 id="payout-example-title">{t('payout.exampleTitle', locale)}</h2>
        <Badge className="rounded-sm" variant="secondary">{t('payout.exampleBadge', locale)}</Badge>
      </div>
      <PayoutLines lines={lines} locale={locale} />
      <p className="payout-example-note">{t('payout.exampleNote', locale)}</p>
    </section>
  );
}
