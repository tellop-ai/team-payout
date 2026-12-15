/**
 * The team list's limits, in one place.
 *
 * The page, the records (`lib/data/team.js`) and the payment
 * (`lib/stellar/team-payout.ts`) all read them from here, so they cannot
 * disagree. Nothing here imports anything: a page in the browser may read it.
 *
 * The words `team.full` and `error.stellarInvalidPaymentCount` in
 * `lib/i18n/locales/` say the first number too. Change them together
 * (`tests/team-records.test.mjs` holds the words to the number).
 */

/**
 * The most people the list holds, and so the most payments in one payment
 * step. Stellar itself takes up to 100 in one step.
 */
export const TEAM_MOST = 20;

/** The longest name of a person in the list, in characters. */
export const NAME_MOST = 60;
