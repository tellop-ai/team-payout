/**
 * What `counts-line.jsx` takes, for screens written in TypeScript.
 *
 * The kit's pieces are JavaScript, and TypeScript works out a JavaScript
 * piece's properties from the way it takes them apart, so it believes
 * `className` is required. This file says what the piece really takes: a
 * `dl`'s own properties and the counts to show, each already worked out and
 * with its label in the app's words. It describes the piece and changes
 * nothing in it.
 */

import type { ComponentProps, JSX, ReactNode } from 'react';

export type CountsLineItem = {
  /** Tells two counts apart when their labels could be the same. */
  readonly key?: string;
  readonly label: string;
  readonly value: ReactNode;
};

export declare function CountsLine(
  props: ComponentProps<'dl'> & { readonly items?: readonly CountsLineItem[] },
): JSX.Element;
