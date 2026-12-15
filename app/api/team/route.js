import { DataError } from '../../../lib/data/index.js';
import { currentPerson } from '../../../lib/data/person.js';
import { addTeamMemberFor, changeTeamMemberFor, listTeamFor, removeTeamMemberFor } from '../../../lib/data/team.js';

/**
 * The team list, read and changed.
 *
 * Whose list: always the person using the app, `currentPerson()`, as the host
 * names them. Nothing the request carries can name another person, and there
 * is no address that answers everyone's list.
 *
 * **A change is read only from a body sent as `application/json`** (`AGENTS.md`
 * rule 3): anything else is refused with 415 before it is read. No answer
 * carries `Access-Control-Allow-Origin`, and `OPTIONS` answers no preflight.
 *
 * Refusals travel as message KEYS (`{ problem }`), never as sentences: the page
 * shows their words with `t(problem, locale)`.
 *
 *  - `GET` answers `{ team }`: each person as `{ id, name, walletAddress, amountStroops }`.
 *  - `POST { name, walletAddress, amountStroops }` adds a person and answers `{ member }` (201).
 *  - `PUT { id, name, walletAddress, amountStroops }` changes one and answers `{ member }`.
 *  - `DELETE { id }` removes one and answers `{ removed }`.
 *
 * `amountStroops` is whole stroops in digits, the way `lib/data/team.js` keeps
 * an amount: the page reads what a person typed with `readAmount` and sends
 * `stroops.toString()`.
 */
export const dynamic = 'force-dynamic';

/**
 * @param {unknown} body
 * @param {number} status
 */
function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/** @param {unknown} error */
function refusal(error) {
  if (error instanceof DataError) return json({ problem: error.messageKey }, error.messageKey === 'error.saveUnconfirmed' ? 503 : 400);
  return json({ problem: 'error.saveFailed' }, 500);
}

/** @param {Request} request */
function sentAsJson(request) {
  return request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

/**
 * The sent values, or `null` when the body is not one JSON object.
 *
 * @param {Request} request
 * @returns {Promise<Record<string, unknown> | null>}
 */
async function sentValues(request) {
  try {
    const sent = await request.json();
    return sent !== null && typeof sent === 'object' && !Array.isArray(sent) ? sent : null;
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    return json({ team: await listTeamFor((await currentPerson()).id) });
  } catch (error) {
    return refusal(error);
  }
}

/** @param {Request} request */
export async function POST(request) {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  const sent = await sentValues(request);
  if (sent === null) return json({ problem: 'error.saveRefused' }, 400);
  try {
    return json({ member: await addTeamMemberFor((await currentPerson()).id, sent) }, 201);
  } catch (error) {
    return refusal(error);
  }
}

/** @param {Request} request */
export async function PUT(request) {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  const sent = await sentValues(request);
  if (sent === null) return json({ problem: 'error.saveRefused' }, 400);
  try {
    return json({ member: await changeTeamMemberFor((await currentPerson()).id, sent.id, sent) });
  } catch (error) {
    return refusal(error);
  }
}

/** @param {Request} request */
export async function DELETE(request) {
  if (!sentAsJson(request)) return json({ problem: 'error.saveRefused' }, 415);
  const sent = await sentValues(request);
  if (sent === null) return json({ problem: 'error.notFound' }, 400);
  try {
    return json({ removed: await removeTeamMemberFor((await currentPerson()).id, sent.id) });
  } catch (error) {
    return refusal(error);
  }
}

/**
 * No cross-origin preflight is answered. Same-origin requests never send one,
 * so this costs the app nothing and closes the door explicitly.
 */
export function OPTIONS() {
  return new Response(null, { status: 405, headers: { allow: 'GET, POST, PUT, DELETE' } });
}
