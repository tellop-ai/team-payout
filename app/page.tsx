import { FlaskConical } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { SignInWithTellop, SignOutOfTellop } from '@/components/ui/tellop-sign-in';

import { BACK_TO_OWNER, currentPerson } from '../lib/data/person.js';
import { listTeamFor } from '../lib/data/team.js';
import { getLocale, t } from '../lib/i18n/index.js';
import { TEAM_MOST } from '../lib/team/limits.js';

import { ExamplePayout } from './example-payout.tsx';
import { PayoutDesk } from './payout-desk.tsx';

/**
 * The first page: Team Payout. A person keeps a team list and pays everyone
 * on it with one signature, on Stellar's test network.
 *
 * `data-tellop-app-marker` is what Tellop looks for to know that the page
 * really drew. Keep it on the outermost element of the first page.
 *
 * From top to bottom: a slim masthead (the name, the test-network badge and,
 * for a visitor online, Tellop's sign-in or sign-out); the claim beside an
 * example run sheet that needs no network; then the working part
 * (`payout-desk.tsx`), with "How it works" in its side column. The first
 * thing a person sees is this page in Tellop's preview with no wallet, so
 * everything above the working part reads whole without one.
 *
 * As it is drawn, the server reads who is using the app and that person's own
 * team list, and saves nothing. It asks nothing of the test network: every
 * Stellar call waits in the browser for a press. This app has no contract.
 */
export const dynamic = 'force-dynamic';

/**
 * The tagline, with the words the highlighter marks set apart. The marked
 * words are `payout.claimMarked` and must be written exactly as they stand in
 * `app.tagline`. When the tagline does not hold them, nothing is marked.
 */
function claimParts(whole: string, marked: string) {
  const at = marked === '' ? -1 : whole.indexOf(marked);
  if (at < 0) return { before: whole, marked: '', after: '' };
  return { before: whole.slice(0, at), marked, after: whole.slice(at + marked.length) };
}

export default async function Page() {
  const locale = getLocale();
  const person = await currentPerson();
  const team = await listTeamFor(person.id);
  const most = String(TEAM_MOST);
  const claim = claimParts(t('app.tagline', locale), t('payout.claimMarked', locale));

  return (
    <main className="payout-page" data-tellop-app-marker="ok">
      <div className="payout-shell">
        {person.preview ? (
          <p className="payout-looking">
            {t('team.lookingAs', locale)}{' '}
            <a className="underline underline-offset-4" href={BACK_TO_OWNER}>
              {t('team.backToOwner', locale)}
            </a>
          </p>
        ) : null}

        <header className="payout-mast">
          <h1 className="payout-name">{t('app.title', locale)}</h1>
          <div className="payout-mast-side">
            <Badge className="rounded-sm" variant="outline">{t('stellar.testNetwork', locale)}</Badge>
            {person.signedIn === false ? <SignInWithTellop locale={locale} size="sm" variant="outline" /> : null}
            {person.signedIn === true ? <SignOutOfTellop locale={locale} size="sm" /> : null}
          </div>
        </header>

        <div className="payout-hero">
          <div className="payout-pitch">
            <p className="payout-claim">
              {claim.before}
              {claim.marked === '' ? null : <mark>{claim.marked}</mark>}
              {claim.after}
            </p>
            <p className="payout-lede">{t('payout.introStellar', locale)}</p>
            <p className="payout-test-money">
              <FlaskConical aria-hidden="true" />
              <span>{t('stellar.testMoneyApp', locale)}</span>
            </p>
          </div>
          <ExamplePayout locale={locale} />
        </div>

        <PayoutDesk canChange={person.role !== 'viewer'} locale={locale} team={team}>
          <section aria-labelledby="payout-how-title" className="payout-how">
            <h2 id="payout-how-title">{t('payout.howTitle', locale)}</h2>
            <p className="payout-how-lead">{t('payout.intro', locale)}</p>
            <ol className="payout-steps">
              <li>{t('payout.howList', locale, { most })}</li>
              <li>{t('payout.howWallet', locale)}</li>
              <li>{t('payout.howCheck', locale)}</li>
              <li>{t('payout.howSign', locale)}</li>
            </ol>
          </section>
        </PayoutDesk>
      </div>
    </main>
  );
}
