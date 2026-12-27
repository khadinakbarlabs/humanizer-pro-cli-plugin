import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, lstat, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, buildOperation, validateCallback, validateTokens, parseRpc, validateResult, Store, callTool, login, readInput, VERSION } from '../skills/humanize-text/scripts/client.mjs';

test('CLI help and version aliases do not trigger authentication or operations', () => {
  assert.deepEqual(parseArgs(['--help']), { command: 'help' });
  assert.deepEqual(parseArgs(['-h']), { command: 'help' });
  assert.deepEqual(parseArgs(['--version']), { command: 'version' });
  assert.deepEqual(parseArgs(['-v']), { command: 'version' });
  assert.throws(() => parseArgs(['--version', '--consent']), /Unknown/);
});

test('CLI and plugin release identities stay synchronized and require no install hooks', async () => {
  const root = new URL('../', import.meta.url);
  const load = async path => JSON.parse(await readFile(new URL(path, root), 'utf8'));
  const npm = await load('package.json');
  const claude = await load('.claude-plugin/plugin.json');
  const codex = await load('.codex-plugin/plugin.json');
  for (const manifest of [npm, claude, codex]) assert.equal(manifest.version, VERSION);
  assert.equal(npm.bin['humanizer-pro'], 'skills/humanize-text/scripts/humanizer-pro.mjs');
  assert.equal(npm.private, true);
  assert.equal(npm.dependencies, undefined);
  assert.ok(!npm.files.includes('docs/'), 'Standalone package must not sweep unrelated development documents');
  assert.ok(!npm.files.some(path => /assets|plugin\.json/.test(path)), 'Standalone CLI does not need provider manifests or image assets');
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(npm.scripts?.[hook], undefined);
  for (const manifest of [claude, codex]) {
    assert.equal(manifest.mcpServers, undefined);
    assert.equal(manifest.apps, undefined);
    assert.equal(manifest.hooks, undefined);
  }
});

test('validate each operation contract without requiring an absent scan authentication field', () => {
  const scan = { aiScore: 20, humanScore: 80, verdict: 'Mostly human-like estimate', indicator: 'CLEAR', wordCount: 20 };
  assert.deepEqual(validateResult('scan_ai_detection', scan), { ...scan, uncertaintyNotice: 'Automated detection is uncertain and can be wrong. This estimate does not prove who wrote the text.' });
  assert.throws(() => validateResult('scan_ai_detection', { ...scan, aiScore: 101 }), /Invalid/);
  assert.throws(() => validateResult('scan_ai_detection', { ...scan, wordCount: -1 }), /Invalid/);
  assert.throws(() => validateResult('humanize_text', { isAuthenticated: true }), /Invalid/);
  assert.throws(() => validateResult('check_word_balance', { totalAvailable: 10 }), /Invalid/);
  const balance = { planType: 'FREE', subscriptionRemaining: 0, purchasedCredits: 0, totalAvailable: 0 };
  assert.deepEqual(validateResult('check_word_balance', balance), balance);
  const older = { ...balance, isAuthenticated: true, planLimit: 0 };
  assert.deepEqual(validateResult('check_word_balance', older), older);
});

// The structuredContent the service returns today for a completed, charged rewrite.
const liveRewrite = { humanizedText: 'Our team meets on Friday.', wordCount: 5, readabilityScore: 80, mode: 'stealth', wordsRemaining: 995, passesRun: 1 };

test('a completed rewrite from the current service is returned with a review notice', () => {
  const result = validateResult('humanize_text', liveRewrite);
  assert.match(result.reviewNotice, /facts/);
  assert.deepEqual({ ...result, reviewNotice: undefined }, { ...liveRewrite, reviewNotice: undefined });
  assert.equal(result.usageNotice, undefined);
  assert.equal(validateResult('humanize_text', { ...liveRewrite, reviewNotice: 'Service notice.' }).reviewNotice, 'Service notice.');
});

test('a charged rewrite is never discarded because usage details are missing or malformed', () => {
  const { humanizedText } = liveRewrite;
  for (const details of [{}, { wordCount: -1, mode: 'stealth' }, { ...liveRewrite, wordsRemaining: 'many' }]) {
    const result = validateResult('humanize_text', { ...details, humanizedText });
    assert.equal(result.humanizedText, humanizedText);
    assert.match(result.usageNotice, /balance/);
    assert.notEqual(result.wordCount, -1);
    assert.notEqual(result.wordsRemaining, 'many');
  }
  for (const humanizedText of [undefined, '', '   ', 5]) assert.throws(() => validateResult('humanize_text', { ...liveRewrite, humanizedText }), /Invalid/);
});

test('one rewrite call delivers the paid text end to end', async () => {
  let calls = 0;
  const fakeFetch = async () => {
    calls++;
    if (calls === 1) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18' } }), { headers: { 'content-type': 'application/json' } });
    if (calls === 2) return new Response(null, { status: 202 });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { content: [], structuredContent: liveRewrite } }), { headers: { 'content-type': 'application/json' } });
  };
  const result = await callTool('token', { name: 'humanize_text', arguments: { text: 'A draft.', mode: 'stealth' } }, fakeFetch);
  assert.equal(result.humanizedText, liveRewrite.humanizedText);
  assert.equal(calls, 3);
});

test('rewrite and analysis require explicit processing consent; no implicit operation', () => {
  assert.throws(() => buildOperation(parseArgs(['rewrite']), 'A draft.'), /consent/);
  assert.throws(() => buildOperation(parseArgs(['analyze']), 'A draft.'), /consent/);
  assert.deepEqual(buildOperation(parseArgs(['balance']), ''), { name: 'check_word_balance', arguments: {} });
  assert.throws(() => parseArgs(['purchase']), /Unknown/);
  assert.throws(() => parseArgs(['rewrite', '--token', 'secret']), /Unknown/);
});
test('bounded text, modes and styles; exact text preserved', () => {
  const text = '  Our team meets tomorrow.\n';
  assert.deepEqual(buildOperation(parseArgs(['rewrite', '--consent', '--mode', 'academic']), text), { name: 'humanize_text', arguments: { text, mode: 'academic' } });
  assert.throws(() => buildOperation(parseArgs(['rewrite', '--consent', '--mode', 'academic', '--style', 'creative']), text), /Stealth/);
  assert.throws(() => buildOperation(parseArgs(['rewrite', '--consent']), ' '.repeat(20)), /blank/);
  assert.throws(() => buildOperation(parseArgs(['analyze', '--consent']), 'x'.repeat(12001)), /12,000/);
  assert.throws(() => parseArgs(['rewrite', '--consent', '--mode', 'translate']), /mode/);
});
test('OAuth callback requires exact path, method and unpredictable matching state', () => {
  const redirect = 'http://127.0.0.1:6274/callback';
  assert.equal(validateCallback('/callback?state=expected&code=good', 'GET', 'expected', redirect), 'good');
  assert.throws(() => validateCallback('/callback?state=wrong&code=good', 'GET', 'expected', redirect), /state/);
  assert.throws(() => validateCallback('/other?state=expected&code=good', 'GET', 'expected', redirect), /callback/);
  assert.throws(() => validateCallback('/callback?state=expected&code=good', 'POST', 'expected', redirect), /callback/);
  assert.throws(() => validateCallback('/callback?state=expected&error=access_denied', 'GET', 'expected', redirect), /declined/);
  assert.throws(() => validateCallback('/callback?state=expected&state=expected&code=good', 'GET', 'expected', redirect), /callback/);
});
test('token response must be complete and may not expand consented scopes', () => {
  const tokens = { access_token: 'test-access', refresh_token: 'test-refresh', token_type: 'Bearer', expires_in: 3600, scope: 'balance' };
  assert.equal(validateTokens(tokens, ['balance']).access_token, 'test-access');
  assert.throws(() => validateTokens({ ...tokens, scope: 'balance email' }, ['balance']), /permission/);
  assert.throws(() => validateTokens({ ...tokens, expires_in: -1 }, ['balance']), /Invalid/);
  assert.throws(() => validateTokens({ ...tokens, access_token: '' }, ['balance']), /Invalid/);
});
test('RPC supports JSON and SSE, matches id and propagates errors', () => {
  assert.deepEqual(parseRpc('{"jsonrpc":"2.0","id":2,"result":{"ok":true}}', 2, 'application/json'), { ok: true });
  assert.deepEqual(parseRpc('event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n', 2, 'text/event-stream'), { ok: true });
  assert.throws(() => parseRpc('{"jsonrpc":"2.0","id":3,"result":{}}', 2, 'application/json'), /matching/);
  assert.throws(() => parseRpc('{"jsonrpc":"2.0","id":2,"error":{"message":"private-secret"}}', 2, 'application/json'), e => !e.message.includes('private-secret'));
});
test('credential store is private, atomic and serializes commands', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'humanizer-cli-test-'));
  try {
    const store = new Store(join(dir, 'private'));
    await store.prepare();
    await store.save({ test: true });
    assert.deepEqual(await store.load(), { test: true });
    assert.equal((await lstat(store.file)).mode & 0o777, 0o600);
    assert.equal((await lstat(store.dir)).mode & 0o777, 0o700);
    const unlock = await store.lock();
    await assert.rejects(store.lock(), /Another/);
    await unlock();
    await store.clear();
    await assert.rejects(readFile(store.file), /ENOENT/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('no retries after rejected charged call; no tokens or server body in error', async () => {
  let calls = 0;
  const fakeFetch = async () => {
    calls++;
    if (calls === 1) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18' } }), { headers: { 'content-type': 'application/json' } });
    if (calls === 2) return new Response(null, { status: 202 });
    return new Response('private-secret', { status: 500 });
  };
  await assert.rejects(callTool('private-token', { name: 'humanize_text', arguments: { text: 'A draft.', mode: 'stealth' } }, fakeFetch), e => /500/.test(e.message) && !e.message.includes('private-'));
  assert.equal(calls, 3);
});

test('a reply that ends without a result advises checking history and balance', () => {
  assert.throws(() => parseRpc('', 2, 'text/event-stream'), /history and balance/);
  assert.throws(() => parseRpc('{"jsonrpc"', 2, 'application/json'), /history and balance/);
});

test('a rewrite waits longer than the 180-second service limit; other calls stay at 60 seconds', async t => {
  const waits = [];
  t.mock.method(AbortSignal, 'timeout', ms => { waits.push(ms); return new AbortController().signal; });
  const respond = id => new Response(JSON.stringify({ jsonrpc: '2.0', id, result: id === 1 ? { protocolVersion: '2025-06-18' } : { isError: true } }), { headers: { 'content-type': 'application/json' } });
  for (const name of ['humanize_text', 'scan_ai_detection']) {
    let calls = 0;
    await assert.rejects(callTool('token', { name, arguments: { text: 'A draft.' } }, async () => [respond(1), new Response(null, { status: 202 }), respond(2)][calls++]), /could not complete/);
  }
  assert.ok(waits[2] > 180_000);
  assert.deepEqual([...waits.slice(0, 2), ...waits.slice(3)], [60_000, 60_000, 60_000, 60_000, 60_000]);
});

test('reject invalid UTF-8 instead of silently replacing draft characters', async () => {
  async function* invalid() { yield Buffer.from([0xff]); }
  await assert.rejects(readInput(undefined, invalid()), /UTF-8/);
});

test('successful browser callback completes token exchange and closes server', { timeout: 5000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'humanizer-cli-oauth-test-'));
  let callbackPromise;
  const fakeFetch = async (url, options) => {
    assert.equal(new URL(url).origin, 'https://texthumanizer.pro');
    if (url.endsWith('/register')) {
      const body = JSON.parse(options.body);
      assert.equal(body.token_endpoint_auth_method, 'none');
      assert.deepEqual(body.redirect_uris, ['http://127.0.0.1:6274/callback']);
      return new Response(JSON.stringify({ client_id: 'test-client' }));
    }
    assert.ok(url.endsWith('/token'));
    assert.equal(options.body.get('client_id'), 'test-client');
    assert.equal(options.body.get('code'), 'test-code');
    assert.ok(options.body.get('code_verifier').length >= 43);
    return new Response(JSON.stringify({ access_token: 'test-access', refresh_token: 'test-refresh', token_type: 'Bearer', expires_in: 3600, scope: 'balance' }));
  };
  try {
    const store = new Store(join(dir, 'private'));
    await login(store, ['balance'], message => {
      if (!message.startsWith('Open this')) return;
      const authorize = new URL(message.split('\n')[1]);
      assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
      const callback = new URL('http://127.0.0.1:6274/callback');
      callback.searchParams.set('state', authorize.searchParams.get('state'));
      callback.searchParams.set('code', 'test-code');
      callbackPromise = fetch(callback).then(r => r.text());
    }, undefined, fakeFetch);
    assert.match(await callbackPromise, /sign-in received/);
    assert.equal((await store.load()).scope, 'balance');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
