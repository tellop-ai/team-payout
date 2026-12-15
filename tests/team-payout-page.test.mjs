/**
 * Team Payout's page, checked: what it decides, what it draws and what its
 * two presses do.
 *
 * Three kinds of check, all on the real code and the real locale files:
 *
 *  1. The decisions (`app/payout-view.ts`, `app/wallet-state.ts`,
 *     `app/amount-text.ts`, `app/team-typed.ts`, `app/team-changes.ts`): when
 *     "Pay everyone" rests and why, what is known after a sent step got no
 *     confirmation and how long it is held, how a typed amount becomes money
 *     in English and in Turkish, what the form refuses.
 *  2. The screens, drawn by React itself on the server: the first page as a
 *     person first meets it (no wallet, an empty list), with people on the
 *     list, for someone who may only look and for a visitor online; the team
 *     list with a form open, with the question about removing and after each
 *     save; every state of the wallet card; every state of "Pay everyone".
 *     Each is drawn in English and in Turkish.
 *  3. The two presses (`app/pay-flow.ts`) against the kit's stand-in for the
 *     test network, and the page's requests to the app's own team address
 *     (`app/team-requests.ts`) against the real address code and a throwaway
 *     store.
 *
 * The `.tsx` and `.jsx` files are turned into plain JavaScript here with
 * Next's own compiler, as `tests/chart.test.mjs` does. Nothing reaches the
 * network, and nothing is written outside the system's temporary folder.
 *
 * The page takes the project's language from `getLocale()`. Here it draws in
 * a language this file pins, English and then Turkish, never the one in
 * `lib/i18n/language.json`: Tellop writes "tr" there for a person who reads
 * Turkish, and `tests/i18n.test.mjs` rewrites that file for a moment while
 * the other test files run beside it.
 */

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ENDPOINTS,
  captureConsole,
  horizonAccount,
  horizonNotFound,
  horizonTransaction,
  horizonTransactionFailed,
  installFakeNetwork,
  readBack,
  signAs,
  testAccount,
} from './fixtures/stellar/fake-network.mjs';

const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const swc = require('next/dist/build/swc/index.js');
await swc.loadBindings();

/** The project's language as `lib/i18n/index.js` reads it, in this file only: `inLanguage` sets it; English otherwise. */
const PINNED_LANGUAGE = `data:text/javascript,${encodeURIComponent(
  `export { readWords } from ${JSON.stringify(new URL('../lib/i18n/language.node.js', import.meta.url).href)};
   export function readLanguage() { return JSON.stringify({ language: globalThis.teamPayoutTestLanguage ?? 'en' }); }`,
)}`;

/** Runs `work` with the project's language pinned to `locale`. */
async function inLanguage(locale, work) {
  globalThis.teamPayoutTestLanguage = locale;
  try {
    return await work();
  } finally {
    delete globalThis.teamPayoutTestLanguage;
  }
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#project-language') return { url: PINNED_LANGUAGE, shortCircuit: true };
    // `@/` is the app's own folder; the kit's pieces are `.jsx`, its plain modules `.js`.
    if (specifier.startsWith('@/')) {
      for (const ending of ['.jsx', '.js', '/index.js']) {
        const candidate = new URL(`${specifier.slice(2)}${ending}`, root);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    const typed = url.endsWith('.tsx');
    if (!typed && !url.endsWith('.jsx')) return nextLoad(url, context);
    const { code } = swc.transformSync(readFileSync(fileURLToPath(url), 'utf8'), {
      filename: fileURLToPath(url),
      jsc: {
        parser: typed ? { syntax: 'typescript', tsx: true } : { syntax: 'ecmascript', jsx: true },
        transform: { react: { runtime: 'automatic' } },
        target: 'es2022',
      },
      module: { type: 'es6' },
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});

/** A store of this file's own, in the system's temporary folder, removed afterwards. */
const projectRoot = path.join(import.meta.dirname, '..');
const scratch = mkdtempSync(path.join(os.tmpdir(), 'team-page-checks-'));
const startedIn = process.cwd();
process.chdir(projectRoot);
process.env.APP_DATA_FILE = path.join(scratch, 'app.db');

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { closeStorage } = await import('../lib/data/index.js');
const { addTeamMemberFor, listTeamFor } = await import('../lib/data/team.js');
const { MESSAGES, getLocale, t } = await import('../lib/i18n/index.js');
const { formatTime } = await import('../lib/format.js');
const { MAX_STROOPS, STELLAR_PROBLEMS, explorerTxUrl } = await import('../lib/stellar/network.ts');
const { NAME_MOST, TEAM_MOST } = await import('../lib/team/limits.js');
const teamRoute = await import('../app/api/team/route.js');
const { amountProblemWords, readAmount } = await import('../app/amount-text.ts');
const { preparePayout, signAndSend } = await import('../app/pay-flow.ts');
const view = await import('../app/payout-view.ts');
const { problemWords } = await import('../app/stellar-problems.ts');
const { withAdded, withChanged, withRemoved } = await import('../app/team-changes.ts');
const { removeMember, saveMember } = await import('../app/team-requests.ts');
const { NO_PROBLEMS, readTyped, startingText } = await import('../app/team-typed.ts');
const { afterConnect, walletReport } = await import('../app/wallet-state.ts');
const { default: Page } = await import('../app/page.tsx');
const { PayPanelView } = await import('../app/pay-panel.tsx');
const { TeamFormView } = await import('../app/team-form.tsx');
const { TeamList, TeamListView } = await import('../app/team-list.tsx');
const { WalletCardView } = await import('../app/wallet-card.tsx');

const PERSON = Symbol.for('tellop.person');

after(async () => {
  delete globalThis[PERSON];
  await closeStorage();
  process.chdir(startedIn);
  rmSync(scratch, { recursive: true, force: true });
});

const LANGUAGES = ['en', 'tr'];

/** Wallets made from fixed bytes at run time: the payer and three receivers. */
const PAYER = testAccount(201);
const ADA = testAccount(202).publicKey();
const DENIZ = testAccount(203).publicKey();
const CAN = testAccount(204).publicKey();
const ME = PAYER.publicKey();

/** 12.5, 40 and 0.0000001 test XLM, in stroops written in digits, the way the list keeps an amount. */
const TEAM = Object.freeze([
  Object.freeze({ id: 'a', name: 'Ada', walletAddress: ADA, amountStroops: '125000000' }),
  Object.freeze({ id: 'b', name: 'Deniz', walletAddress: DENIZ, amountStroops: '400000000' }),
  Object.freeze({ id: 'c', name: 'Can', walletAddress: CAN, amountStroops: '1' }),
]);
const LINES = view.payLines(TEAM);
const HASH = 'ab'.repeat(32);
/** A step's time limit, in seconds since 1970: any fixed moment will do. */
const VALID_UNTIL = 1_800_000_000;
/** A built step as the page holds it while the person reads it. */
const REVIEW = Object.freeze({ kind: 'review', from: ME, lines: LINES, feeLimit: BigInt(30000), validUntil: VALID_UNTIL, xdr: 'unused', problem: null });
const CONNECTED = Object.freeze({ kind: 'connected', address: ME, testMoney: 'some' });
const NOTHING = () => {};

/** Draws `element` with the network and the console watched: neither may be touched. */
function draw(element) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return renderToString(element);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
    assert.deepEqual(network.requests, [], 'the network was asked something');
  }
}

/** HTML text with its tags and entities taken out, for looking for words. */
function text(html) {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** Message keys that reached the page as they are, because no word was found for them. */
function bareKeys(html) {
  return Object.keys(MESSAGES.en).filter((key) => text(html).includes(key));
}

/** Every `<button>` and `<input>` on the page is the kit's (it carries `data-slot`). */
function plainControls(html) {
  return [...html.matchAll(/<(?:button|input|select|textarea)\b[^>]*>/g)].map((match) => match[0]).filter((tag) => !/data-slot=/.test(tag));
}

/** The opening tag of each kit button whose words are `words`. */
function buttons(html, words) {
  return [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs)].filter((match) => text(match[1]).trim() === words).map((match) => match[0]);
}

/** Every approval bar on the page: its tone, and each label with its figure. */
function bars(html) {
  return [...html.matchAll(/<dl class="payout-bar" data-tone="([a-z]+)"(?: data-blank="true")?>(.*?)<\/dl>/gs)].map((match) => ({
    tone: match[1],
    cells: [...match[2].matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/gs)].map((cell) => [text(cell[1]).trim(), text(cell[2]).trim()]),
  }));
}

/** How many of the page's approval bars are drawn as a line that is not filled in yet. */
function blankBars(html) {
  return [...html.matchAll(/<dl class="payout-bar"[^>]*\sdata-blank="true"/g)].length;
}

function isResting(buttonHtml) {
  return /\sdisabled(?:=""|\s|>)/.test(buttonHtml.slice(0, buttonHtml.indexOf('>') + 1));
}

/** Holds a drawn screen to the rules every screen keeps. */
function assertTidy(html, label) {
  assert.deepEqual(bareKeys(html), [], `${label}: a message key reached the page`);
  assert.deepEqual(plainControls(html), [], `${label}: a control that is not the kit's`);
}

function payPanel(locale, props) {
  return draw(
    createElement(PayPanelView, { locale, gate: 'ready', lines: LINES, phase: view.AT_REST, wait: null, outsideLinks: true, nowMs: 0, onPay: NOTHING, onSign: NOTHING, onClose: NOTHING, ...props }),
  );
}

function walletCard(locale, props) {
  return draw(
    createElement(WalletCardView, {
      locale,
      wallet: { kind: 'checking' },
      balance: { kind: 'reading' },
      fundingProblem: null,
      fundingOutcome: null,
      busy: false,
      connectWait: null,
      fundingWait: null,
      onConnect: NOTHING,
      onGetTestMoney: NOTHING,
      onReadBalance: NOTHING,
      ...props,
    }),
  );
}

/* ------------------------------------------------------------------------ */
/* The decisions                                                            */
/* ------------------------------------------------------------------------ */

test('the pinned language is the one the page reads, whatever language.json holds', async () => {
  assert.equal(getLocale(), 'en');
  assert.equal(await inLanguage('tr', () => getLocale()), 'tr');
  assert.equal(getLocale(), 'en');
});

test('"Pay everyone" rests until there is someone to pay, at most 20 people, and a wallet with test XLM', () => {
  const payGate = (count, wallet) => view.payGate(count, wallet, true);
  // The number of people, on each edge and one past it.
  assert.equal(payGate(0, CONNECTED), 'no-people');
  assert.equal(payGate(1, CONNECTED), 'ready');
  assert.equal(payGate(TEAM_MOST, CONNECTED), 'ready');
  assert.equal(payGate(TEAM_MOST + 1, CONNECTED), 'too-many');
  // The wallet, state by state. No Varial at all is not the same as "not connected": there is nothing to connect yet.
  assert.equal(payGate(3, { kind: 'checking' }), 'looking');
  assert.equal(payGate(3, { kind: 'missing' }), 'no-varial');
  assert.equal(payGate(3, { kind: 'not-connected' }), 'no-wallet');
  assert.equal(payGate(3, { kind: 'wrong-network' }), 'wrong-network');
  assert.equal(payGate(3, { ...CONNECTED, testMoney: 'reading' }), 'looking');
  assert.equal(payGate(3, { ...CONNECTED, testMoney: 'none' }), 'no-test-money');
  // The test network could not be asked about the test XLM: the press may still try, and says what it finds.
  assert.equal(payGate(3, { ...CONNECTED, testMoney: 'unknown' }), 'ready');
  // Inside Tellop's preview nothing else matters: no wallet can run there.
  assert.equal(payGate(0, { kind: 'preview' }), 'preview');
  assert.equal(payGate(3, { kind: 'preview' }), 'preview');
  // Someone who may only look has no list of their own: "add a person" would be advice they cannot follow.
  assert.equal(view.payGate(0, CONNECTED, false), 'no-list');
  assert.equal(view.payGate(0, { kind: 'not-connected' }, false), 'no-list');
  assert.equal(view.payGate(0, { kind: 'preview' }, false), 'preview');
  // The owner looking as a Viewer still sees their own people: then the wallet decides, as for anyone.
  assert.equal(view.payGate(2, CONNECTED, false), 'ready');
});

test('every reason to rest has its own line in both languages, and a ready or looking button has none', () => {
  for (const locale of LANGUAGES) {
    const gates = ['preview', 'no-people', 'no-list', 'too-many', 'no-varial', 'no-wallet', 'wrong-network', 'no-test-money'];
    const lines = gates.map((gate) => view.gateWords(gate, locale));
    for (const line of lines) assert.ok(typeof line === 'string' && line.length > 20, String(line));
    assert.equal(new Set(lines).size, lines.length, 'two reasons share one line');
    assert.equal(view.gateWords('preview', locale), problemWords('open-in-browser', locale));
    assert.equal(view.gateWords('too-many', locale), problemWords('invalid-payment-count', locale));
    // With no Varial the line says to add it, as the wallet card does: it never points at a Connect button that rests.
    assert.equal(view.gateWords('no-varial', locale), problemWords('wallet-missing', locale));
    assert.ok(!view.gateWords('no-varial', locale).includes(t('wallet.connect', locale)));
    // Someone who cannot keep a list is not told to add a person.
    assert.notEqual(view.gateWords('no-list', locale), view.gateWords('no-people', locale));
    assert.equal(view.gateWords('ready', locale), null);
    assert.equal(view.gateWords('looking', locale), null);
  }
  assert.notEqual(view.gateWords('no-wallet', 'tr'), view.gateWords('no-wallet', 'en'));
});

test('after a sent step: only a clear refusal says that nobody was paid', () => {
  const ends = Object.fromEntries(STELLAR_PROBLEMS.map((reason) => [reason, view.afterSend(reason)]));
  assert.equal(ends['destination-not-funded'], 'name-receivers');
  // No verdict came back, so the step may still go through: never "nobody was paid".
  for (const reason of ['still-pending', 'unreachable', 'unexpected-answer']) assert.equal(ends[reason], 'may-arrive', reason);
  // The wallet had already paid something else. That may be an earlier payout from this page: never "nobody was paid".
  assert.equal(ends['out-of-date'], 'check-first');
  for (const reason of ['not-enough-test-money', 'below-minimum', 'expired', 'fee-too-low', 'rejected', 'bad-signature', 'busy']) {
    assert.equal(ends[reason], 'nobody-paid', reason);
  }
  assert.equal(Object.values(ends).filter((end) => end === 'may-arrive').length, 3);
  assert.equal(Object.values(ends).filter((end) => end === 'name-receivers').length, 1);
  assert.equal(Object.values(ends).filter((end) => end === 'check-first').length, 1);
});

test('a sent step with no verdict is held until it can no longer go through, and a minute more', () => {
  const validUntil = VALID_UNTIL;
  const ends = validUntil + view.HOLD_MARGIN_SECONDS;
  assert.equal(view.HOLD_MARGIN_SECONDS, 60);
  assert.equal(view.holdEnds(validUntil), ends);
  // One second before the end, on it, and after it.
  assert.equal(view.holdLeftMs(validUntil, (ends - 1) * 1000), 1000);
  assert.equal(view.holdLeftMs(validUntil, ends * 1000), 0);
  assert.equal(view.holdLeftMs(validUntil, (ends + 1) * 1000), 0);
  // The step's own limit is not the end: this computer's clock and the network's may differ a little.
  assert.equal(view.holdLeftMs(validUntil, validUntil * 1000), view.HOLD_MARGIN_SECONDS * 1000);
  // Just sent, with all of its five minutes left.
  assert.equal(view.holdLeftMs(validUntil, (validUntil - 300) * 1000), 360_000);
  // A clock that jumped far back never gives a wait that a browser's timer would cut short to nothing.
  assert.equal(view.holdLeftMs(validUntil, 0), 2_147_483_647);
  // The time of day the page shows is that end, written the reader's way.
  for (const locale of LANGUAGES) assert.equal(view.holdEndsWords(validUntil, locale), formatTime(new Date(ends * 1000), locale));

  // A step is held from the moment it is shown (the clock not read yet is 0) until the clock reads the end or later.
  const step = { kind: 'may-arrive', reason: 'still-pending', hash: HASH, validUntil };
  assert.equal(view.isHeld(step, 0), true);
  assert.equal(view.isHeld(step, validUntil * 1000), true, 'the step\'s own limit is not yet the end');
  assert.equal(view.isHeld(step, ends * 1000 - 1), true);
  assert.equal(view.isHeld(step, ends * 1000), false);
  assert.equal(view.isHeld(step, ends * 1000 + 1), false);
  for (const phase of [view.AT_REST, REVIEW, { kind: 'check-first' }]) assert.equal(view.isHeld(phase, 0), false, phase.kind);
});

test('a new payout can start only when nothing is open and nothing waits to be checked', () => {
  const mayArrive = { kind: 'may-arrive', reason: 'still-pending', hash: HASH, validUntil: VALID_UNTIL };
  const notActive = { kind: 'not-active', people: [LINES[0]] };
  assert.equal(view.payMayStart(view.AT_REST), true);
  assert.equal(view.payMayStart(notActive), true);
  for (const phase of [REVIEW, mayArrive, { kind: 'check-first' }, { kind: 'paid', lines: LINES, hash: HASH }]) {
    assert.equal(view.payMayStart(phase), false, phase.kind);
  }
  // Only a built step that waits for its signature holds the list and the wallet still.
  assert.equal(view.payIsOpen(REVIEW), true);
  for (const phase of [view.AT_REST, notActive, mayArrive, { kind: 'check-first' }]) assert.equal(view.payIsOpen(phase), false, phase.kind);
  // A change to the list takes away the notice that named people on the list as it was, and nothing else.
  assert.equal(view.afterListChange(notActive), view.AT_REST);
  for (const phase of [view.AT_REST, REVIEW, mayArrive, { kind: 'check-first' }]) assert.equal(view.afterListChange(phase), phase, phase.kind);
});

test('a saved amount goes back into the form as the reader would type it, and reads back the same', () => {
  // 1.125 is the trap: with a point, a Turkish reader's form would take it for a thousand and refuse it.
  const amounts = ['1', '125000000', '11250000', '10000000000', '9223372036854775807'];
  for (const locale of LANGUAGES) {
    for (const digits of amounts) {
      const typed = view.amountAsTyped(BigInt(digits), locale);
      const reading = readAmount(typed, locale);
      assert.equal(reading.ok, true, `${locale} ${typed}`);
      assert.equal(reading.stroops, BigInt(digits), `${locale} ${typed}`);
    }
  }
  assert.equal(view.amountAsTyped(BigInt(11250000), 'en'), '1.125');
  assert.equal(view.amountAsTyped(BigInt(11250000), 'tr'), '1,125');
  assert.equal(view.amountAsTyped(BigInt('10000000000'), 'tr'), '1000');
});

test('a typed amount becomes money the way its reader meant it, and anything else is refused', () => {
  const ONE = BigInt(10_000_000);
  // What reads the same for an English and a Turkish reader.
  const same = [
    ['1', ONE],
    [' 12 ', BigInt(12) * ONE],
    ['007', BigInt(7) * ONE],
    ['1000', BigInt(1000) * ONE],
    ['0.5', ONE / BigInt(2)],
    ['0,5', ONE / BigInt(2)],
    ['12.5', BigInt(125_000_000)],
    ['12,5', BigInt(125_000_000)],
    ['0.125', BigInt(1_250_000)],
    ['0,125', BigInt(1_250_000)],
    ['12.', BigInt(12) * ONE],
    // Seven digits after the mark is the smallest part there is.
    ['0.0000001', BigInt(1)],
    ['0,0000001', BigInt(1)],
    // The largest amount the network can count.
    ['922337203685.4775807', MAX_STROOPS],
    ['922337203685,4775807', MAX_STROOPS],
  ];
  const refused = [
    ['', 'empty'],
    ['   ', 'empty'],
    ['0', 'not-positive'],
    ['0.0', 'not-positive'],
    ['0,0000000', 'not-positive'],
    ['-5', 'not-positive'],
    ['−5', 'not-positive'],
    // One digit more than the smallest part: never rounded behind the person's back.
    ['0.00000001', 'too-many-decimals'],
    ['1,12345678', 'too-many-decimals'],
    // One of the smallest parts more than the network can count, and a digit more than it has.
    ['922337203685.4775808', 'too-large'],
    ['922337203686', 'too-large'],
    ['1000000000000', 'too-large'],
    ['1e3', 'not-a-number'],
    ['12 5', 'not-a-number'],
    ['1.000.000', 'not-a-number'],
    ['1,000.50', 'not-a-number'],
    ['abc', 'not-a-number'],
    ['١٢', 'not-a-number'],
    ['.5', 'not-a-number'],
  ];
  for (const locale of LANGUAGES) {
    for (const [typed, stroops] of same) {
      const reading = readAmount(typed, locale);
      assert.equal(reading.ok, true, `${locale} "${typed}"`);
      assert.equal(reading.stroops, stroops, `${locale} "${typed}"`);
    }
    for (const [typed, problem] of refused) {
      assert.deepEqual(readAmount(typed, locale), { ok: false, problem }, `${locale} "${typed}"`);
      assert.ok(amountProblemWords(problem, locale).length > 10, problem);
    }
  }
  // The trap: a thousand written with the other reader's mark. It is refused, never saved as 1 test XLM.
  assert.deepEqual(readAmount('1.000', 'tr'), { ok: false, problem: 'thousands' });
  assert.deepEqual(readAmount('25.000', 'tr'), { ok: false, problem: 'thousands' });
  assert.deepEqual(readAmount('1,000', 'en'), { ok: false, problem: 'thousands' });
  // With the reader's own mark the same digits are an ordinary amount: one, with three decimals.
  assert.equal(readAmount('1,000', 'tr').stroops, ONE);
  assert.equal(readAmount('1.000', 'en').stroops, ONE);
  assert.equal(readAmount('1,125', 'tr').stroops, BigInt(11_250_000));
  assert.equal(readAmount('1.125', 'en').stroops, BigInt(11_250_000));
  // Two or four digits after the other mark cannot be thousands, so they read as decimals.
  assert.equal(readAmount('1.00', 'tr').stroops, ONE);
  assert.equal(readAmount('1.0000', 'tr').stroops, ONE);
  assert.equal(readAmount('1,25', 'en').stroops, BigInt(12_500_000));
  // "0.125" is under one, so it cannot be a thousand either.
  assert.equal(readAmount('0.125', 'tr').stroops, BigInt(1_250_000));
  // The words for the trap say how to write the amount, in the reader's language.
  assert.notEqual(amountProblemWords('thousands', 'tr'), amountProblemWords('thousands', 'en'));
});

test('the form reads what was typed in the reader\'s own language, and says what is wrong under each field', () => {
  const good = { name: '  Deniz ', wallet: ` ${DENIZ} `, amount: '12,5' };
  // A Turkish reader's "12,5" is twelve and a half; the name and the address lose the spaces around them.
  assert.deepEqual(readTyped(good, 'tr'), { ok: true, member: { name: 'Deniz', walletAddress: DENIZ, amountStroops: '125000000' } });
  assert.deepEqual(readTyped({ ...good, amount: '12.5' }, 'en'), { ok: true, member: { name: 'Deniz', walletAddress: DENIZ, amountStroops: '125000000' } });
  // The amount is read for the page's language, never always the English way: a Turkish thousand is refused, not saved as 1.
  const thousand = readTyped({ ...good, amount: '1.000' }, 'tr');
  assert.equal(thousand.ok, false);
  assert.deepEqual(thousand.problems, { name: null, wallet: null, amount: amountProblemWords('thousands', 'tr') });
  assert.equal(readTyped({ ...good, amount: '1.000' }, 'en').member.amountStroops, '10000000');

  for (const locale of LANGUAGES) {
    // The name: empty, the longest allowed, and one character more (counted in characters, not in bytes).
    assert.equal(readTyped({ ...good, name: '   ' }, locale).problems.name, t('team.nameMissing', locale));
    assert.equal(readTyped({ ...good, name: 'ş'.repeat(NAME_MOST) }, locale).ok, true);
    assert.equal(readTyped({ ...good, name: 'ş'.repeat(NAME_MOST + 1) }, locale).problems.name, t('team.nameTooLong', locale));
    assert.ok(t('team.nameTooLong', locale).includes(String(NAME_MOST)));
    // The wallet: only a whole G... address.
    for (const wallet of ['', 'GABC', DENIZ.toLowerCase(), `${DENIZ}A`, DENIZ.slice(1)]) {
      assert.equal(readTyped({ ...good, wallet }, locale).problems.wallet, problemWords('invalid-address', locale), wallet);
    }
    // The amount: each refusal has its own words.
    assert.equal(readTyped({ ...good, amount: '' }, locale).problems.amount, amountProblemWords('empty', locale));
    assert.equal(readTyped({ ...good, amount: '0' }, locale).problems.amount, amountProblemWords('not-positive', locale));
    // Every field that is wrong is said at once, and nothing is sent.
    const all = readTyped({ name: '', wallet: 'x', amount: 'x' }, locale);
    assert.equal(all.ok, false);
    for (const field of ['name', 'wallet', 'amount']) assert.equal(typeof all.problems[field], 'string', field);

    // The form that changes a person opens with what was saved, and reads back as the same person.
    for (const person of TEAM) {
      const opened = startingText(person, locale);
      assert.deepEqual(readTyped(opened, locale), { ok: true, member: { name: person.name, walletAddress: person.walletAddress, amountStroops: person.amountStroops } });
    }
    assert.deepEqual(startingText(null, locale), { name: '', wallet: '', amount: '' });
  }
  assert.equal(startingText(TEAM[0], 'tr').amount, '12,5');
  assert.equal(startingText(TEAM[0], 'en').amount, '12.5');
});

test('a confirmed change is made on the list as it is at that moment, so two answers never undo each other', () => {
  const eve = { id: 'e', name: 'Eve', walletAddress: ADA, amountStroops: '5' };
  const richerAda = { ...TEAM[0], amountStroops: '999' };
  // Both requests started from the same list of three. Whichever answer comes second, both changes stay.
  for (const order of [[withAdded(eve), withRemoved('b')], [withRemoved('b'), withAdded(eve)]]) {
    const after = order.reduce((team, change) => change(team), TEAM);
    assert.deepEqual(after.map((person) => person.id), ['a', 'c', 'e']);
  }
  for (const order of [[withChanged(richerAda), withAdded(eve)], [withAdded(eve), withChanged(richerAda)]]) {
    const after = order.reduce((team, change) => change(team), TEAM);
    assert.deepEqual(after.map((person) => [person.id, person.amountStroops]), [['a', '999'], ['b', '400000000'], ['c', '1'], ['e', '5']]);
  }
  // A changed person keeps their place; someone already gone changes nothing; the list handed in is never altered.
  assert.deepEqual(withChanged({ ...TEAM[1], name: 'D.' })(TEAM).map((person) => person.name), ['Ada', 'D.', 'Can']);
  assert.deepEqual(withRemoved('nobody')(TEAM), [...TEAM]);
  assert.deepEqual(withChanged({ ...eve })(TEAM), [...TEAM]);
  assert.equal(TEAM.length, 3);
});

test('the lines of a payout: one for each person in order, added up without losing a digit', () => {
  assert.deepEqual(LINES, [
    { name: 'Ada', to: ADA, stroops: BigInt(125000000) },
    { name: 'Deniz', to: DENIZ, stroops: BigInt(400000000) },
    { name: 'Can', to: CAN, stroops: BigInt(1) },
  ]);
  assert.equal(view.totalOf(LINES), BigInt(525000001));
  assert.equal(view.totalOf([]), BigInt(0));
  assert.equal(view.moneyWords(view.totalOf(LINES), 'en'), '52.5000001 test XLM');
  assert.equal(view.moneyWords(view.totalOf(LINES), 'tr'), '52,5000001 test XLM');
  // An amount that is not digits counts as nothing rather than stopping the page.
  for (const odd of ['', '-5', '1.5', 'abc', '1'.repeat(20)]) assert.equal(view.savedStroops(odd), BigInt(0), odd);
  assert.equal(view.savedStroops('9223372036854775807'), BigInt('9223372036854775807'));
  assert.equal(view.shortAddress(ADA), `${ADA.slice(0, 4)}…${ADA.slice(-4)}`);
  assert.equal(view.shortAddress('GABC'), 'GABC');
});

test('a wallet that is not active names every person who uses it, in the order of the list', () => {
  const twice = [...LINES, { name: 'Ada again', to: ADA, stroops: BigInt(5) }];
  assert.deepEqual(view.peopleAt(twice, [ADA]).map((line) => line.name), ['Ada', 'Ada again']);
  assert.deepEqual(view.peopleAt(twice, [CAN, DENIZ]).map((line) => line.name), ['Deniz', 'Can']);
  assert.deepEqual(view.peopleAt(twice, []), []);
});

test('what the wallet card tells the page, for each wallet and each reading of its test XLM', () => {
  const reading = { kind: 'reading' };
  assert.deepEqual(walletReport({ kind: 'checking' }, reading), { kind: 'checking' });
  assert.deepEqual(walletReport({ kind: 'preview' }, reading), { kind: 'preview' });
  assert.deepEqual(walletReport({ kind: 'missing' }, reading), { kind: 'missing' });
  assert.deepEqual(walletReport({ kind: 'ready', problem: 'declined' }, reading), { kind: 'not-connected' });
  assert.deepEqual(walletReport({ kind: 'connecting' }, reading), { kind: 'not-connected' });
  assert.deepEqual(walletReport({ kind: 'wrong-network', address: ME, busy: false }, reading), { kind: 'wrong-network' });
  const connected = { kind: 'connected', address: ME };
  assert.deepEqual(walletReport(connected, reading), { kind: 'connected', address: ME, testMoney: 'reading' });
  assert.deepEqual(walletReport(connected, { kind: 'not-funded' }), { kind: 'connected', address: ME, testMoney: 'none' });
  assert.deepEqual(walletReport(connected, { kind: 'funded', testMoney: '5.0000000' }), { kind: 'connected', address: ME, testMoney: 'some' });
  assert.deepEqual(walletReport(connected, { kind: 'problem', reason: 'busy' }), { kind: 'connected', address: ME, testMoney: 'unknown' });
  // What Varial answered when asked to connect.
  assert.deepEqual(afterConnect({ ok: true, address: ME }), connected);
  assert.deepEqual(afterConnect({ ok: false, reason: 'wrong-network', address: ME }), { kind: 'wrong-network', address: ME, busy: false });
  assert.deepEqual(afterConnect({ ok: false, reason: 'wallet-missing' }), { kind: 'missing' });
  assert.deepEqual(afterConnect({ ok: false, reason: 'open-in-browser' }), { kind: 'preview' });
  assert.deepEqual(afterConnect({ ok: false, reason: 'declined' }), { kind: 'ready', problem: 'declined' });
});

/* ------------------------------------------------------------------------ */
/* The first page                                                           */
/* ------------------------------------------------------------------------ */

/** The first page as the server draws it for whoever `globalThis[PERSON]` names (nobody named: the owner). */
async function firstPage(locale) {
  return inLanguage(locale, async () => draw(await Page()));
}

test('the first page, as a person first meets it: what the app is, how it works, an example, an empty list, no wallet', async () => {
  for (const locale of LANGUAGES) {
    const html = await firstPage(locale);
    const words = text(html);
    assertTidy(html, locale);
    assert.match(html, /^<main[^>]*data-tellop-app-marker="ok"/, 'the marker is on the outermost element');
    // What it is, and what it shows about Stellar.
    for (const key of ['app.title', 'payout.intro', 'payout.introStellar', 'stellar.testNetwork', 'stellar.testMoneyApp']) {
      assert.ok(words.includes(t(key, locale)), `${locale} ${key}`);
    }
    // The claim is the tagline, whole, with the words under the highlighter set apart in a mark of their own.
    const tagline = t('app.tagline', locale);
    const marked = t('payout.claimMarked', locale);
    assert.ok(tagline.includes(marked), `${locale}: the marked words stand in the tagline`);
    const claim = /<p class="payout-claim">(.*?)<\/p>/s.exec(html)?.[1] ?? '';
    assert.ok(claim.includes(`<mark>${marked}</mark>`), `${locale}: the marked words are marked`);
    assert.equal(text(claim.replace(/<[^>]*>/g, '')).trim(), tagline, `${locale}: the claim reads as the tagline`);
    // How it works, with the list's limit as a number that follows the code.
    assert.ok(words.includes(t('payout.howTitle', locale)));
    assert.equal([...html.matchAll(/<li>/g)].length >= 4, true);
    assert.ok(words.includes(t('payout.howList', locale, { most: String(TEAM_MOST) })));
    assert.ok(t('payout.howList', locale, { most: String(TEAM_MOST) }).includes(String(TEAM_MOST)));
    for (const key of ['payout.howWallet', 'payout.howCheck', 'payout.howSign']) assert.ok(words.includes(t(key, locale)), key);
    // The example: marked as one, three made-up people, their amounts and total the reader's way, one signature.
    for (const key of ['payout.exampleTitle', 'payout.exampleBadge', 'payout.exampleNote', 'payout.exampleName1', 'payout.exampleName2', 'payout.exampleName3']) {
      assert.ok(words.includes(t(key, locale)), key);
    }
    // Its approval bar: three payments under one signature, with the total.
    const [exampleBar] = bars(html);
    assert.equal(exampleBar.tone, 'marked');
    assert.deepEqual(exampleBar.cells, [
      [t('payout.barPayments', locale), '3'],
      [t('payout.barSignature', locale), '1'],
      [t('payout.total', locale), `245${locale === 'tr' ? ',' : '.'}5 test XLM`],
    ]);
    const mark = locale === 'tr' ? ',' : '.';
    for (const amount of ['120', `85${mark}5`, '40', `245${mark}5`]) assert.ok(words.includes(`${amount} test XLM`), `${locale} ${amount}`);
    // The working part, before anything is known: an empty list with its form, the wallet looked for, the button at rest.
    assert.ok(words.includes(t('team.empty', locale)));
    assert.ok(words.includes(t('team.addTitle', locale)));
    assert.ok(words.includes(t('wallet.checking', locale)));
    const [pay] = buttons(html, t('payout.action', locale));
    assert.ok(pay !== undefined && isResting(pay), 'the pay button is drawn and rests');
    assert.ok(words.includes(t('payout.gateNoPeople', locale)));
    // No wallet address is invented, no link leaves the page, and nobody is asked to sign in.
    assert.doesNotMatch(html, /\bG[A-Z2-7]{55}\b/);
    assert.doesNotMatch(html, /stellar\.expert/);
    assert.doesNotMatch(html, /tellop\/door/);
  }
  assert.notEqual(await firstPage('tr'), await firstPage('en'));
});

test('the first page with people on the list: each person, the count and the total, with a way to change and remove', async () => {
  await addTeamMemberFor('owner', { name: 'Ada', walletAddress: ADA, amountStroops: '125000000' });
  await addTeamMemberFor('owner', { name: 'Deniz', walletAddress: DENIZ, amountStroops: '400000000' });
  for (const locale of LANGUAGES) {
    const html = await firstPage(locale);
    const words = text(html);
    assertTidy(html, locale);
    for (const expected of ['Ada', 'Deniz', view.shortAddress(ADA), view.shortAddress(DENIZ)]) assert.ok(words.includes(expected), expected);
    assert.ok(html.includes(`title="${ADA}"`), 'the whole address is there for whoever wants it');
    assert.ok(words.includes(view.moneyWords(BigInt(125000000), locale)));
    assert.ok(words.includes(t('team.count', locale, { count: '2', most: String(TEAM_MOST) })));
    assert.ok(words.includes(view.moneyWords(BigInt(525000000), locale)));
    assert.equal(buttons(html, t('team.change', locale)).length, 2);
    assert.equal(buttons(html, t('team.remove', locale)).length, 2);
    assert.ok(!words.includes(t('team.empty', locale)));
    // Still no wallet on the first paint, so the button rests without a reason yet.
    assert.ok(isResting(buttons(html, t('payout.action', locale))[0]));
    assert.ok(!words.includes(t('payout.gateNoPeople', locale)));
  }
});

test('someone who may only look sees the list and no way to change it, and the owner looking as them gets a way back', async () => {
  globalThis[PERSON] = async () => ({ id: 'owner', name: 'Ayşe', role: 'viewer', preview: true });
  try {
    for (const locale of LANGUAGES) {
      const html = await firstPage(locale);
      const words = text(html);
      assertTidy(html, locale);
      assert.ok(words.includes('Ada'));
      assert.ok(words.includes(t('team.viewer', locale)));
      assert.ok(!words.includes(t('team.addTitle', locale)));
      assert.equal(buttons(html, t('team.change', locale)).length, 0);
      assert.equal(buttons(html, t('team.remove', locale)).length, 0);
      assert.doesNotMatch(html, /<input\b/);
      assert.ok(words.includes(t('team.lookingAs', locale)));
      assert.match(html, /<a[^>]*href="\/\.tellop\/door\/as"/);
    }
  } finally {
    delete globalThis[PERSON];
  }
});

test('someone who may only look, with no list of their own, is never told to add a person', async () => {
  // A real Viewer online: the list is each person's own, so theirs is empty, and they cannot add to it.
  globalThis[PERSON] = async () => ({ id: `p_${'b'.repeat(22)}`, name: 'Vera', role: 'viewer', signedIn: true, pays: null, familyName: null, email: null });
  try {
    for (const locale of LANGUAGES) {
      const html = await firstPage(locale);
      const words = text(html);
      assertTidy(html, locale);
      assert.ok(words.includes(t('team.viewer', locale)));
      assert.ok(!words.includes('Ada'), 'the owner\'s people are not theirs to see');
      assert.doesNotMatch(html, /<input\b/);
      // Neither the list nor the resting button asks for something this person cannot do.
      assert.ok(!words.includes(t('team.empty', locale)));
      assert.ok(!words.includes(t('payout.gateNoPeople', locale)));
      assert.ok(!words.includes(t('team.addTitle', locale)));
    }
  } finally {
    delete globalThis[PERSON];
  }
  for (const locale of LANGUAGES) {
    // Once their wallet is known, the resting button says why in words they can do nothing wrong with.
    const html = payPanel(locale, { gate: view.payGate(0, CONNECTED, false) });
    assert.ok(isResting(buttons(html, t('payout.action', locale))[0]));
    assert.ok(text(html).includes(t('payout.gateNoList', locale)));
    assert.ok(!text(html).includes(t('payout.gateNoPeople', locale)));
    // The list itself: the one line about looking, and no empty-list line that says "add".
    const list = teamList(locale, { team: [], canChange: false });
    assert.ok(text(list).includes(t('team.viewer', locale)));
    assert.ok(!text(list).includes(t('team.empty', locale)));
    assert.doesNotMatch(list, /<(?:button|input)\b/);
    // The owner's own empty list still says how to start.
    assert.ok(text(teamList(locale, { team: [] })).includes(t('team.empty', locale)));
  }
});

test('a visitor online is offered Tellop\'s sign-in, or its sign-out once signed in, and never a form of the app\'s own', async () => {
  const visitor = { id: `p_${'a'.repeat(22)}`, name: null, role: 'member', pays: null, familyName: null, email: null };
  try {
    for (const locale of LANGUAGES) {
      globalThis[PERSON] = async () => ({ ...visitor, signedIn: false });
      const out = await firstPage(locale);
      assert.match(out, /<form[^>]*action="\/\.tellop\/door\/sign-in"/);
      assert.doesNotMatch(out, /door\/sign-out/);
      assert.equal(buttons(out, t('person.signIn', locale)).length, 1);
      // Each person keeps their own list: this visitor's is empty, whatever the owner saved.
      assert.ok(text(out).includes(t('team.empty', locale)));
      globalThis[PERSON] = async () => ({ ...visitor, signedIn: true });
      const signedIn = await firstPage(locale);
      assert.match(signedIn, /<form[^>]*action="\/\.tellop\/door\/sign-out"/);
      assert.doesNotMatch(signedIn, /door\/sign-in/);
      assert.doesNotMatch(signedIn, /type="password"/);
    }
  } finally {
    delete globalThis[PERSON];
  }
});

/* ------------------------------------------------------------------------ */
/* The team list                                                            */
/* ------------------------------------------------------------------------ */

function teamList(locale, props) {
  return draw(createElement(TeamList, { locale, team: TEAM, canChange: true, resting: false, onTeam: NOTHING, ...props }));
}

test('the list keeps its form until it holds 20 people, and still shows a list that holds more', () => {
  const people = (count) => Array.from({ length: count }, (unused, place) => ({ ...TEAM[0], id: `p${place}`, name: `Person ${place + 1}` }));
  for (const locale of LANGUAGES) {
    const under = teamList(locale, { team: people(TEAM_MOST - 1) });
    assert.ok(text(under).includes(t('team.addTitle', locale)));
    assert.ok(!text(under).includes(t('team.full', locale)));
    const full = teamList(locale, { team: people(TEAM_MOST) });
    assert.ok(!text(full).includes(t('team.addTitle', locale)));
    assert.ok(text(full).includes(t('team.full', locale)));
    assert.ok(t('team.full', locale).includes(String(TEAM_MOST)));
    assert.ok(text(full).includes(t('team.count', locale, { count: String(TEAM_MOST), most: String(TEAM_MOST) })));
    // Two windows adding at the same moment can leave one too many: it is shown, so that it can be removed.
    const over = teamList(locale, { team: people(TEAM_MOST + 1) });
    assert.ok(text(over).includes(`Person ${TEAM_MOST + 1}`));
    assert.equal(buttons(over, t('team.remove', locale)).length, TEAM_MOST + 1);
    assertTidy(over, locale);
  }
});

test('while a payment step is open the list rests: every control is drawn at rest, with a line that says why', () => {
  for (const locale of LANGUAGES) {
    const open = teamList(locale, { resting: true });
    assert.ok(text(open).includes(t('team.resting', locale)));
    const controls = [...open.matchAll(/<(?:button|input)\b[^>]*>/g)].map((match) => match[0]);
    assert.ok(controls.length >= 10);
    for (const control of controls) assert.match(control, /\sdisabled=""/, control);
    const free = teamList(locale, {});
    assert.ok(!text(free).includes(t('team.resting', locale)));
    assert.equal([...free.matchAll(/<(?:button|input)\b[^>]*\sdisabled=""/g)].length, 0);
  }
});

function teamListView(locale, props) {
  return draw(
    createElement(TeamListView, {
      locale,
      team: TEAM,
      canChange: true,
      resting: false,
      still: false,
      changing: null,
      asking: null,
      news: null,
      problem: null,
      onTry: NOTHING,
      onAdded: NOTHING,
      onChanged: NOTHING,
      onChange: NOTHING,
      onAsk: NOTHING,
      onRemove: NOTHING,
      ...props,
    }),
  );
}

/** The `<li>` of each person in a drawn list, in order. */
function personLines(html) {
  return [...html.matchAll(/<li class="payout-person(?: payout-person-open)?">(.*?)<\/li>/gs)].map((match) => match[1]);
}

test('"Change" turns that person\'s line into a form named for them, holding what was saved, and nobody else\'s line', () => {
  for (const locale of LANGUAGES) {
    const html = teamListView(locale, { changing: 'b' });
    const [ada, deniz, can] = personLines(html);
    assertTidy(html, locale);
    // Deniz's line is the form: it says whose it is by the saved name, and holds the saved name, wallet and amount.
    assert.ok(text(deniz).includes(t('team.changeTitle', locale, { name: 'Deniz' })));
    assert.ok(t('team.changeTitle', locale, { name: 'Deniz' }).includes('Deniz'));
    const fields = [...deniz.matchAll(/<input\b[^>]*\svalue="([^"]*)"/g)].map((match) => match[1]);
    assert.deepEqual(fields, ['Deniz', '40', DENIZ]);
    assert.equal(buttons(deniz, t('team.save', locale)).length, 1);
    assert.equal(buttons(deniz, t('team.cancel', locale)).length, 1);
    assert.equal(buttons(deniz, t('team.change', locale)).length, 0);
    // The others stay lines, each with its own Change and Remove.
    for (const line of [ada, can]) {
      assert.doesNotMatch(line, /<input\b/);
      assert.equal(buttons(line, t('team.change', locale)).length, 1);
      assert.equal(buttons(line, t('team.remove', locale)).length, 1);
    }
    // The form that adds a person is a different form: it is named for nobody and starts empty.
    const addForm = html.slice(0, html.indexOf('<li class="payout-person'));
    assert.ok(text(addForm).includes(t('team.addTitle', locale)));
    assert.equal(buttons(addForm, t('team.add', locale)).length, 1);
    assert.deepEqual([...addForm.matchAll(/<input\b[^>]*\svalue="([^"]*)"/g)].map((match) => match[1]), ['', '', '']);
  }
  // A Turkish reader's saved 12.5 opens in the form with a comma.
  assert.match(personLines(teamListView('tr', { changing: 'a' }))[0], /value="12,5"/);
  assert.match(personLines(teamListView('en', { changing: 'a' }))[0], /value="12\.5"/);
});

test('"Remove" asks once more inside that person\'s line, by name, with Remove and Keep', () => {
  for (const locale of LANGUAGES) {
    const html = teamListView(locale, { asking: 'c' });
    const [ada, deniz, can] = personLines(html);
    assertTidy(html, locale);
    assert.ok(text(can).includes(t('team.removeAsk', locale, { name: 'Can' })));
    assert.ok(t('team.removeAsk', locale, { name: 'Can' }).includes('Can'));
    assert.equal(isResting(buttons(can, t('team.remove', locale))[0]), false);
    assert.equal(isResting(buttons(can, t('team.keep', locale))[0]), false);
    assert.equal(buttons(can, t('team.change', locale)).length, 0);
    // The person is still on the list while the question is open, and nobody else is asked about.
    assert.ok(text(can).includes('Can'));
    for (const line of [ada, deniz]) {
      assert.ok(!text(line).includes(t('team.keep', locale)));
      assert.equal(buttons(line, t('team.change', locale)).length, 1);
    }
    // While the removal is underway both answers rest.
    const underway = personLines(teamListView(locale, { asking: 'c', still: true }))[2];
    assert.ok(isResting(buttons(underway, t('team.remove', locale))[0]));
    assert.ok(isResting(buttons(underway, t('team.keep', locale))[0]));
  }
});

test('after a save or a removal the list says what happened, by name, and a refusal is said in words', () => {
  for (const locale of LANGUAGES) {
    for (const [kind, key] of [['added', 'team.added'], ['changed', 'team.changed'], ['removed', 'team.removed']]) {
      const html = teamListView(locale, { news: { kind, name: 'Deniz' } });
      const said = t(key, locale, { name: 'Deniz' });
      assert.ok(said.includes('Deniz'), key);
      assert.ok(text(html).includes(said), key);
      // It is said where a screen reader hears it once, as a status.
      assert.match(html, new RegExp(`<div aria-atomic="true" role="status"><p class="payout-said">`), key);
      assertTidy(html, `${locale} ${kind}`);
    }
    const lines = ['team.added', 'team.changed', 'team.removed'].map((key) => t(key, locale, { name: 'Deniz' }));
    assert.equal(new Set(lines).size, 3, 'each has its own words');
    // Nothing happened yet: nothing is said.
    assert.doesNotMatch(teamListView(locale, {}), /payout-said/);
    // A removal the app refused, or could not confirm: its words, never its key.
    for (const key of ['error.cannotChange', 'error.saveUnconfirmed']) {
      const html = teamListView(locale, { problem: key });
      assert.match(html, new RegExp(`<p[^>]*role="alert"[^>]*>${t(key, locale).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</p>`), key);
      assertTidy(html, `${locale} ${key}`);
    }
  }
});

function teamForm(locale, props) {
  return draw(
    createElement(TeamFormView, {
      locale,
      ids: 'f',
      person: null,
      text: { name: '', wallet: '', amount: '' },
      problems: NO_PROBLEMS,
      saveProblem: null,
      saving: false,
      still: false,
      onText: NOTHING,
      onSubmit: NOTHING,
      ...props,
    }),
  );
}

/** The opening tag of the field whose id ends in `name`. */
function field(html, name) {
  return html.match(new RegExp(`<input\\b[^>]*\\sid="f-${name}"[^>]*>`))[0];
}

test('the form, state by state: what was typed stays, each problem sits under its own field, and a save in flight rests', () => {
  for (const locale of LANGUAGES) {
    // To add a person: named for nobody, with a hint under the wallet field and no way to cancel.
    const add = teamForm(locale, {});
    assertTidy(add, locale);
    for (const key of ['team.addTitle', 'team.name', 'team.amount', 'team.wallet', 'team.walletHint']) assert.ok(text(add).includes(t(key, locale)), key);
    assert.equal(isResting(buttons(add, t('team.add', locale))[0]), false);
    assert.equal(buttons(add, t('team.cancel', locale)).length, 0);
    assert.doesNotMatch(add, /aria-invalid="true"/);
    assert.match(field(add, 'wallet'), /aria-describedby="f-wallet-hint"/);
    assert.match(add, /<p[^>]*id="f-wallet-hint"/);
    assert.match(field(add, 'amount'), /inputMode="decimal"|inputmode="decimal"/);

    // To change a person: named for them, with Save and Cancel.
    const change = teamForm(locale, { person: TEAM[1], text: startingText(TEAM[1], locale), onCancel: NOTHING });
    assert.ok(text(change).includes(t('team.changeTitle', locale, { name: 'Deniz' })));
    assert.ok(!text(change).includes(t('team.addTitle', locale)));
    assert.equal(buttons(change, t('team.save', locale)).length, 1);
    assert.equal(buttons(change, t('team.cancel', locale)).length, 1);

    // What the form refused: the person's words stay in the fields, and each problem is tied to its own field.
    const typed = { name: '', wallet: 'GABC', amount: '1.000,5' };
    const reading = readTyped(typed, locale);
    const refused = teamForm(locale, { text: typed, problems: reading.problems });
    assertTidy(refused, locale);
    assert.match(field(refused, 'wallet'), /value="GABC"/);
    assert.match(field(refused, 'amount'), /value="1\.000,5"/);
    for (const [name, words] of [['name', t('team.nameMissing', locale)], ['wallet', problemWords('invalid-address', locale)], ['amount', amountProblemWords('not-a-number', locale)]]) {
      assert.match(field(refused, name), /aria-invalid="true"/, name);
      assert.match(field(refused, name), new RegExp(`aria-describedby="[^"]*f-${name}-problem"`), name);
      const said = refused.match(new RegExp(`<div[^>]*id="f-${name}-problem"[^>]*>(.*?)</div>`, 's'));
      assert.ok(said !== null && text(said[1]).includes(words), `${locale} ${name}`);
    }
    // A wallet address that cannot be used shows its problem in the hint's place, and the field is tied to what is
    // drawn. Nothing is lost: the problem says the hint's facts (it starts with G, it is 56 characters long).
    assert.match(field(refused, 'wallet'), /aria-describedby="f-wallet-problem"/);
    assert.doesNotMatch(refused, /id="f-wallet-hint"/);
    assert.ok(!text(refused).includes(t('team.walletHint', locale)));
    for (const fact of ['G', '56']) {
      assert.ok(t('team.walletHint', locale).includes(fact) && problemWords('invalid-address', locale).includes(fact), fact);
    }
    // One field wrong: only that field is marked.
    const one = teamForm(locale, { text: typed, problems: { ...NO_PROBLEMS, amount: amountProblemWords('empty', locale) } });
    assert.equal([...one.matchAll(/aria-invalid="true"/g)].length, 1);
    assert.doesNotMatch(field(one, 'name'), /aria-describedby/);

    // A save underway: the button says so and everything rests, with the person's words still there.
    const saving = teamForm(locale, { person: TEAM[1], text: startingText(TEAM[1], locale), saving: true, still: true, onCancel: NOTHING });
    assert.ok(isResting(buttons(saving, t('team.saving', locale))[0]));
    assert.equal(buttons(saving, t('team.save', locale)).length, 0);
    assert.ok(isResting(buttons(saving, t('team.cancel', locale))[0]));
    for (const name of ['name', 'amount', 'wallet']) assert.match(field(saving, name), /\sdisabled=""/, name);
    assert.match(field(saving, 'name'), /value="Deniz"/);

    // A save the app refused or could not confirm: its words under the form, and the fields keep what was typed.
    const unconfirmed = teamForm(locale, { text: startingText(TEAM[0], locale), saveProblem: t('error.saveUnconfirmed', locale) });
    assert.ok(text(unconfirmed).includes(t('error.saveUnconfirmed', locale)));
    assert.match(field(unconfirmed, 'name'), /value="Ada"/);
    assert.equal(isResting(buttons(unconfirmed, t('team.add', locale))[0]), false);
  }
});

/* ------------------------------------------------------------------------ */
/* The wallet card                                                          */
/* ------------------------------------------------------------------------ */

test('the wallet card, state by state, in both languages', () => {
  for (const locale of LANGUAGES) {
    const connect = t('wallet.connect', locale);

    // Inside Tellop's preview: the one-line hint, and no button to connect.
    const preview = walletCard(locale, { wallet: { kind: 'preview' } });
    assert.ok(text(preview).includes(problemWords('open-in-browser', locale)));
    assert.doesNotMatch(preview, /<button\b/);

    // No wallet found: words, a resting button (never one that always refuses) and where to get Varial.
    const missing = walletCard(locale, { wallet: { kind: 'missing' } });
    assert.ok(text(missing).includes(problemWords('wallet-missing', locale)));
    assert.ok(isResting(buttons(missing, connect)[0]));
    assert.ok(text(missing).includes(t('wallet.getFreighter', locale)));

    // Not connected: the button works. Waiting for Varial: it rests and says so.
    const ready = walletCard(locale, { wallet: { kind: 'ready', problem: null } });
    assert.equal(isResting(buttons(ready, connect)[0]), false);
    const declined = walletCard(locale, { wallet: { kind: 'ready', problem: 'declined' } });
    assert.ok(text(declined).includes(problemWords('declined', locale)));
    const connecting = walletCard(locale, { wallet: { kind: 'connecting' }, connectWait: { stage: 'connecting', slow: true } });
    assert.ok(isResting(buttons(connecting, t('wallet.connecting', locale))[0]));
    for (const key of ['wallet.freighterOpening', 'wallet.freighterWhere']) assert.ok(text(connecting).includes(t(key, locale)), key);

    // Varial on another network.
    const other = walletCard(locale, { wallet: { kind: 'wrong-network', address: ME, busy: false } });
    assert.ok(text(other).includes(t('wallet.wrongNetwork', locale)));
    assert.equal(isResting(buttons(other, t('wallet.checkAgain', locale))[0]), false);

    // Connected with no test XLM (a new wallet, or the test network was cleared): the kit's way to get some.
    const connected = { kind: 'connected', address: ME };
    const empty = walletCard(locale, { wallet: connected, balance: { kind: 'not-funded' } });
    assert.ok(text(empty).includes(view.shortAddress(ME)));
    assert.ok(text(empty).includes(t('stellar.testMoney', locale, { amount: '0' })));
    assert.equal(isResting(buttons(empty, t('wallet.getTestMoney', locale))[0]), false);
    const getting = walletCard(locale, { wallet: connected, balance: { kind: 'not-funded' }, busy: true, fundingWait: { stage: 'funding', slow: false } });
    assert.ok(isResting(buttons(getting, t('wallet.gettingTestMoney', locale))[0]));

    // Connected with test XLM: the amount the reader's way, and one button, which reads the amount again on a press.
    const funded = walletCard(locale, { wallet: connected, balance: { kind: 'funded', testMoney: '1234.5000000' } });
    assert.ok(text(funded).includes(locale === 'tr' ? '1.234,5 test XLM' : '1,234.5 test XLM'));
    assert.deepEqual([...funded.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs)].map((match) => text(match[1]).trim()), [t('wallet.checkAgain', locale)]);
    assert.equal(isResting(buttons(funded, t('wallet.checkAgain', locale))[0]), false);
    // It rests while a payment step is open, and it is not there while the amount is being read.
    assert.ok(isResting(buttons(walletCard(locale, { wallet: connected, balance: { kind: 'funded', testMoney: '5' }, busy: true }), t('wallet.checkAgain', locale))[0]));
    const reading = walletCard(locale, { wallet: connected, balance: { kind: 'reading' } });
    assert.ok(text(reading).includes(t('wallet.balanceReading', locale)));
    assert.doesNotMatch(reading, /<button\b/);

    // The test network could not be asked: its words, and a way to ask again that rests while the page is busy.
    const unread = walletCard(locale, { wallet: connected, balance: { kind: 'problem', reason: 'unreachable' } });
    assert.ok(text(unread).includes(problemWords('unreachable', locale)));
    assert.equal(isResting(buttons(unread, t('wallet.tryAgain', locale))[0]), false);
    const held = walletCard(locale, { wallet: connected, balance: { kind: 'problem', reason: 'unreachable' }, busy: true });
    assert.ok(isResting(buttons(held, t('wallet.tryAgain', locale))[0]));

    for (const [label, html] of Object.entries({ preview, missing, ready, connecting, other, empty, funded, unread })) {
      assertTidy(html, `${locale} ${label}`);
      assert.doesNotMatch(html, /<input\b/, 'the card sends no payment of its own');
    }
  }
});

/* ------------------------------------------------------------------------ */
/* "Pay everyone"                                                           */
/* ------------------------------------------------------------------------ */

test('"Pay everyone" at rest: the hint inside the preview, a reason for each thing missing, and a working button when ready', () => {
  for (const locale of LANGUAGES) {
    const action = t('payout.action', locale);
    // Inside Tellop's preview: the one-line hint in place of the button.
    const preview = payPanel(locale, { gate: 'preview' });
    assert.ok(text(preview).includes(problemWords('open-in-browser', locale)));
    assert.doesNotMatch(preview, /<button\b/);

    for (const gate of ['no-people', 'no-list', 'too-many', 'no-varial', 'no-wallet', 'wrong-network', 'no-test-money']) {
      const html = payPanel(locale, { gate });
      assert.ok(isResting(buttons(html, action)[0]), gate);
      assert.ok(text(html).includes(view.gateWords(gate, locale)), gate);
      assertTidy(html, `${locale} ${gate}`);
    }
    // No test XLM is also what a cleared test network looks like: the line says so.
    assert.match(view.gateWords('no-test-money', locale), locale === 'tr' ? /sıfırlanır/ : /cleared/);
    assert.ok(view.gateWords('no-test-money', locale).includes(t('wallet.getTestMoney', locale)));
    assert.ok(view.gateWords('no-wallet', locale).includes(t('wallet.title', locale)));

    const ready = payPanel(locale, {});
    assert.equal(isResting(buttons(ready, action)[0]), false);
    // Busy: the button rests and says what it is doing.
    const busy = payPanel(locale, { wait: { stage: 'preparing', slow: false } });
    assert.ok(isResting(buttons(busy, t('wallet.stepPreparing', locale))[0]));
    assert.equal(buttons(busy, action).length, 0);
  }
});

test('the approval bar counts the list as it is now, and is under the highlighter only when the list can be paid', () => {
  for (const locale of LANGUAGES) {
    const cells = (count, stroops) => [
      [t('payout.barPayments', locale), String(count)],
      [t('payout.barSignature', locale), '1'],
      [t('payout.total', locale), view.moneyWords(stroops, locale)],
    ];
    // Ready: marked, with the three people of the list and what they add up to.
    assert.deepEqual(bars(payPanel(locale, {})), [{ tone: 'marked', cells: cells(3, BigInt(525000001)) }]);
    // Anything missing: the same figures, at rest. Inside the preview the bar is still drawn, above the hint.
    for (const gate of ['preview', 'too-many', 'looking', 'no-varial', 'no-wallet', 'wrong-network', 'no-test-money']) {
      assert.deepEqual(bars(payPanel(locale, { gate })), [{ tone: 'rest', cells: cells(3, BigInt(525000001)) }], gate);
    }
    // Nobody on the list: no payments and nothing to add up, never a made-up figure. Only that bar is drawn as a
    // line not filled in yet.
    for (const gate of ['no-people', 'no-list']) {
      const nobody = payPanel(locale, { gate, lines: [] });
      assert.deepEqual(bars(nobody), [{ tone: 'rest', cells: cells(0, BigInt(0)) }], gate);
      assert.equal(blankBars(nobody), 1, gate);
    }
    assert.equal(blankBars(payPanel(locale, {})), 0);
    assert.equal(blankBars(payPanel(locale, { gate: 'no-wallet' })), 0);
    // One person is one payment, still under one signature.
    assert.deepEqual(bars(payPanel(locale, { lines: LINES.slice(0, 1) })), [{ tone: 'marked', cells: cells(1, BigInt(125000000)) }]);
    // A receiver that is not active leaves the bar and the button where they were.
    assert.equal(bars(payPanel(locale, { phase: { kind: 'not-active', people: [LINES[1]] } })).length, 1);
  }
});

test('the review and the receipt are the same sheet: the step\'s own lines, its bar marked before signing and in ink once paid', () => {
  for (const locale of LANGUAGES) {
    const cells = [
      [t('payout.barPayments', locale), '2'],
      [t('payout.barSignature', locale), '1'],
      [t('payout.total', locale), view.moneyWords(BigInt(525000000), locale)],
    ];
    // The bar counts the step under review, not the list: here the step holds two of the list's three people.
    const step = LINES.slice(0, 2);
    assert.deepEqual(bars(payPanel(locale, { phase: { ...REVIEW, lines: step } })), [{ tone: 'marked', cells }]);
    assert.deepEqual(bars(payPanel(locale, { phase: { kind: 'paid', lines: step, hash: HASH } })), [{ tone: 'paid', cells }]);
    // While a step's end is not known, the page still says what the list adds up to: that is the figure the person
    // compares with their wallet. The bar is the list's (three people), at rest: nothing can be signed. And no
    // "Pay everyone" is drawn beside it.
    const list = [
      [t('payout.barPayments', locale), '3'],
      [t('payout.barSignature', locale), '1'],
      [t('payout.total', locale), view.moneyWords(BigInt(525000001), locale)],
    ];
    const mayArrive = { kind: 'may-arrive', reason: 'still-pending', hash: HASH, validUntil: VALID_UNTIL };
    const unknown = {
      held: payPanel(locale, { phase: mayArrive }),
      'time up': payPanel(locale, { phase: mayArrive, nowMs: view.holdEnds(VALID_UNTIL) * 1000 }),
      'check first': payPanel(locale, { phase: { kind: 'check-first' } }),
    };
    for (const [label, html] of Object.entries(unknown)) {
      assert.deepEqual(bars(html), [{ tone: 'rest', cells: list }], label);
      assert.equal(buttons(html, t('payout.action', locale)).length, 0, label);
    }
  }
});

test('receivers whose wallets are not active are named, and the page says what makes a wallet active', () => {
  for (const locale of LANGUAGES) {
    const html = payPanel(locale, { phase: { kind: 'not-active', people: [LINES[1], LINES[2]] } });
    const words = text(html);
    for (const key of ['payout.notActiveTitle', 'payout.notActiveLead', 'payout.notActiveHow', 'payout.notActiveCleared']) {
      assert.ok(words.includes(t(key, locale)), key);
    }
    for (const expected of ['Deniz', 'Can', view.shortAddress(DENIZ), view.shortAddress(CAN)]) assert.ok(words.includes(expected), expected);
    assert.ok(!words.includes('Ada'));
    assert.ok(t('payout.notActiveHow', locale).includes(t('payout.action', locale)));
    // The person can press again once the wallets are active.
    assert.equal(isResting(buttons(html, t('payout.action', locale))[0]), false);
    assertTidy(html, locale);
  }
});

test('before signing, the page shows every payment, the total and the fee, and asks for one signature', () => {
  for (const locale of LANGUAGES) {
    const html = payPanel(locale, { phase: REVIEW });
    const words = text(html);
    assert.ok(words.includes(t('payout.reviewTitle', locale)));
    assert.ok(words.includes(t('payout.reviewLead', locale, { count: '3' })));
    for (const line of LINES) {
      // Who is paid is checked here, so each wallet address is written out whole, beside its name and amount.
      assert.ok(words.includes(`${line.name} ${line.to} ${view.moneyWords(line.stroops, locale)}`), line.name);
      assert.ok(!words.includes(view.shortAddress(line.to)), 'no address is shortened before the signature');
    }
    assert.ok(words.includes(`${t('payout.total', locale)} ${view.moneyWords(BigInt(525000001), locale)}`));
    assert.ok(words.includes(t('payout.feeNote', locale, { amount: view.moneyWords(BigInt(30000), locale) })));
    assert.equal(isResting(buttons(html, t('payout.sign', locale))[0]), false);
    assert.equal(isResting(buttons(html, t('payout.backToList', locale))[0]), false);
    assert.equal(buttons(html, t('payout.action', locale)).length, 0);
    assertTidy(html, locale);

    // Waiting for Varial: both buttons rest, and the page says where Varial is.
    const approving = payPanel(locale, { phase: REVIEW, wait: { stage: 'approving', slow: false } });
    assert.ok(isResting(buttons(approving, t('wallet.stepApprove', locale))[0]));
    assert.ok(isResting(buttons(approving, t('payout.backToList', locale))[0]));
    assert.ok(text(approving).includes(t('wallet.freighterOpening', locale)));
    // Saying no in Varial keeps the step open, with the kit's words.
    const declined = payPanel(locale, { phase: { ...REVIEW, problem: 'declined' } });
    assert.ok(text(declined).includes(problemWords('declined', locale)));
    assert.equal(isResting(buttons(declined, t('payout.sign', locale))[0]), false);
  }
});

test('the receipt shows each payment and one Stellar Expert link, which is never drawn inside the preview', () => {
  const paid = { kind: 'paid', lines: LINES, hash: HASH };
  for (const locale of LANGUAGES) {
    const html = payPanel(locale, { phase: paid });
    const words = text(html);
    for (const key of ['payout.receiptTitle', 'payout.receiptNote']) assert.ok(words.includes(t(key, locale)), key);
    assert.ok(words.includes(t('payout.receiptLead', locale, { count: '3' })));
    for (const line of LINES) assert.ok(words.includes(`${view.shortAddress(line.to)} ${view.moneyWords(line.stroops, locale)}`));
    assert.ok(words.includes(view.moneyWords(BigInt(525000001), locale)));
    const links = [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>/g)];
    assert.deepEqual(links.map((match) => match[1]), [explorerTxUrl(HASH)]);
    assert.match(links[0][0], /target="_blank"/);
    assert.match(links[0][0], /rel="noopener noreferrer"/);
    assert.ok(words.includes(t('wallet.seeOnExplorer', locale)));
    assert.equal(buttons(html, t('payout.close', locale)).length, 1);
    assert.ok(!words.includes(HASH), 'the reference code itself is not shown');
    assertTidy(html, locale);

    const inside = payPanel(locale, { phase: paid, outsideLinks: false });
    assert.doesNotMatch(inside, /<a\b/);
    assert.ok(text(inside).includes(t('payout.receiptTitle', locale)));
  }
});

/** The words on every button of a drawn card, in order. */
function buttonWords(html) {
  return [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/gs)].map((match) => text(match[1]).trim());
}

const MAY_ARRIVE = Object.freeze({ kind: 'may-arrive', reason: 'still-pending', hash: HASH, validUntil: VALID_UNTIL });
/** The first moment, on this computer's clock in milliseconds, at which that step is no longer held. */
const HOLD_ENDS_MS = view.holdEnds(VALID_UNTIL) * 1000;

test('a step that may still go through is held: the link, until when, a warning not to pay twice, and no button that works', () => {
  for (const locale of LANGUAGES) {
    // Held from the moment it is shown (the clock is not read yet), and still held one moment before the end.
    const html = payPanel(locale, { phase: MAY_ARRIVE });
    assert.equal(payPanel(locale, { phase: MAY_ARRIVE, nowMs: HOLD_ENDS_MS - 1 }), html);
    const words = text(html);
    const until = view.holdEndsWords(VALID_UNTIL, locale);
    for (const expected of [
      t('payout.mayArriveTitle', locale),
      problemWords('still-pending', locale),
      t('payout.mayArriveCheck', locale, { time: until }),
      t('payout.lookWallet', locale),
    ]) {
      assert.ok(words.includes(expected), expected);
    }
    // The page says until when, and how to see what the wallet holds now, by the words on the real button and card.
    assert.ok(t('payout.mayArriveCheck', locale, { time: until }).includes(until));
    assert.ok(t('payout.lookWallet', locale).includes(t('wallet.checkAgain', locale)));
    assert.ok(t('payout.lookWallet', locale).includes(t('wallet.title', locale)));
    assert.ok(html.includes(`href="${explorerTxUrl(HASH)}"`));
    assert.doesNotMatch(payPanel(locale, { phase: MAY_ARRIVE, outsideLinks: false }), /<a\b/);
    // Nothing pays, and the notice cannot be closed yet: its one button rests, so "Pay everyone" cannot come back.
    assert.deepEqual(buttonWords(html), [t('payout.close', locale)]);
    assert.ok(isResting(buttons(html, t('payout.close', locale))[0]));
    assert.ok(!words.includes(t('payout.nobodyPaid', locale)));
    assert.ok(!words.includes(t('payout.settledTitle', locale)));
    assertTidy(html, locale);
  }
});

test('once it can no longer go through, the page asks to check whether everyone was paid before it lets go', () => {
  for (const locale of LANGUAGES) {
    const html = payPanel(locale, { phase: MAY_ARRIVE, nowMs: HOLD_ENDS_MS });
    assert.equal(payPanel(locale, { phase: MAY_ARRIVE, nowMs: HOLD_ENDS_MS + 3_600_000 }), html);
    const words = text(html);
    for (const key of ['payout.settledTitle', 'payout.settledLead', 'payout.lookWallet', 'payout.payAgainOnly']) {
      assert.ok(words.includes(t(key, locale)), key);
    }
    // The page does not know which it was, so it says neither "everyone was paid" nor "nobody was paid" as a fact.
    assert.ok(!words.includes(t('payout.nobodyPaid', locale)));
    assert.ok(!words.includes(t('payout.receiptTitle', locale)));
    assert.ok(!words.includes(t('payout.mayArriveTitle', locale)));
    assert.ok(html.includes(`href="${explorerTxUrl(HASH)}"`), 'the link to the step stays');
    // Now the notice can be closed. It is still the only button: "Pay everyone" comes back after the person closes it.
    assert.deepEqual(buttonWords(html), [t('payout.close', locale)]);
    assert.equal(isResting(buttons(html, t('payout.close', locale))[0]), false);
    assertTidy(html, locale);
  }
});

test('a step refused because the wallet had already paid something else never says "nobody was paid" or "try again"', () => {
  for (const locale of LANGUAGES) {
    const html = payPanel(locale, { phase: { kind: 'check-first' } });
    const words = text(html);
    for (const key of ['payout.settledTitle', 'payout.checkFirstLead', 'payout.lookWallet', 'payout.payAgainOnly']) {
      assert.ok(words.includes(t(key, locale)), key);
    }
    // An earlier payout from this page may be what the wallet had already paid: the kit's "try again" would pay twice.
    assert.ok(!words.includes(t('payout.nobodyPaid', locale)));
    assert.ok(!words.includes(problemWords('out-of-date', locale)));
    assert.ok(!words.includes(t('payout.settledLead', locale)));
    // This step has no page on Stellar Expert (it never went through), so no link is drawn.
    assert.doesNotMatch(html, /<a\b/);
    assert.deepEqual(buttonWords(html), [t('payout.close', locale)]);
    assert.equal(isResting(buttons(html, t('payout.close', locale))[0]), false);
    assertTidy(html, locale);
  }
});

test('a refusal is shown in words, and "nobody was paid" only when the network refused the sent step', () => {
  for (const locale of LANGUAGES) {
    const refused = payPanel(locale, { phase: { kind: 'rest', problem: 'not-enough-test-money', nobodyPaid: true } });
    assert.ok(text(refused).includes(problemWords('not-enough-test-money', locale)));
    assert.ok(text(refused).includes(t('payout.nobodyPaid', locale)));
    assert.equal(isResting(buttons(refused, t('payout.action', locale))[0]), false);
    // Before anything was signed, the same line would be noise.
    const unasked = payPanel(locale, { phase: { kind: 'rest', problem: 'unreachable', nobodyPaid: false } });
    assert.ok(text(unasked).includes(problemWords('unreachable', locale)));
    assert.ok(!text(unasked).includes(t('payout.nobodyPaid', locale)));
    assert.ok(!text(unasked).includes('unreachable'), 'the bare reason is never shown');
  }
});

/* ------------------------------------------------------------------------ */
/* The two presses, against the stand-in for the test network               */
/* ------------------------------------------------------------------------ */

/** Runs `work` with the stand-in network on, and holds it to having answered everything it was asked. */
async function withNetwork(work) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    return await work(network);
  } finally {
    quiet.restore();
    network.restore();
    assert.deepEqual(network.unexpected, [], 'something was asked that the stand-in did not expect');
    assert.deepEqual(quiet.seen, [], 'something was written to the console');
  }
}

/** Every receiver's wallet is active, except those in `missing`. */
function receivers(network, missing = []) {
  for (const [address, fill] of [[ADA, 202], [DENIZ, 203], [CAN, 204]]) {
    network.horizon(`accounts/${address}`, () => (missing.includes(address) ? horizonNotFound() : horizonAccount(testAccount(fill))));
  }
}

function flow(stages = []) {
  return { onStage: (stage) => stages.push(stage), endpoints: ENDPOINTS, sign: async (xdr) => ({ ok: true, signedXdr: signAs(PAYER, xdr) }) };
}

test('"Pay everyone" checks every receiver first, then builds one step for the whole list', async () => {
  await withNetwork(async (network) => {
    receivers(network);
    network.horizon(`accounts/${ME}`, () => horizonAccount(PAYER));
    const stages = [];
    const phase = await preparePayout(ME, LINES, flow(stages));
    assert.equal(phase.kind, 'review');
    assert.equal(phase.from, ME);
    assert.deepEqual(phase.lines, LINES);
    assert.equal(phase.feeLimit, BigInt(30000));
    assert.equal(phase.problem, null);
    assert.deepEqual(stages, ['preparing']);
    // Four plain reads and nothing sent: three receivers, then the payer.
    assert.deepEqual(network.requests.map((request) => request.method), ['GET', 'GET', 'GET', 'GET']);
    assert.ok(network.requests.at(-1).url.endsWith(`accounts/${ME}`));
  });
});

test('a receiver whose wallet is not active stops the press before anything is built, and is named', async () => {
  await withNetwork(async (network) => {
    receivers(network, [DENIZ]);
    const phase = await preparePayout(ME, LINES, flow());
    assert.deepEqual(phase, { kind: 'not-active', people: [LINES[1]] });
    assert.equal(network.requests.some((request) => request.url.endsWith(`accounts/${ME}`)), false, 'the step was not built');
  });
});

test('before signing, a refusal is not "nobody was paid": nothing was sent', async () => {
  await withNetwork(async (network) => {
    receivers(network);
    network.horizon(`accounts/${ME}`, () => horizonNotFound());
    assert.deepEqual(await preparePayout(ME, LINES, flow()), { kind: 'rest', problem: 'not-funded', nobodyPaid: false });
  });
  await withNetwork(async () => {
    assert.deepEqual(await preparePayout(ME, [], flow()), { kind: 'rest', problem: 'invalid-payment-count', nobodyPaid: false });
  });
});

/** A reviewed step, as "Pay everyone" leaves it. */
async function reviewed() {
  return withNetwork(async (network) => {
    receivers(network);
    network.horizon(`accounts/${ME}`, () => horizonAccount(PAYER));
    return preparePayout(ME, LINES, flow());
  });
}

test('one signature pays everyone: the receipt holds the lines as they were read', async () => {
  const review = await reviewed();
  await withNetwork(async (network) => {
    network.horizon('transactions', () => horizonTransaction(HASH));
    const stages = [];
    let signs = 0;
    const options = flow(stages);
    const phase = await signAndSend(review, { ...options, sign: (xdr, from) => { signs += 1; assert.equal(from, ME); return options.sign(xdr); } });
    assert.equal(phase.kind, 'paid');
    assert.deepEqual(phase.lines, LINES);
    assert.match(phase.hash, /^[0-9a-f]{64}$/);
    assert.equal(signs, 1, 'the wallet is asked once');
    assert.deepEqual(stages, ['approving', 'sending']);
    assert.deepEqual(network.requests.map((request) => request.method), ['POST'], 'one step is sent, once');
  });
});

test('saying no in the wallet sends nothing and keeps the step open', async () => {
  const review = await reviewed();
  await withNetwork(async (network) => {
    const phase = await signAndSend(review, { ...flow(), sign: async () => ({ ok: false, reason: 'declined' }) });
    assert.deepEqual(phase, { ...review, problem: 'declined' });
    assert.deepEqual(network.requests, []);
  });
});

test('when no verdict comes back, the step "may still go through" and is not sent again', async () => {
  const review = await reviewed();
  await withNetwork(async (network) => {
    network.horizon('transactions', () => new Response(JSON.stringify({ title: 'Timeout', status: 504 }), { status: 504 }));
    const phase = await signAndSend(review, flow());
    assert.equal(phase.kind, 'may-arrive');
    assert.equal(phase.reason, 'still-pending');
    assert.match(phase.hash, /^[0-9a-f]{64}$/);
    // It keeps the time limit of the very step that was sent: the page holds it for that long.
    assert.equal(phase.validUntil, review.validUntil);
    assert.equal(phase.validUntil, Number(readBack(review.xdr).timeBounds.maxTime));
    assert.equal(network.requests.length, 1);
  });
});

test('a receiver that stopped being active after the check: the network refuses, and the page asks again to name them', async () => {
  const review = await reviewed();
  await withNetwork(async (network) => {
    network.horizon('transactions', () => horizonTransactionFailed({ transaction: 'tx_failed', operations: ['op_success', 'op_success', 'op_no_destination'] }));
    receivers(network, [CAN]);
    const stages = [];
    assert.deepEqual(await signAndSend(review, flow(stages)), { kind: 'not-active', people: [LINES[2]] });
    assert.deepEqual(stages, ['approving', 'sending', 'preparing']);
  });
  // If the second look finds every wallet active, the kit's words for the refusal are shown instead.
  await withNetwork(async (network) => {
    network.horizon('transactions', () => horizonTransactionFailed({ transaction: 'tx_failed', operations: ['op_no_destination'] }));
    receivers(network);
    assert.deepEqual(await signAndSend(review, flow()), { kind: 'rest', problem: 'destination-not-funded', nobodyPaid: true });
  });
});

test('a step the network refuses pays nobody, and the page says which refusal it was', async () => {
  const review = await reviewed();
  const cases = [
    [{ transaction: 'tx_failed', operations: ['op_underfunded'] }, 'not-enough-test-money'],
    [{ transaction: 'tx_too_late' }, 'expired'],
  ];
  for (const [codes, reason] of cases) {
    await withNetwork(async (network) => {
      network.horizon('transactions', () => horizonTransactionFailed(codes));
      assert.deepEqual(await signAndSend(review, flow()), { kind: 'rest', problem: reason, nobodyPaid: true });
    });
  }
});

test('what the wallet signs is what the review shows: the same people, the same amounts, in the same order', async () => {
  const review = await reviewed();
  const step = readBack(review.xdr);
  assert.equal(step.source, ME, 'the connected wallet pays');
  assert.equal(step.signatures.length, 0, 'nothing is signed before the person reads it');
  // Each payment in the step, beside the line the page draws for it.
  assert.deepEqual(
    step.operations.map((operation) => [operation.type, operation.destination, view.moneyWords(BigInt(operation.amount.replace('.', '')), 'en')]),
    review.lines.map((line) => ['payment', line.to, view.moneyWords(line.stroops, 'en')]),
  );
  assert.equal(step.operations.length, LINES.length);
  // The total the page adds up is the total the step pays, and the fee the page names is the most the step offers.
  const paid = step.operations.reduce((sum, operation) => sum + BigInt(operation.amount.replace('.', '')), BigInt(0));
  assert.equal(paid, view.totalOf(review.lines));
  assert.equal(BigInt(step.fee), review.feeLimit);
  // The time limit the page keeps is the step's own.
  assert.equal(Number(step.timeBounds.maxTime), review.validUntil);
  // The signed step is the reviewed one: the wallet is handed exactly these bytes.
  let handed = null;
  await withNetwork(async (network) => {
    network.horizon('transactions', () => horizonTransaction(HASH));
    const options = flow();
    await signAndSend(review, { ...options, sign: (xdr, from) => { handed = xdr; return options.sign(xdr, from); } });
  });
  assert.equal(handed, review.xdr);
});

test('a step with no verdict cannot be followed by a second payout while it can still go through', async () => {
  // The chain that once paid everyone twice: no answer for step 1, "Close", "Pay everyone" again.
  let posts = 0;
  await withNetwork(async (network) => {
    receivers(network);
    network.horizon(`accounts/${ME}`, () => horizonAccount(PAYER));
    network.horizon('transactions', () => {
      posts += 1;
      // The first send gets no answer, and goes through a moment later. Anything sent after it meets a wallet that moved on.
      return posts === 1 ? new Response(JSON.stringify({ title: 'Timeout', status: 504 }), { status: 504 }) : horizonTransactionFailed({ transaction: 'tx_bad_seq' });
    });

    const first = await preparePayout(ME, LINES, flow());
    const unknown = await signAndSend(first, flow());
    assert.equal(unknown.kind, 'may-arrive');

    // 1. The page lets no new payout start from here, and holds the notice for the step's five minutes and a minute more.
    assert.equal(view.payMayStart(unknown), false);
    const sentAt = Date.now();
    const left = view.holdLeftMs(unknown.validUntil, sentAt);
    assert.ok(left > 355_000 && left <= 360_000, `held for ${left} ms`);
    assert.equal(view.holdLeftMs(unknown.validUntil, sentAt + left), 0);
    for (const locale of LANGUAGES) {
      // Just sent, and for as long as it is held: no "Pay everyone", and no button that works.
      for (const nowMs of [0, sentAt, sentAt + left - 1]) {
        const held = payPanel(locale, { phase: unknown, nowMs });
        assert.equal(buttons(held, t('payout.action', locale)).length, 0);
        assert.ok(buttonWords(held).every((words) => isResting(buttons(held, words)[0])), 'no button works while the step can still go through');
      }
      // When its time is up the notice can be closed, and "Pay everyone" is still not there until it is.
      const over = payPanel(locale, { phase: unknown, nowMs: sentAt + left });
      assert.deepEqual(buttonWords(over), [t('payout.close', locale)]);
      assert.equal(isResting(buttons(over, t('payout.close', locale))[0]), false);
    }

    // 2. If a second step is sent all the same (another window, or after a reload), it carries the first step's number,
    //    so only one of the two can ever go through.
    const second = await preparePayout(ME, LINES, flow());
    assert.equal(readBack(second.xdr).sequence, readBack(first.xdr).sequence);
    // 3. The first one went through. The network refuses the second, and the page does not say "nobody was paid":
    //    it asks the person to check, and offers no payout until they have closed that notice.
    const refused = await signAndSend(second, flow());
    assert.deepEqual(refused, { kind: 'check-first' });
    assert.equal(view.payMayStart(refused), false);
  });
  assert.equal(posts, 2);
});

/* ------------------------------------------------------------------------ */
/* The page's requests to the app's own team address                        */
/* ------------------------------------------------------------------------ */

/** Hands the page's requests straight to the real address code: no socket is opened. */
async function withTeamAddress(work, answer = null) {
  const original = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (address, init) => {
    sent.push({ address, ...init });
    if (answer !== null) return answer();
    return teamRoute[init.method](new Request(`http://app.invalid${address}`, init));
  };
  try {
    return await work(sent);
  } finally {
    globalThis.fetch = original;
  }
}

test('the form\'s requests add, change and remove a person in the records, as JSON, and bring refusals back as message keys', async () => {
  const fresh = { name: 'Can', walletAddress: CAN, amountStroops: '70000000' };
  await withTeamAddress(async (sent) => {
    const added = await saveMember(null, fresh);
    assert.equal(added.ok, true);
    assert.deepEqual({ ...added.member, id: undefined }, { ...fresh, id: undefined });
    assert.equal(sent[0].address, '/api/team');
    assert.equal(sent[0].method, 'POST');
    assert.equal(sent[0].headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(sent[0].body), fresh);

    const changed = await saveMember(added.member.id, { ...fresh, amountStroops: '80000000' });
    assert.deepEqual(changed, { ok: true, member: { ...added.member, amountStroops: '80000000' } });
    assert.equal(sent[1].method, 'PUT');
    assert.ok((await listTeamFor('owner')).some((person) => person.id === added.member.id && person.amountStroops === '80000000'));

    // What the records refuse comes back as a key that has words, never as a sentence.
    for (const [typed, key] of [
      [{ ...fresh, name: ' ' }, 'team.nameMissing'],
      [{ ...fresh, walletAddress: 'GABC' }, 'error.stellarInvalidAddress'],
      [{ ...fresh, amountStroops: '0' }, 'error.stellarInvalidAmount'],
    ]) {
      assert.deepEqual(await saveMember(null, typed), { ok: false, problem: key });
      for (const locale of LANGUAGES) assert.notEqual(t(key, locale), key);
    }
    assert.deepEqual(await saveMember('00000000-0000-4000-8000-000000000000', fresh), { ok: false, problem: 'error.notFound' });

    assert.deepEqual(await removeMember(added.member.id), { ok: true });
    assert.equal(sent.at(-1).method, 'DELETE');
    assert.equal((await listTeamFor('owner')).some((person) => person.id === added.member.id), false);
    // Someone who was already gone counts as removed: the list on the page then matches the records.
    assert.deepEqual(await removeMember(added.member.id), { ok: true });
  });
});

test('an answer that cannot be read is never taken for a save', async () => {
  const unconfirmed = { ok: false, problem: 'error.saveUnconfirmed' };
  const fresh = { name: 'Can', walletAddress: CAN, amountStroops: '70000000' };
  const answers = [
    () => new Response('not json', { status: 200 }),
    () => Response.json({ member: { id: '', ...fresh } }, { status: 201 }),
    () => Response.json({ member: { id: 'x', name: 'Can' } }, { status: 201 }),
    () => Response.json({}, { status: 500 }),
    () => {
      throw new TypeError('no connection');
    },
  ];
  for (const answer of answers) {
    await withTeamAddress(async () => {
      assert.deepEqual(await saveMember(null, fresh), unconfirmed);
      assert.deepEqual(await removeMember('x'), unconfirmed);
    }, answer);
  }
  await withTeamAddress(async () => {
    assert.deepEqual(await removeMember('x'), { ok: false, problem: 'error.cannotChange' });
  }, () => Response.json({ problem: 'error.cannotChange' }, { status: 400 }));
});

/* ------------------------------------------------------------------------ */
/* Every press is joined to its own call                                    */
/* ------------------------------------------------------------------------ */

/**
 * The checks above draw each screen with handlers that do nothing, so they
 * cannot see a button joined to the wrong handler. These read the tree a
 * drawing piece hands to React, before it is drawn: every `*View` keeps no
 * state, so it can be called as a plain function. The walk follows
 * `children` only and never calls a piece.
 */

/** The words inside an element, as written in the tree. */
function wordsIn(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(wordsIn).join('');
  return wordsIn(node.props?.children);
}

/** Every element of a tree that is handed a handler (a function named `on...`), with the words on it, in order. */
function withHandlers(node, found = []) {
  if (Array.isArray(node)) {
    for (const child of node) withHandlers(child, found);
    return found;
  }
  if (node === null || typeof node !== 'object' || node.props === undefined) return found;
  if (Object.entries(node.props).some(([name, value]) => /^on[A-Z]/.test(name) && typeof value === 'function')) {
    found.push({ words: wordsIn(node.props.children).trim(), props: node.props });
  }
  return withHandlers(node.props.children, found);
}

/** What a press calls, for each thing in the tree that can be pressed, by the words on it. */
function presses(tree) {
  return Object.fromEntries(withHandlers(tree).filter((found) => 'onClick' in found.props).map((found) => [found.words, found.props.onClick]));
}

test('"Pay everyone", "Sign once and pay", "Back to the list" and "Close" each call their own handler, and a held step offers no press', () => {
  for (const locale of LANGUAGES) {
    const onPay = () => 'pay';
    const onSign = () => 'sign';
    const onClose = () => 'close';
    const panel = (props) =>
      PayPanelView({ locale, gate: 'ready', lines: LINES, phase: view.AT_REST, wait: null, outsideLinks: true, nowMs: 0, onPay, onSign, onClose, ...props });
    const action = t('payout.action', locale);
    const close = t('payout.close', locale);

    assert.deepEqual(presses(panel({})), { [action]: onPay });
    assert.deepEqual(presses(panel({ gate: 'no-wallet' })), { [action]: onPay });
    assert.deepEqual(presses(panel({ phase: { kind: 'not-active', people: [LINES[1]] } })), { [action]: onPay });
    assert.deepEqual(presses(panel({ phase: { kind: 'rest', problem: 'declined', nobodyPaid: false } })), { [action]: onPay });
    assert.deepEqual(presses(panel({ phase: REVIEW })), { [t('payout.sign', locale)]: onSign, [t('payout.backToList', locale)]: onClose });
    assert.deepEqual(presses(panel({ phase: { kind: 'paid', lines: LINES, hash: HASH } })), { [close]: onClose });
    assert.deepEqual(presses(panel({ phase: { kind: 'check-first' } })), { [close]: onClose });
    assert.deepEqual(presses(panel({ phase: MAY_ARRIVE, nowMs: HOLD_ENDS_MS })), { [close]: onClose });
    // Held, and inside Tellop's preview: nothing on the panel can be pressed.
    assert.deepEqual(presses(panel({ phase: MAY_ARRIVE })), {});
    assert.deepEqual(presses(panel({ gate: 'preview' })), {});
  }
});

test('the list\'s buttons call the list\'s own handlers with that person, and each form is handed the right ones', () => {
  for (const locale of LANGUAGES) {
    const calls = [];
    const note = (name) => (...given) => {
      calls.push([name, ...given]);
    };
    const list = (props) =>
      TeamListView({
        locale,
        team: TEAM,
        canChange: true,
        resting: false,
        still: false,
        changing: null,
        asking: null,
        news: null,
        problem: null,
        onTry: note('try'),
        onAdded: note('added'),
        onChanged: note('changed'),
        onChange: note('change'),
        onAsk: note('ask'),
        onRemove: note('remove'),
        ...props,
      });
    /** Presses every button with these words, top to bottom, and says what was called. */
    const pressAll = (tree, words) => {
      calls.length = 0;
      for (const found of withHandlers(tree)) if (found.words === words && 'onClick' in found.props) found.props.onClick();
      return [...calls];
    };
    const forms = (tree) => withHandlers(tree).filter((found) => 'onSaved' in found.props).map((found) => found.props);

    assert.deepEqual(pressAll(list({}), t('team.change', locale)), [['change', 'a'], ['change', 'b'], ['change', 'c']]);
    assert.deepEqual(pressAll(list({}), t('team.remove', locale)), [['ask', 'a'], ['ask', 'b'], ['ask', 'c']]);
    // While the list asks about Deniz: that line's Remove removes Deniz, Keep takes the question back.
    const asking = list({ asking: 'b' });
    assert.deepEqual(pressAll(asking, t('team.remove', locale)), [['ask', 'a'], ['remove', TEAM[1]], ['ask', 'c']]);
    assert.deepEqual(pressAll(asking, t('team.keep', locale)), [['ask', null]]);
    // Someone who may only look has nothing to press.
    assert.deepEqual(withHandlers(list({ canChange: false })), []);

    // The form that adds a person tells the list of an added person; the form in a line tells it of a changed one.
    const [adds, ...others] = forms(list({}));
    assert.equal(others.length, 0);
    assert.equal(adds.person, null);
    assert.equal(adds.onCancel, undefined);
    calls.length = 0;
    adds.onSaved(TEAM[0]);
    adds.onTry();
    assert.deepEqual(calls, [['added', TEAM[0]], ['try']]);
    const [, changes] = forms(list({ changing: 'b' }));
    assert.equal(changes.person, TEAM[1]);
    calls.length = 0;
    changes.onSaved(TEAM[1]);
    changes.onCancel();
    changes.onTry();
    assert.deepEqual(calls, [['changed', TEAM[1]], ['change', null], ['try']]);
  }
});

test('the form\'s fields each change their own text, and Save and Cancel are what they say', () => {
  for (const locale of LANGUAGES) {
    const typed = { name: 'n', wallet: 'w', amount: 'a' };
    const texts = [];
    const onSubmit = () => 'submit';
    const onCancel = () => 'cancel';
    const form = TeamFormView({
      locale,
      ids: 'f',
      person: TEAM[1],
      text: typed,
      problems: NO_PROBLEMS,
      saveProblem: null,
      saving: false,
      still: false,
      onText: (next) => texts.push(next),
      onSubmit,
      onCancel,
    });
    // The form itself is what is sent: Save is its submit button and has no press of its own.
    assert.equal(form.type, 'form');
    assert.equal(form.props.onSubmit, onSubmit);
    assert.deepEqual(presses(form), { [t('team.cancel', locale)]: onCancel });
    const fields = withHandlers(form).filter((found) => 'onChange' in found.props);
    assert.deepEqual(fields.map((found) => found.props.id), ['f-name', 'f-amount', 'f-wallet']);
    for (const found of fields) found.props.onChange({ target: { value: `new ${found.props.id}` } });
    assert.deepEqual(texts, [
      { ...typed, name: 'new f-name' },
      { ...typed, amount: 'new f-amount' },
      { ...typed, wallet: 'new f-wallet' },
    ]);
  }
});

test('the wallet card\'s buttons connect, get test XLM and read the test XLM again, each for the connected wallet', () => {
  for (const locale of LANGUAGES) {
    const calls = [];
    const onConnect = () => 'connect';
    const card = (props) =>
      WalletCardView({
        locale,
        wallet: { kind: 'checking' },
        balance: { kind: 'reading' },
        fundingProblem: null,
        fundingOutcome: null,
        busy: false,
        connectWait: null,
        fundingWait: null,
        onConnect,
        onGetTestMoney: (address) => calls.push(['get', address]),
        onReadBalance: (address) => calls.push(['read', address]),
        ...props,
      });
    /** Presses the one button with these words and says what was called. */
    const press = (tree, words) => {
      calls.length = 0;
      const found = withHandlers(tree).filter((one) => one.words === words);
      assert.equal(found.length, 1, words);
      found[0].props.onClick();
      return [...calls];
    };
    const connected = { kind: 'connected', address: ME };

    assert.deepEqual(presses(card({ wallet: { kind: 'ready', problem: null } })), { [t('wallet.connect', locale)]: onConnect });
    assert.deepEqual(presses(card({ wallet: { kind: 'wrong-network', address: ME, busy: false } })), { [t('wallet.checkAgain', locale)]: onConnect });
    assert.deepEqual(press(card({ wallet: connected, balance: { kind: 'funded', testMoney: '5' } }), t('wallet.checkAgain', locale)), [['read', ME]]);
    assert.deepEqual(press(card({ wallet: connected, balance: { kind: 'not-funded' } }), t('wallet.getTestMoney', locale)), [['get', ME]]);
    assert.deepEqual(press(card({ wallet: connected, balance: { kind: 'problem', reason: 'unreachable' } }), t('wallet.tryAgain', locale)), [['read', ME]]);
    // No Varial, still looking, inside the preview, reading the test XLM: nothing can be pressed.
    for (const props of [{ wallet: { kind: 'missing' } }, {}, { wallet: { kind: 'preview' } }, { wallet: connected }]) {
      assert.deepEqual(withHandlers(card(props)), []);
    }
  }
});
