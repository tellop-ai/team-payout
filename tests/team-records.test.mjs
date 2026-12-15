/**
 * The team list (`lib/data/team.js`) and its address (`app/api/team/route.js`),
 * checked against a throwaway store.
 *
 * What is held here:
 *
 *  - The list starts empty: the app ships no example people, because a made-up
 *    wallet address would make the first payment fail.
 *  - A person is a name, a wallet address and an amount. Each is checked when
 *    it is saved, on the edge and one past it: a name of 1 to 60 characters, a
 *    real Stellar wallet address, an amount above zero kept as whole stroops.
 *  - The list holds 20 people at most, the most one payment step here pays.
 *  - Every read, change and removal is for one owner's own list. Another
 *    person's list cannot be read, changed or emptied by naming them.
 *  - The address takes a change only as JSON, and acts for the person the
 *    host names.
 *
 * `APP_DATA_FILE` points the app at a temporary folder, removed afterwards.
 * Nothing here reaches the network.
 */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';

const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'team-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { DataError, closeStorage } = await import('../lib/data/index.js');
const { addTeamMemberFor, changeTeamMemberFor, listTeamFor, removeTeamMemberFor } = await import('../lib/data/team.js');
const { MESSAGES } = await import('../lib/i18n/index.js');
const { MAX_STROOPS } = await import('../lib/stellar/network.ts');
const { NAME_MOST, TEAM_MOST } = await import('../lib/team/limits.js');
const teamRoute = await import('../app/api/team/route.js');
const { testAccount } = await import('./fixtures/stellar/fake-network.mjs');

after(async () => {
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

/** Real wallet addresses, made from fixed bytes at run time. */
const ADA = testAccount(101).publicKey();
const DENIZ = testAccount(102).publicKey();

/** 12.5 test XLM, in stroops, the way the list keeps an amount. */
const TWELVE_AND_A_HALF = '125000000';

const ada = Object.freeze({ name: 'Ada', walletAddress: ADA, amountStroops: TWELVE_AND_A_HALF });

/** A list of its own for each check, so no check depends on another. */
let lists = 0;
function freshOwner() {
  lists += 1;
  return `p_${String(lists).padStart(22, '0')}`;
}

/** Asserts that `action` is refused with exactly `messageKey`. */
async function assertRefused(action, messageKey, note) {
  await assert.rejects(action, (error) => error instanceof DataError && error.messageKey === messageKey, note ?? messageKey);
}

/** The time a person was added, one second later for each `place`. */
const addedAt = (place) => () => new Date(Date.UTC(2026, 0, 1, 9, 0, place));

/* ------------------------------------------------------------------------ */
/* The list                                                                 */
/* ------------------------------------------------------------------------ */

test('the list starts empty: the app ships no example people', async () => {
  assert.deepEqual(await listTeamFor('owner'), []);
  assert.deepEqual(await listTeamFor(freshOwner()), []);
});

test('a person is kept as a name, a wallet address and an amount, in the order added', async () => {
  const owner = freshOwner();
  const first = await addTeamMemberFor(owner, { name: '  Ada  ', walletAddress: ` ${ADA} `, amountStroops: TWELVE_AND_A_HALF }, { now: addedAt(1) });
  const second = await addTeamMemberFor(owner, { name: 'Deniz Öztürk', walletAddress: DENIZ, amountStroops: '1' }, { now: addedAt(2) });

  // Spaces around a typed name or address are not kept.
  assert.deepEqual(first, { id: first.id, name: 'Ada', walletAddress: ADA, amountStroops: TWELVE_AND_A_HALF });
  assert.match(first.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(await listTeamFor(owner), [first, second]);
  // The amount is whole stroops in digits, so the page counts it exactly.
  assert.equal(BigInt(first.amountStroops) + BigInt(second.amountStroops), 125_000_001n);
});

test('the same wallet may be in the list twice: each person is one line of the payout', async () => {
  const owner = freshOwner();
  await addTeamMemberFor(owner, ada, { now: addedAt(1) });
  await addTeamMemberFor(owner, { ...ada, name: 'Ada, bonus' }, { now: addedAt(2) });
  assert.deepEqual((await listTeamFor(owner)).map((member) => member.name), ['Ada', 'Ada, bonus']);
});

test('a name has 1 to 60 characters: an empty one and one of 61 are refused', async () => {
  const owner = freshOwner();
  for (const name of ['', '   ', undefined, null, 7]) {
    await assertRefused(() => addTeamMemberFor(owner, { ...ada, name }), 'team.nameMissing', String(name));
  }
  await assertRefused(() => addTeamMemberFor(owner, { ...ada, name: 'ş'.repeat(NAME_MOST + 1) }), 'team.nameTooLong');
  assert.deepEqual(await listTeamFor(owner), []);

  const shortest = await addTeamMemberFor(owner, { ...ada, name: 'A' }, { now: addedAt(1) });
  const longest = await addTeamMemberFor(owner, { ...ada, name: 'ş'.repeat(NAME_MOST) }, { now: addedAt(2) });
  assert.equal(shortest.name, 'A');
  assert.equal([...longest.name].length, NAME_MOST);
});

test('only a real Stellar wallet address is kept', async () => {
  const owner = freshOwner();
  const wrong = [
    ADA.toLowerCase(),
    `${ADA}A`,
    ADA.slice(0, -1),
    // The right shape, with one character changed: its check digits no longer fit.
    `${ADA.slice(0, -1)}${ADA.endsWith('A') ? 'B' : 'A'}`,
    // A contract's address is not a wallet.
    'CAEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQTD2L',
    '',
    undefined,
  ];
  for (const walletAddress of wrong) {
    await assertRefused(() => addTeamMemberFor(owner, { ...ada, walletAddress }), 'error.stellarInvalidAddress', String(walletAddress));
  }
  assert.deepEqual(await listTeamFor(owner), []);
});

test('an amount is whole stroops above zero, up to the most the network can count', async () => {
  const owner = freshOwner();
  const most = MAX_STROOPS.toString();
  const wrong = ['0', '-1', '01', '1.5', '12,5', '1e3', ' 5', '', (MAX_STROOPS + 1n).toString(), '1'.repeat(20), 5, 5n, undefined, null];
  for (const amountStroops of wrong) {
    await assertRefused(() => addTeamMemberFor(owner, { ...ada, amountStroops }), 'error.stellarInvalidAmount', String(amountStroops));
  }
  assert.deepEqual(await listTeamFor(owner), []);

  const smallest = await addTeamMemberFor(owner, { ...ada, amountStroops: '1' }, { now: addedAt(1) });
  const largest = await addTeamMemberFor(owner, { ...ada, amountStroops: most }, { now: addedAt(2) });
  assert.equal(smallest.amountStroops, '1');
  assert.equal(largest.amountStroops, most);
  assert.deepEqual((await listTeamFor(owner)).map((member) => member.amountStroops), ['1', most]);
});

test('the list holds 20 people: the 20th is added, the 21st is refused, and removing one makes room', async () => {
  const owner = freshOwner();
  for (let place = 1; place < TEAM_MOST; place += 1) {
    await addTeamMemberFor(owner, { ...ada, name: `Person ${place}` }, { now: addedAt(place) });
  }
  assert.equal((await listTeamFor(owner)).length, TEAM_MOST - 1);

  const last = await addTeamMemberFor(owner, { ...ada, name: `Person ${TEAM_MOST}` }, { now: addedAt(TEAM_MOST) });
  assert.equal((await listTeamFor(owner)).length, TEAM_MOST);

  await assertRefused(() => addTeamMemberFor(owner, { ...ada, name: 'One too many' }), 'team.full');
  assert.equal((await listTeamFor(owner)).length, TEAM_MOST);

  // Another owner's list is counted on its own.
  await addTeamMemberFor(freshOwner(), ada);

  assert.equal(await removeTeamMemberFor(owner, last.id), true);
  await addTeamMemberFor(owner, { ...ada, name: 'Room again' }, { now: addedAt(TEAM_MOST + 1) });
  assert.equal((await listTeamFor(owner)).at(-1).name, 'Room again');
});

test('a change writes the name, the address and the amount again, and keeps the person’s place', async () => {
  const owner = freshOwner();
  const first = await addTeamMemberFor(owner, ada, { now: addedAt(1) });
  const second = await addTeamMemberFor(owner, { ...ada, name: 'Mert' }, { now: addedAt(2) });

  const changed = await changeTeamMemberFor(owner, first.id, { name: 'Ada Yıldız', walletAddress: DENIZ, amountStroops: '300000000' });
  assert.deepEqual(changed, { id: first.id, name: 'Ada Yıldız', walletAddress: DENIZ, amountStroops: '300000000' });
  assert.deepEqual(await listTeamFor(owner), [changed, second]);

  // A change is checked like a new person, and a refused one changes nothing.
  await assertRefused(() => changeTeamMemberFor(owner, first.id, { ...ada, name: '' }), 'team.nameMissing');
  await assertRefused(() => changeTeamMemberFor(owner, first.id, { ...ada, walletAddress: 'G' }), 'error.stellarInvalidAddress');
  await assertRefused(() => changeTeamMemberFor(owner, first.id, { ...ada, amountStroops: '0' }), 'error.stellarInvalidAmount');
  assert.deepEqual(await listTeamFor(owner), [changed, second]);
});

test('a person who is not in the list cannot be changed or removed', async () => {
  const owner = freshOwner();
  const kept = await addTeamMemberFor(owner, ada);
  const nobody = '00000000-0000-4000-8000-000000000000';
  for (const id of [nobody, 'not-an-id', '', undefined, 7]) {
    await assertRefused(() => changeTeamMemberFor(owner, id, ada), 'error.notFound', String(id));
  }
  assert.equal(await removeTeamMemberFor(owner, nobody), false);
  await assertRefused(() => removeTeamMemberFor(owner, 'not-an-id'), 'error.notFound');
  assert.deepEqual(await listTeamFor(owner), [kept]);
});

test('a list is one owner’s own: nobody else can read, change or remove its people', async () => {
  const mine = freshOwner();
  const theirs = freshOwner();
  const kept = await addTeamMemberFor(theirs, ada);

  assert.deepEqual(await listTeamFor(mine), []);
  await assertRefused(() => changeTeamMemberFor(mine, kept.id, { ...ada, walletAddress: DENIZ }), 'error.notFound');
  assert.equal(await removeTeamMemberFor(mine, kept.id), false);
  assert.deepEqual(await listTeamFor(theirs), [kept]);

  for (const owner of ['', '   ', undefined, null]) {
    await assertRefused(() => listTeamFor(owner), 'error.ownerMissing', String(owner));
    await assertRefused(() => addTeamMemberFor(owner, ada), 'error.ownerMissing', String(owner));
    await assertRefused(() => removeTeamMemberFor(owner, kept.id), 'error.ownerMissing', String(owner));
  }
});

/* ------------------------------------------------------------------------ */
/* The address                                                              */
/* ------------------------------------------------------------------------ */

const PERSON = Symbol.for('tellop.person');

/** Calls the address as the page does: a JSON body, or none for a read. */
function call(method, body) {
  return teamRoute[method](new Request('http://app.invalid/api/team',
    body === undefined ? {} : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
}

test('the address adds, changes, lists and removes for the person the host names, never one the request names', async () => {
  const member = Object.freeze({ id: freshOwner(), name: null, role: 'member' });
  const other = freshOwner();
  const theirs = await addTeamMemberFor(other, ada);
  globalThis[PERSON] = async () => member;
  try {
    const added = await call('POST', { ...ada, owner: other, ownerId: other });
    assert.equal(added.status, 201);
    const { member: mine } = await added.json();
    assert.deepEqual(mine, { id: mine.id, ...ada });
    assert.deepEqual(await listTeamFor(member.id), [mine]);
    assert.deepEqual(await listTeamFor(other), [theirs]);

    const changed = await call('PUT', { id: mine.id, name: 'Ada Y.', walletAddress: DENIZ, amountStroops: '7' });
    assert.equal(changed.status, 200);
    assert.deepEqual(await changed.json(), { member: { id: mine.id, name: 'Ada Y.', walletAddress: DENIZ, amountStroops: '7' } });

    const read = await call('GET');
    assert.equal(read.status, 200);
    assert.deepEqual((await read.json()).team.map((each) => each.name), ['Ada Y.']);

    // Another person's line, named by its id: not found, and left as it was.
    const reached = await call('PUT', { ...ada, id: theirs.id, name: 'Changed by a stranger' });
    assert.equal(reached.status, 400);
    assert.deepEqual(await reached.json(), { problem: 'error.notFound' });
    assert.deepEqual(await (await call('DELETE', { id: theirs.id })).json(), { removed: false });
    assert.deepEqual(await listTeamFor(other), [theirs]);

    assert.deepEqual(await (await call('DELETE', { id: mine.id })).json(), { removed: true });
    assert.deepEqual(await listTeamFor(member.id), []);
  } finally {
    delete globalThis[PERSON];
  }
  // With no host, the one person is the app's owner.
  const own = await call('POST', ada);
  const { member: owners } = await own.json();
  assert.deepEqual(await listTeamFor('owner'), [owners]);
  assert.equal(await removeTeamMemberFor('owner', owners.id), true);
});

test('the address answers a refusal as a message key, and saves nothing', async () => {
  const cases = [
    [{ ...ada, name: '' }, 'team.nameMissing'],
    [{ ...ada, name: 'x'.repeat(NAME_MOST + 1) }, 'team.nameTooLong'],
    [{ ...ada, walletAddress: 'somewhere' }, 'error.stellarInvalidAddress'],
    [{ ...ada, amountStroops: '12.5' }, 'error.stellarInvalidAmount'],
    [['a', 'list'], 'error.saveRefused'],
    ['just words', 'error.saveRefused'],
  ];
  for (const [body, problem] of cases) {
    const answer = await call('POST', body);
    assert.equal(answer.status, 400, problem);
    assert.deepEqual(await answer.json(), { problem });
  }
  assert.deepEqual(await listTeamFor('owner'), []);
});

test('a change sent as anything but JSON is refused before it is read, and nothing is saved or removed', async () => {
  // A page on another website can send plain text or a form here without asking first; never JSON.
  const send = (method, type, body) => teamRoute[method](new Request('http://app.invalid/api/team', {
    method, ...(type === null ? { body: new TextEncoder().encode(JSON.stringify(body)) } // bytes carry no type of their own
      : { headers: { 'content-type': type }, body: JSON.stringify(body) }) }));
  for (const type of [null, 'text/plain', 'text/plain;charset=UTF-8', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx']) {
    const saved = await send('POST', type, ada);
    assert.equal(saved.status, 415, String(type));
    assert.deepEqual(await saved.json(), { problem: 'error.saveRefused' });
  }
  assert.deepEqual(await listTeamFor('owner'), []);

  const kept = await send('POST', 'Application/JSON; charset=utf-8', ada);
  assert.equal(kept.status, 201);
  const { member } = await kept.json();
  assert.equal((await send('PUT', 'text/plain', { ...ada, id: member.id, name: 'Changed from elsewhere' })).status, 415);
  assert.equal((await send('DELETE', 'text/plain', { id: member.id })).status, 415);
  assert.deepEqual(await listTeamFor('owner'), [member]);
  assert.deepEqual(await (await send('DELETE', 'application/json', { id: member.id })).json(), { removed: true });
});

test('no answer opens the address to another website', async () => {
  const answers = [await call('GET'), await call('POST', ada), teamRoute.OPTIONS()];
  for (const answer of answers) assert.equal(answer.headers.get('access-control-allow-origin'), null);
  assert.equal(answers[2].status, 405);
  const { member } = await answers[1].json();
  await removeTeamMemberFor('owner', member.id);
});

/* ------------------------------------------------------------------------ */
/* The words                                                                */
/* ------------------------------------------------------------------------ */

test('every refusal of the list has words in English and in Turkish, and they name the limits', () => {
  const keys = ['team.nameMissing', 'team.nameTooLong', 'team.full', 'error.stellarInvalidAddress', 'error.stellarInvalidAmount', 'error.notFound'];
  for (const locale of ['en', 'tr']) {
    for (const key of keys) {
      assert.equal(typeof MESSAGES[locale][key], 'string', `${locale} has no words for ${key}`);
      assert.ok(MESSAGES[locale][key].trim().length > 0, `${locale} ${key}`);
    }
    assert.match(MESSAGES[locale]['team.full'], new RegExp(`\\b${TEAM_MOST}\\b`), `${locale} team.full`);
    assert.match(MESSAGES[locale]['team.nameTooLong'], new RegExp(`\\b${NAME_MOST}\\b`), `${locale} team.nameTooLong`);
  }
});
