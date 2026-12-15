/**
 * What `tellop-sign-in.jsx` takes, for screens written in TypeScript.
 *
 * Each piece is one button in a form that Tellop answers. It takes the
 * button's look and the language of its words, and nothing else: where it is
 * sent and what it says are Tellop's. This file describes the pieces and
 * changes nothing in them.
 */

import type { JSX } from 'react';

import type { ButtonSize, ButtonVariant } from './button';

type SignInProps = {
  readonly locale?: string;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly className?: string;
};

export declare function SignInWithTellop(props: SignInProps): JSX.Element;
export declare function SignOutOfTellop(props: SignInProps): JSX.Element;
