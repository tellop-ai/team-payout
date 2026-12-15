'use client';

import { useId, useState } from 'react';
import type { FormEvent } from 'react';

import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

import { t } from '../lib/i18n/index.js';
import type { Locale } from '../lib/i18n/index.js';

import type { TeamMember } from './payout-view.ts';
import { saveMember } from './team-requests.ts';
import { NO_PROBLEMS, readTyped, startingText } from './team-typed.ts';
import type { TypedProblems, TypedText } from './team-typed.ts';

/**
 * The form for one person of the team list: a name, a wallet address and an
 * amount of test XLM. With no `person` it adds one; with a `person` it changes
 * that one, says whose line it is by their saved name, and saves to that
 * person only.
 *
 * What is typed is checked first (`readTyped` in `team-typed.ts`, the same
 * checks the records make), then sent. A save counts only when the app
 * confirms it: until then the person's words stay in the form. The form keeps
 * its own draft and forgets it when it leaves the page.
 *
 * Its save button is a quiet one: the page keeps its filled button for the
 * next real act (connect, get test XLM, pay, sign).
 *
 * `TeamFormView` draws the fields it is handed and knows nothing else, so the
 * checks in `tests/` can draw every state of the form.
 */

export function TeamFormView(props: {
  readonly locale: Locale;
  /** Sets this form's fields apart from another form's on the same page. */
  readonly ids: string;
  /** The person to change, or `null` to add a new one. */
  readonly person: TeamMember | null;
  readonly text: TypedText;
  readonly problems: TypedProblems;
  /** The words for a save that the app refused or could not confirm, or `null`. */
  readonly saveProblem: string | null;
  readonly saving: boolean;
  /** Whether every control rests: a payment is open, or a save is underway. */
  readonly still: boolean;
  readonly onText: (text: TypedText) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  /** Leaves the form without saving. Only a form that changes a person has this. */
  readonly onCancel?: () => void;
}) {
  const { locale, ids, person, text, problems, still } = props;
  // Each problem and the wallet's hint are tied to their field, so a screen reader says them with it. A wallet
  // address that cannot be used shows its problem in the hint's place: the problem says the hint's facts again.
  const nameProblem = problems.name === null ? undefined : `${ids}-name-problem`;
  const amountProblem = problems.amount === null ? undefined : `${ids}-amount-problem`;
  const walletHint = `${ids}-wallet-hint`;
  const walletProblem = problems.wallet === null ? undefined : `${ids}-wallet-problem`;
  return (
    <form className="payout-form" noValidate onSubmit={props.onSubmit}>
      <h3 className="payout-form-title">
        {person === null ? t('team.addTitle', locale) : t('team.changeTitle', locale, { name: person.name })}
      </h3>
      <div className="payout-form-fields">
        <Field data-invalid={problems.name !== null}>
          <FieldLabel htmlFor={`${ids}-name`}>{t('team.name', locale)}</FieldLabel>
          <Input
            aria-describedby={nameProblem}
            aria-invalid={problems.name !== null}
            autoComplete="off"
            className="bg-card"
            disabled={still}
            id={`${ids}-name`}
            onChange={(event) => props.onText({ ...text, name: event.target.value })}
            value={text.name}
          />
          {problems.name === null ? null : <FieldError id={nameProblem}>{problems.name}</FieldError>}
        </Field>
        <Field data-invalid={problems.amount !== null}>
          <FieldLabel htmlFor={`${ids}-amount`}>{t('team.amount', locale)}</FieldLabel>
          <Input
            aria-describedby={amountProblem}
            aria-invalid={problems.amount !== null}
            autoComplete="off"
            className="bg-card"
            disabled={still}
            id={`${ids}-amount`}
            inputMode="decimal"
            onChange={(event) => props.onText({ ...text, amount: event.target.value })}
            value={text.amount}
          />
          {problems.amount === null ? null : <FieldError id={amountProblem}>{problems.amount}</FieldError>}
        </Field>
        <Field className="payout-form-wide" data-invalid={problems.wallet !== null}>
          <FieldLabel htmlFor={`${ids}-wallet`}>{t('team.wallet', locale)}</FieldLabel>
          <Input
            aria-describedby={walletProblem ?? walletHint}
            aria-invalid={problems.wallet !== null}
            autoCapitalize="characters"
            autoComplete="off"
            className="bg-card"
            disabled={still}
            id={`${ids}-wallet`}
            onChange={(event) => props.onText({ ...text, wallet: event.target.value })}
            spellCheck={false}
            value={text.wallet}
          />
          {problems.wallet === null ? (
            <FieldDescription id={walletHint}>{t('team.walletHint', locale)}</FieldDescription>
          ) : (
            <FieldError id={walletProblem}>{problems.wallet}</FieldError>
          )}
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button className="border-foreground bg-card" disabled={still} type="submit" variant="outline">
          {props.saving ? t('team.saving', locale) : person === null ? t('team.add', locale) : t('team.save', locale)}
        </Button>
        {props.onCancel === undefined ? null : (
          <Button disabled={still} onClick={props.onCancel} type="button" variant="outline">
            {t('team.cancel', locale)}
          </Button>
        )}
      </div>
      {props.saveProblem === null ? null : (
        <p className="m-0 text-sm text-destructive" role="alert">
          {props.saveProblem}
        </p>
      )}
    </form>
  );
}

export function TeamForm(props: {
  readonly locale: Locale;
  /** The person to change, or `null` to add a new one. */
  readonly person: TeamMember | null;
  /** Whether the form rests: a payment is open, or another save is underway. */
  readonly resting: boolean;
  /** A try starts: the list clears what it said about an earlier save. */
  readonly onTry: () => void;
  readonly onSaved: (member: TeamMember) => void;
  /** Leaves the form without saving. Only a form that changes a person has this. */
  readonly onCancel?: () => void;
}) {
  const { locale, person, resting } = props;
  const ids = useId();
  const [text, setText] = useState<TypedText>(() => startingText(person, locale));
  const [problems, setProblems] = useState<TypedProblems>(NO_PROBLEMS);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const still = resting || saving;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (still) return;
    props.onTry();
    const reading = readTyped(text, locale);
    setProblems(reading.ok ? NO_PROBLEMS : reading.problems);
    setSaveProblem(null);
    if (!reading.ok) return;
    setSaving(true);
    const answer = await saveMember(person?.id ?? null, reading.member);
    setSaving(false);
    if (!answer.ok) {
      setSaveProblem(t(answer.problem, locale));
      return;
    }
    if (person === null) setText(startingText(null, locale));
    props.onSaved(answer.member);
  };

  return (
    <TeamFormView
      ids={ids}
      locale={locale}
      onCancel={props.onCancel}
      onSubmit={(event) => void submit(event)}
      onText={setText}
      person={person}
      problems={problems}
      saveProblem={saveProblem}
      saving={saving}
      still={still}
      text={text}
    />
  );
}
