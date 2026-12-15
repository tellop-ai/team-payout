'use client';

import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { CountsLine } from '@/components/ui/counts-line';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';
import { TEAM_MOST } from '../lib/team/limits.js';

import { moneyWords, savedStroops, shortAddress } from './payout-view.ts';
import type { TeamMember } from './payout-view.ts';
import { withAdded, withChanged, withRemoved } from './team-changes.ts';
import type { TeamChange } from './team-changes.ts';
import { TeamForm } from './team-form.tsx';
import { removeMember } from './team-requests.ts';

/**
 * The team list: the people one payout pays, with a way to add a person,
 * change one and remove one.
 *
 * The whole list is one payment step, so every person stays in view: there
 * are no pages and no search, and the list holds `TEAM_MOST` people at most.
 * The list is kept in the app's own records, each person's own. It starts
 * empty.
 *
 * `canChange` is false for someone who may only look (a Viewer): they see no
 * form and no buttons, and an empty list does not ask them to add anyone.
 * `resting` is true while a payment step is open: the list a person is about
 * to sign for must not change under them.
 *
 * Removing asks once more inside the line itself, with its own Remove and
 * Keep. Changing turns that person's line into the form, named for them.
 *
 * It is the upper half of the run sheet: under a row of column heads (the
 * form's own words for the name and the amount), each person is a numbered
 * line on the rail (the stylesheet draws the numbers), and "Pay everyone"
 * below it (`pay-panel.tsx`) ends the sheet with the approval bar and the
 * total. The count beside the title says how full the list is.
 *
 * `TeamListView` draws a state it is handed and knows nothing else, so the
 * checks in `tests/` can draw the list with a form open, with the question
 * about removing, and after each save.
 */

/** What the list did last, for the line that says so. */
export type TeamNews = { readonly kind: 'added' | 'changed' | 'removed'; readonly name: string };

/** Each key is written out rather than built, so Tellop's word checks can see it. */
function newsWords(news: TeamNews, locale: Locale): string {
  switch (news.kind) {
    case 'added':
      return t('team.added', locale, { name: news.name });
    case 'changed':
      return t('team.changed', locale, { name: news.name });
    case 'removed':
      return t('team.removed', locale, { name: news.name });
  }
}

export function TeamListView(props: {
  readonly locale: Locale;
  readonly team: readonly TeamMember[];
  readonly canChange: boolean;
  /** A payment step is open: the list says why it cannot change. */
  readonly resting: boolean;
  /** Whether every control rests: a payment step is open, or a removal is underway. */
  readonly still: boolean;
  /** The id of the person whose line is the form, or `null`. */
  readonly changing: string | null;
  /** The id of the person the list asks about removing, or `null`. */
  readonly asking: string | null;
  readonly news: TeamNews | null;
  /** The message key of a removal the app refused or could not confirm, or `null`. */
  readonly problem: string | null;
  /** A save or a removal starts: what was said about the last one goes. */
  readonly onTry: () => void;
  readonly onAdded: (member: TeamMember) => void;
  readonly onChanged: (member: TeamMember) => void;
  /** Opens the form for the person with this id, or leaves it (`null`). */
  readonly onChange: (id: string | null) => void;
  /** Asks about removing the person with this id, or takes the question back (`null`). */
  readonly onAsk: (id: string | null) => void;
  readonly onRemove: (person: TeamMember) => void;
}) {
  const { locale, team, canChange, resting, still, changing, asking, news, problem } = props;
  return (
    <Card className="payout-team rounded-none pb-0 ring-0 [--card-spacing:--spacing(5)]">
      <CardHeader>
        <h2 className="payout-card-title">{t('team.title', locale)}</h2>
        <CardDescription>{t('team.lead', locale, { most: String(TEAM_MOST) })}</CardDescription>
        <CardAction>
          <CountsLine
            items={[
              { key: 'people', label: t('team.people', locale), value: t('team.count', locale, { count: String(team.length), most: String(TEAM_MOST) }) },
            ]}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!canChange ? <p className="payout-rule-note">{t('team.viewer', locale)}</p> : null}
        {canChange && resting ? <p className="payout-rule-note">{t('team.resting', locale)}</p> : null}

        {canChange && team.length < TEAM_MOST ? (
          <TeamForm locale={locale} onSaved={props.onAdded} onTry={props.onTry} person={null} resting={still} />
        ) : null}
        {canChange && team.length >= TEAM_MOST ? <p className="payout-rule-note">{t('team.full', locale)}</p> : null}

        <div aria-atomic="true" role="status">
          {news === null ? null : <p className="payout-said">{newsWords(news, locale)}</p>}
        </div>
        {problem === null ? null : (
          <p className="m-0 text-sm text-destructive" role="alert">
            {t(problem, locale)}
          </p>
        )}

        {/* Someone who may only look cannot add anyone, so an empty list does not ask them to. */}
        {team.length === 0 && canChange ? <p className="payout-empty">{t('team.empty', locale)}</p> : null}
        {team.length === 0 ? null : (
          <div className="payout-roll">
            <div aria-hidden="true" className="payout-roll-head">
              <span className="payout-roll-who">{t('team.name', locale)}</span>
              <span className="payout-roll-amount">{t('team.amount', locale)}</span>
            </div>
            <ol className="payout-people">
              {team.map((person) => (
                <li className={changing === person.id ? 'payout-person payout-person-open' : 'payout-person'} key={person.id}>
                  {changing === person.id ? (
                    <TeamForm
                      locale={locale}
                      onCancel={() => props.onChange(null)}
                      onSaved={props.onChanged}
                      onTry={props.onTry}
                      person={person}
                      resting={still}
                    />
                  ) : (
                    <>
                      <span className="payout-line-who">
                        <span className="payout-line-name">{person.name}</span>
                        <span className="payout-line-wallet" title={person.walletAddress}>
                          {shortAddress(person.walletAddress)}
                        </span>
                      </span>
                      <span className="payout-line-amount">{moneyWords(savedStroops(person.amountStroops), locale)}</span>
                      {!canChange ? null : asking === person.id ? (
                        <span className="payout-person-ask">
                          <span>{t('team.removeAsk', locale, { name: person.name })}</span>
                          <Button disabled={still} onClick={() => props.onRemove(person)} size="sm" variant="destructive">
                            {t('team.remove', locale)}
                          </Button>
                          <Button disabled={still} onClick={() => props.onAsk(null)} size="sm" variant="outline">
                            {t('team.keep', locale)}
                          </Button>
                        </span>
                      ) : (
                        <span className="payout-person-actions">
                          <Button disabled={still} onClick={() => props.onChange(person.id)} size="sm" variant="outline">
                            {t('team.change', locale)}
                          </Button>
                          <Button disabled={still} onClick={() => props.onAsk(person.id)} size="sm" variant="ghost">
                            {t('team.remove', locale)}
                          </Button>
                        </span>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function TeamList(props: {
  readonly locale: Locale;
  readonly team: readonly TeamMember[];
  readonly canChange: boolean;
  readonly resting: boolean;
  /** Told each confirmed change, to be made on the list as it is at that moment (`team-changes.ts`). */
  readonly onTeam: (change: TeamChange) => void;
}) {
  const { locale, team, canChange, resting } = props;
  const [changing, setChanging] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [news, setNews] = useState<TeamNews | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const forget = () => {
    setNews(null);
    setProblem(null);
  };

  const remove = async (person: TeamMember) => {
    forget();
    setRemoving(true);
    const answer = await removeMember(person.id);
    setRemoving(false);
    setAsking(null);
    if (!answer.ok) {
      setProblem(answer.problem);
      return;
    }
    props.onTeam(withRemoved(person.id));
    setNews({ kind: 'removed', name: person.name });
  };

  return (
    <TeamListView
      asking={asking}
      canChange={canChange}
      changing={changing}
      locale={locale}
      news={news}
      onAdded={(member) => {
        props.onTeam(withAdded(member));
        setNews({ kind: 'added', name: member.name });
      }}
      onAsk={(id) => {
        if (id !== null) forget();
        setAsking(id);
      }}
      onChange={(id) => {
        if (id !== null) {
          forget();
          setAsking(null);
        }
        setChanging(id);
      }}
      onChanged={(member) => {
        props.onTeam(withChanged(member));
        setChanging(null);
        setNews({ kind: 'changed', name: member.name });
      }}
      onRemove={(person) => void remove(person)}
      onTry={forget}
      problem={problem}
      resting={resting}
      still={resting || removing}
      team={team}
    />
  );
}
