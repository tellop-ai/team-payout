/**
 * The team list on the page after the app confirmed a save or a removal.
 *
 * Each takes the list as it is at that moment, not as it was when the request
 * started. Two requests can be underway at once (a person being added while
 * another is changed or removed), and the later answer must not undo the
 * earlier one on the page: "Pay everyone" pays the list the page shows.
 *
 * Pure: the list on the page (`team-list.tsx`) and the checks in `tests/`
 * call the same code.
 */

import type { TeamMember } from './payout-view.ts';

/** A change to the list on the page, made from the list as it is now. */
export type TeamChange = (team: readonly TeamMember[]) => readonly TeamMember[];

/** A new person goes to the end: the list keeps the order people were added in. */
export function withAdded(member: TeamMember): TeamChange {
  return (team) => [...team, member];
}

/** A changed person keeps their place. */
export function withChanged(member: TeamMember): TeamChange {
  return (team) => team.map((other) => (other.id === member.id ? member : other));
}

export function withRemoved(id: string): TeamChange {
  return (team) => team.filter((other) => other.id !== id);
}
