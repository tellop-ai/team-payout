import type { Locale } from '../lib/i18n/index.js';

import { ApprovalBar } from './approval-bar.tsx';
import type { BarTone } from './approval-bar.tsx';
import { moneyWords, shortAddress, totalOf } from './payout-view.ts';
import type { PayLine } from './payout-view.ts';

/**
 * The payments of one payout, written as a run sheet: a numbered line for each
 * person on one rail, and the rail ends in the approval bar (the count of
 * payments, the one signature, the total). The example, the review before
 * signing and the receipt all draw this, so they read the same. The line
 * numbers are drawn by the stylesheet.
 *
 * It keeps no state and asks nothing: a server page may draw it too.
 *
 * `whole` writes each wallet address out in full. The review before signing
 * sets it: that is where a person checks who is paid, and a shortened address
 * hides most of what there is to check. A whole address gets the full width
 * of its line, under the name and the amount (`.payout-line-whole`), so it
 * breaks as little as it can. Elsewhere the address is shortened, with the
 * whole one a hover away.
 *
 * `tone` is the bar's (`approval-bar.tsx`): the highlighter unless told
 * otherwise, ink for the receipt.
 */
export function PayoutLines(props: {
  readonly lines: readonly PayLine[];
  readonly locale: Locale;
  readonly whole?: boolean;
  readonly tone?: BarTone;
}) {
  const { lines, locale, whole = false, tone = 'marked' } = props;
  return (
    <div className="payout-slip">
      <ol className="payout-lines">
        {lines.map((line, place) => (
          <li className={whole ? 'payout-line payout-line-whole' : 'payout-line'} key={place}>
            <span className="payout-line-who">
              <span className="payout-line-name">{line.name}</span>
              {line.to === null ? null : whole ? (
                <span className="payout-line-wallet payout-line-wallet-whole">{line.to}</span>
              ) : (
                <span className="payout-line-wallet" title={line.to}>
                  {shortAddress(line.to)}
                </span>
              )}
            </span>
            <span className="payout-line-amount">{moneyWords(line.stroops, locale)}</span>
          </li>
        ))}
      </ol>
      <ApprovalBar count={lines.length} locale={locale} tone={tone} total={totalOf(lines)} />
    </div>
  );
}
