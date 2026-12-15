import { ArrowRight } from 'lucide-react';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import { moneyWords } from './payout-view.ts';

/**
 * The approval bar: the foot of every run sheet, and what this app shows about
 * Stellar in one shape. However many payments the lines above it hold, they
 * travel under ONE signature: "Payments 3, Signature 1", and the total.
 *
 * The example, the team list at rest, the review before signing and the
 * receipt all end in this bar, so they read as the same sheet.
 *
 * It keeps no state and asks nothing: a server page may draw it too. Its
 * figures are the ones it is handed, never worked out here.
 *
 * `tone` follows what is true of the sheet above it:
 *  - `rest`: it cannot be paid yet (nobody on the list, no wallet, another
 *    network, no test XLM): a plain grey band;
 *  - `marked`: it can be signed, or it is the example: the highlighter;
 *  - `paid`: the receipt: ink.
 * A bar that counts nobody is marked `data-blank`: its figures are drawn in
 * grey, so it reads as a line of the sheet that is not filled in yet, not as a
 * result.
 * The colours of each tone are in `globals.css` (`.payout-bar`).
 */
export type BarTone = 'rest' | 'marked' | 'paid';

/** One signature approves a whole payment step, however many payments it holds. */
const SIGNATURES = '1';

export function ApprovalBar(props: {
  /** How many payments the sheet above holds. */
  readonly count: number;
  /** What those payments add up to. */
  readonly total: bigint;
  readonly locale: Locale;
  readonly tone: BarTone;
}) {
  const { count, total, locale, tone } = props;
  return (
    <dl className="payout-bar" data-tone={tone} data-blank={count === 0 ? 'true' : undefined}>
      <div className="payout-bar-cell">
        <dt>{t('payout.barPayments', locale)}</dt>
        <dd>
          {String(count)}
          <ArrowRight aria-hidden="true" className="payout-bar-arrow" />
        </dd>
      </div>
      <div className="payout-bar-cell">
        <dt>{t('payout.barSignature', locale)}</dt>
        <dd>{SIGNATURES}</dd>
      </div>
      <div className="payout-bar-cell payout-bar-total">
        <dt>{t('payout.total', locale)}</dt>
        <dd>{moneyWords(total, locale)}</dd>
      </div>
    </dl>
  );
}
