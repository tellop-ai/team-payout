/**
 * Paying a whole team in one payment step (`lib/stellar/team-payout.ts`),
 * against a stand-in Horizon.
 *
 * What is held here:
 *
 *  - Before anyone is paid, each receiver is asked about with one plain read. A
 *    wallet the network has not seen yet comes back by its address, as an
 *    ordinary answer: it cannot receive a payment, and it would stop the step.
 *  - The step holds one payment for each line, in the list's order, from the
 *    connected wallet, for the test network, unsigned. One signature covers
 *    them all.
 *  - A step holds 1 to 20 payments. A wrong count, address or amount is refused
 *    before the network is asked anything.
 *  - A wallet that holds less than the list sends away is told so before
 *    anything is built, so nobody signs a step that could only be refused.
 *  - The step says until when it can go through, and that limit is inside the
 *    step the wallet signs.
 *  - The signed step is sent once, with the kit's own `submitSigned`. When the
 *    network cannot make one of the payments it makes none, and names why.
 *
 * The stand-in (`tests/fixtures/stellar/fake-network.mjs`) replaces `fetch` in
 * this process only. Nothing reaches the network, and nothing is written to
 * the console.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Asset } from '@stellar/stellar-sdk';

import { problemWords } from '../app/stellar-problems.ts';
import { MESSAGES } from '../lib/i18n/index.js';
import { submitSigned } from '../lib/stellar/horizon.ts';
import { MAX_STROOPS, STELLAR_PROBLEMS } from '../lib/stellar/network.ts';
import { buildTeamPayment, checkReceivers } from '../lib/stellar/team-payout.ts';
import { TEAM_MOST } from '../lib/team/limits.js';
import {
  ENDPOINTS,
  HORIZON,
  PUBLIC_NAME,
  TESTNET_NAME,
  WALLET,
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

/** The wallet that pays and signs. */
const PAYER = WALLET.publicKey();

/** One more receiver than a step holds, each a different wallet. */
const TEAM = Array.from({ length: TEAM_MOST + 1 }, (_, place) => testAccount(100 + place));
const [ADA, DENIZ, MERT] = TEAM;

/** One test XLM, in stroops. */
const ONE = 10_000_000n;

/** `count` lines, each to a different wallet, each for one test XLM. */
function linesFor(count) {
  return TEAM.slice(0, count).map((receiver) => ({ to: receiver.publicKey(), stroops: ONE }));
}

/** Runs `check` against a fresh stand-in, then asserts the console stayed silent and every request was answered. */
async function withNetwork(check) {
  const network = installFakeNetwork();
  const quiet = captureConsole();
  try {
    await check(network);
  } finally {
    quiet.restore();
    network.restore();
  }
  assert.deepEqual(quiet.seen, [], 'nothing was written to the console');
  assert.deepEqual(network.unexpected, [], 'every request went to an address the stand-in answers');
}

/** The promises every request made here keeps. */
function assertPlainRead(request) {
  assert.equal(request.method, 'GET');
  assert.equal(request.credentials, 'omit');
  assert.equal(request.redirect, 'error');
  assert.equal(request.referrerPolicy, 'no-referrer');
  assert.deepEqual(Object.keys(request.headers), [], 'no header of its own');
  assert.equal(request.body, undefined);
}

/* ------------------------------------------------------------------------ */
/* Checking the receivers                                                   */
/* ------------------------------------------------------------------------ */

test('each receiver is asked about once, and a wallet the network has not seen comes back by its address', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${ADA.publicKey()}`, () => horizonAccount(ADA));
    network.horizon(`accounts/${DENIZ.publicKey()}`, () => horizonNotFound());
    network.horizon(`accounts/${MERT.publicKey()}`, () => horizonAccount(MERT, { testMoney: '0.0000000' }));

    // Deniz is in the list twice: one wallet, asked about once.
    const asked = [ADA, DENIZ, MERT, DENIZ].map((receiver) => receiver.publicKey());
    assert.deepEqual(await checkReceivers(asked, ENDPOINTS), { ok: true, notActive: [DENIZ.publicKey()] });

    assert.deepEqual(
      network.requests.map((request) => request.url).sort(),
      [ADA, DENIZ, MERT].map((receiver) => `${HORIZON}/accounts/${receiver.publicKey()}`).sort(),
    );
    for (const request of network.requests) assertPlainRead(request);
  });
});

test('when every receiver is active, nobody comes back', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${ADA.publicKey()}`, () => horizonAccount(ADA));
    assert.deepEqual(await checkReceivers([ADA.publicKey()], ENDPOINTS), { ok: true, notActive: [] });
  });
});

test('after the test network was cleared, every receiver comes back as not active, in the list’s order', async () => {
  await withNetwork(async (network) => {
    const three = [MERT, ADA, DENIZ];
    for (const receiver of three) network.horizon(`accounts/${receiver.publicKey()}`, () => horizonNotFound());
    const asked = three.map((receiver) => receiver.publicKey());
    assert.deepEqual(await checkReceivers(asked, ENDPOINTS), { ok: true, notActive: asked });
  });
});

test('a check takes 1 to 20 receivers: 0 and 21 are refused before anything is asked', async () => {
  await withNetwork(async (network) => {
    for (const receiver of TEAM) network.horizon(`accounts/${receiver.publicKey()}`, () => horizonAccount(receiver));
    const addresses = TEAM.map((receiver) => receiver.publicKey());

    assert.deepEqual(await checkReceivers([], ENDPOINTS), { ok: false, reason: 'invalid-payment-count' });
    assert.deepEqual(await checkReceivers(addresses.slice(0, TEAM_MOST + 1), ENDPOINTS), {
      ok: false,
      reason: 'invalid-payment-count',
    });
    assert.equal(network.requests.length, 0);

    assert.deepEqual(await checkReceivers(addresses.slice(0, 1), ENDPOINTS), { ok: true, notActive: [] });
    assert.deepEqual(await checkReceivers(addresses.slice(0, TEAM_MOST), ENDPOINTS), { ok: true, notActive: [] });
    assert.equal(network.requests.length, 1 + TEAM_MOST);
  });
});

test('a receiver that is not a wallet address is refused before anything is asked', async () => {
  await withNetwork(async (network) => {
    const good = ADA.publicKey();
    for (const bad of [good.toLowerCase(), `${good}A`, 'CAEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQTD2L', '', 42]) {
      assert.deepEqual(await checkReceivers([good, bad], ENDPOINTS), { ok: false, reason: 'invalid-address' }, String(bad));
    }
    assert.equal(network.requests.length, 0);
  });
});

test('a receiver the network could not answer about fails the whole check: it is named, never thrown', async () => {
  const cases = [
    [() => Promise.reject(new TypeError('fetch failed')), 'unreachable'],
    [() => new Response('upstream down', { status: 502 }), 'unreachable'],
    [() => new Response('{"status":429}', { status: 429 }), 'busy'],
    [() => new Response('<html>hello</html>', { status: 200 }), 'unexpected-answer'],
    [() => new Response('[]', { status: 200 }), 'unexpected-answer'],
  ];
  for (const [answer, reason] of cases) {
    await withNetwork(async (network) => {
      // Ada is active and Deniz is not: neither is reported while Mert is unknown.
      network.horizon(`accounts/${ADA.publicKey()}`, () => horizonAccount(ADA));
      network.horizon(`accounts/${DENIZ.publicKey()}`, () => horizonNotFound());
      network.horizon(`accounts/${MERT.publicKey()}`, answer);
      const asked = [ADA, DENIZ, MERT].map((receiver) => receiver.publicKey());
      assert.deepEqual(await checkReceivers(asked, ENDPOINTS), { ok: false, reason });
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Building the one step                                                    */
/* ------------------------------------------------------------------------ */

test('one step holds a payment for each line, in order, for the test network, and unsigned', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET, { sequence: '4294967296' }));
    const lines = [
      { to: ADA.publicKey(), stroops: 1_200_000_000n }, // 120 test XLM
      { to: DENIZ.publicKey(), stroops: 805_000_000n }, // 80.5 test XLM
      { to: MERT.publicKey(), stroops: 1n }, // the smallest amount there is
    ];
    const before = Math.floor(Date.now() / 1000);
    const built = await buildTeamPayment({ from: PAYER, lines }, ENDPOINTS);
    assert.equal(built.ok, true);
    assert.equal(built.total, 2_005_000_001n);
    assert.equal(built.feeLimit, 30_000n);

    const step = readBack(built.xdr);
    assert.equal(step.networkPassphrase, TESTNET_NAME);
    assert.equal(step.source, PAYER);
    assert.equal(step.sequence, '4294967297');
    assert.equal(step.signatures.length, 0);
    assert.equal(step.fee, '30000', 'the fee offered is for all three payments');
    assert.deepEqual(
      step.operations.map((operation) => [operation.type, operation.destination, operation.amount, operation.source]),
      [
        ['payment', ADA.publicKey(), '120.0000000', undefined],
        ['payment', DENIZ.publicKey(), '80.5000000', undefined],
        ['payment', MERT.publicKey(), '0.0000001', undefined],
      ],
    );
    for (const operation of step.operations) assert.equal(operation.asset.equals(Asset.native()), true);
    const expires = Number(step.timeBounds.maxTime);
    assert.ok(expires >= before + 300 && expires <= before + 300 + 5, `valid for five minutes, got ${expires - before}s`);
    assert.equal(step.timeBounds.minTime, '0', 'valid from now');
    // The limit the page is told is the one inside the step: after it the network refuses the step.
    assert.equal(built.validUntil, expires);

    // Building asks one thing only: the paying wallet's account. The receivers are `checkReceivers`' job.
    assert.deepEqual(network.requests.map((request) => request.url), [`${HORIZON}/accounts/${PAYER}`]);
    assertPlainRead(network.requests[0]);
  });
});

test('a step holds 1 to 20 payments: 0 and 21 are refused before anything is asked', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET));

    for (const count of [0, TEAM_MOST + 1]) {
      assert.deepEqual(
        await buildTeamPayment({ from: PAYER, lines: linesFor(count) }, ENDPOINTS),
        { ok: false, reason: 'invalid-payment-count' },
        `${count} lines`,
      );
    }
    assert.equal(network.requests.length, 0);

    for (const count of [1, TEAM_MOST]) {
      const built = await buildTeamPayment({ from: PAYER, lines: linesFor(count) }, ENDPOINTS);
      assert.equal(built.ok, true, `${count} lines`);
      assert.equal(readBack(built.xdr).operations.length, count);
      assert.equal(built.total, ONE * BigInt(count));
      assert.equal(built.feeLimit, 10_000n * BigInt(count));
    }
  });
});

test('the same wallet may be in the list twice, and the paying wallet may be in it too: each line is its own payment', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET));
    const lines = [
      { to: ADA.publicKey(), stroops: ONE },
      { to: ADA.publicKey(), stroops: 2n * ONE },
      { to: PAYER, stroops: 3n * ONE },
    ];
    const built = await buildTeamPayment({ from: PAYER, lines }, ENDPOINTS);
    assert.equal(built.ok, true);
    assert.deepEqual(
      readBack(built.xdr).operations.map((operation) => [operation.destination, operation.amount]),
      [
        [ADA.publicKey(), '1.0000000'],
        [ADA.publicKey(), '2.0000000'],
        [PAYER, '3.0000000'],
      ],
    );
  });
});

test('one wrong address or amount refuses the whole step before the network is asked', async () => {
  await withNetwork(async (network) => {
    const good = { to: ADA.publicKey(), stroops: ONE };
    const cases = [
      [{ from: PAYER.toLowerCase(), lines: [good] }, 'invalid-address'],
      [{ from: 'me', lines: [good] }, 'invalid-address'],
      [{ from: PAYER, lines: [good, { to: DENIZ.publicKey().toLowerCase(), stroops: ONE }] }, 'invalid-address'],
      [{ from: PAYER, lines: [good, { to: 'CAEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQSCIJBEEQTD2L', stroops: ONE }] }, 'invalid-address'],
      [{ from: PAYER, lines: [good, { to: DENIZ.publicKey(), stroops: 0n }] }, 'invalid-amount'],
      [{ from: PAYER, lines: [good, { to: DENIZ.publicKey(), stroops: -1n }] }, 'invalid-amount'],
      [{ from: PAYER, lines: [good, { to: DENIZ.publicKey(), stroops: MAX_STROOPS + 1n }] }, 'invalid-amount'],
      // An ordinary number is not a counted amount: money sums here are whole stroops, as a bigint.
      [{ from: PAYER, lines: [good, { to: DENIZ.publicKey(), stroops: 12.5 }] }, 'invalid-amount'],
      [{ from: PAYER, lines: [good, { to: DENIZ.publicKey(), stroops: '10000000' }] }, 'invalid-amount'],
      // Each line fits, and together they are one stroop more than the network can count.
      [{ from: PAYER, lines: [{ to: ADA.publicKey(), stroops: MAX_STROOPS }, { to: DENIZ.publicKey(), stroops: 1n }] }, 'invalid-amount'],
    ];
    for (const [request, reason] of cases) {
      assert.deepEqual(await buildTeamPayment(request, ENDPOINTS), { ok: false, reason }, reason);
    }
    assert.equal(network.requests.length, 0);
  });
});

test('a wallet that holds less than the list sends away is told before anything is built or signed', async () => {
  const lines = [
    { to: ADA.publicKey(), stroops: 120n * ONE },
    { to: DENIZ.publicKey(), stroops: 805_000_000n }, // 80.5
    { to: MERT.publicKey(), stroops: 1n },
  ];
  // The list sends 200.5000001 test XLM away. One of the smallest parts less, exactly that, and one more.
  const holding = (testMoney) => async (network) => {
    network.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET, { testMoney }));
    return buildTeamPayment({ from: PAYER, lines }, ENDPOINTS);
  };
  let answer;
  await withNetwork(async (network) => { answer = await holding('200.5000000')(network); });
  assert.deepEqual(answer, { ok: false, reason: 'not-enough-test-money' });
  await withNetwork(async (network) => { answer = await holding('0.0000000')(network); });
  assert.deepEqual(answer, { ok: false, reason: 'not-enough-test-money' });
  await withNetwork(async (network) => { answer = await holding('200.5000001')(network); });
  assert.equal(answer.ok, true, 'just enough is built: the network has the last word on what a wallet must keep');
  await withNetwork(async (network) => { answer = await holding('200.5000002')(network); });
  assert.equal(answer.ok, true);

  // A payment to the paying wallet itself takes nothing out of it, so it is not counted against what the wallet holds.
  await withNetwork(async (network) => {
    network.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET, { testMoney: '1.0000000' }));
    const own = [{ to: ADA.publicKey(), stroops: ONE }, { to: PAYER, stroops: 500n * ONE }];
    assert.equal((await buildTeamPayment({ from: PAYER, lines: own }, ENDPOINTS)).ok, true);
    const more = [{ to: ADA.publicKey(), stroops: ONE + 1n }, { to: PAYER, stroops: 500n * ONE }];
    assert.deepEqual(await buildTeamPayment({ from: PAYER, lines: more }, ENDPOINTS), { ok: false, reason: 'not-enough-test-money' });
  });

  // An answer that does not say what the wallet holds stops nothing here: the network decides when the step is sent.
  for (const balances of [undefined, 'none', [], [{ asset_type: 'native', balance: 'a lot' }], [{ asset_type: 'credit_alphanum4', balance: '1.0000000' }]]) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${PAYER}`, () => Response.json({ id: PAYER, sequence: '4294967296', balances }));
      assert.equal((await buildTeamPayment({ from: PAYER, lines }, ENDPOINTS)).ok, true, JSON.stringify(balances));
    });
  }
});

test('a request that is not a request, or a line that is not a line, is answered with a reason and never thrown', async () => {
  await withNetwork(async (network) => {
    const good = { to: ADA.publicKey(), stroops: ONE };
    for (const request of [null, undefined, 'pay', 7, [], {}, { from: PAYER }, { from: PAYER, lines: 'everyone' }]) {
      assert.deepEqual(await buildTeamPayment(request, ENDPOINTS), { ok: false, reason: 'invalid-payment-count' }, JSON.stringify(request));
    }
    for (const line of [null, undefined, 'Ada', 7, [], {}]) {
      assert.deepEqual(await buildTeamPayment({ from: PAYER, lines: [good, line] }, ENDPOINTS), { ok: false, reason: 'invalid-address' }, JSON.stringify(line));
    }
    assert.equal(network.requests.length, 0);
  });
});

test('the largest amount the network can count is still built, as one line or as a total', async () => {
  await withNetwork(async (network) => {
    network.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET, { testMoney: '922337203685.4775807' }));
    const whole = await buildTeamPayment({ from: PAYER, lines: [{ to: ADA.publicKey(), stroops: MAX_STROOPS }] }, ENDPOINTS);
    assert.equal(whole.ok, true);
    assert.equal(readBack(whole.xdr).operations[0].amount, '922337203685.4775807');

    const split = await buildTeamPayment(
      { from: PAYER, lines: [{ to: ADA.publicKey(), stroops: MAX_STROOPS - 1n }, { to: DENIZ.publicKey(), stroops: 1n }] },
      ENDPOINTS,
    );
    assert.equal(split.ok, true);
    assert.equal(split.total, MAX_STROOPS);
  });
});

test('a paying wallet the network has not seen is "not funded", and a network in trouble is named, never thrown', async () => {
  const cases = [
    [() => horizonNotFound(), 'not-funded'],
    [() => Promise.reject(new TypeError('fetch failed')), 'unreachable'],
    [() => new Response('upstream down', { status: 503 }), 'unreachable'],
    [() => new Response('{"status":429}', { status: 429 }), 'busy'],
    [() => new Response('<html>hello</html>', { status: 200 }), 'unexpected-answer'],
    [() => horizonAccount(WALLET, { sequence: 'soon' }), 'unexpected-answer'],
  ];
  for (const [answer, reason] of cases) {
    await withNetwork(async (network) => {
      network.horizon(`accounts/${PAYER}`, answer);
      assert.deepEqual(await buildTeamPayment({ from: PAYER, lines: linesFor(3) }, ENDPOINTS), { ok: false, reason });
    });
  }
});

/* ------------------------------------------------------------------------ */
/* Signing once and sending                                                 */
/* ------------------------------------------------------------------------ */

/** A step for three people, signed once by the paying wallet, the way Varial signs it. */
async function signedStep(networkName = TESTNET_NAME) {
  const setup = installFakeNetwork();
  try {
    setup.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET));
    const built = await buildTeamPayment({ from: PAYER, lines: linesFor(3) }, ENDPOINTS);
    assert.equal(built.ok, true);
    const signedXdr = signAs(WALLET, built.xdr, networkName);
    return { signedXdr, hash: readBack(built.xdr).hash().toString('hex') };
  } finally {
    setup.restore();
  }
}

test('one signature covers every payment: the signed step is sent once, and its reference comes back', async () => {
  const { signedXdr, hash } = await signedStep();
  assert.equal(readBack(signedXdr).signatures.length, 1);
  assert.equal(readBack(signedXdr).operations.length, 3);
  await withNetwork(async (network) => {
    network.horizon('transactions', () => horizonTransaction(hash));
    assert.deepEqual(await submitSigned(signedXdr, ENDPOINTS), { ok: true, hash });
    assert.equal(network.requests.length, 1);
    assert.deepEqual([...new URLSearchParams(network.requests[0].body).entries()], [['tx', signedXdr]]);
  });
});

test('when one payment cannot happen the network makes none, and the reason is named', async () => {
  const { signedXdr, hash } = await signedStep();
  const cases = [
    // The second receiver is not active: nobody is paid.
    [['op_success', 'op_no_destination', 'op_success'], 'destination-not-funded'],
    // The paying wallet runs out at the third payment: nobody is paid.
    [['op_success', 'op_success', 'op_underfunded'], 'not-enough-test-money'],
  ];
  for (const [operations, reason] of cases) {
    await withNetwork(async (network) => {
      network.horizon('transactions', () => horizonTransactionFailed({ transaction: 'tx_failed', operations }));
      assert.deepEqual(await submitSigned(signedXdr, ENDPOINTS), {
        ok: false,
        reason,
        hash,
        codes: { transaction: 'tx_failed', operations },
      });
    });
  }
});

test('a step signed for another network, or by another wallet, is never sent', async () => {
  const forMain = await signedStep(PUBLIC_NAME);
  const setup = installFakeNetwork();
  setup.horizon(`accounts/${PAYER}`, () => horizonAccount(WALLET));
  const built = await buildTeamPayment({ from: PAYER, lines: linesFor(2) }, ENDPOINTS);
  setup.restore();
  await withNetwork(async (network) => {
    for (const signedXdr of [forMain.signedXdr, built.xdr, signAs(ADA, built.xdr)]) {
      assert.deepEqual(await submitSigned(signedXdr, ENDPOINTS), { ok: false, reason: 'not-signed-for-testnet' });
    }
    assert.equal(network.requests.length, 0);
  });
});

/* ------------------------------------------------------------------------ */
/* The reason this app adds                                                 */
/* ------------------------------------------------------------------------ */

test('the reason for a wrong count is one of the library’s reasons, and its words name the limit in every language', () => {
  assert.ok(STELLAR_PROBLEMS.includes('invalid-payment-count'));
  for (const locale of Object.keys(MESSAGES)) {
    const words = problemWords('invalid-payment-count', locale);
    assert.notEqual(words, problemWords('unexpected-answer', locale), `${locale} has no words of its own`);
    assert.match(words, new RegExp(`\\b${TEAM_MOST}\\b`), `${locale} does not name the limit`);
  }
});
