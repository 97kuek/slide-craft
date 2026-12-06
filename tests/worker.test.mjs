import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { makeLocalDatabase } from '../scripts/preview.mjs';

const origin = 'https://board.example.org';
const firstEmail = 'tester@example.org';
const env = {
  GOOGLE_CLIENT_ID: 'test-client.apps.googleusercontent.com',
  SESSION_SECRET: 'a-test-only-secret-which-is-long-enough-for-hmac',
};
const { publicKey, privateKey } = await generateKeyPair('RS256');

async function harness(t, ai) {
  const db = await makeLocalDatabase();
  t.after(() => db.close());
  const { createWorker } = await import('../web/worker.js');
  const worker = createWorker(publicKey);
  return (path, options) => worker.fetch(new Request(origin + path, options), {
    ...env, DB: db, AI: ai, ASSETS: { fetch: () => new Response('asset') },
  });
}

function post(body, cookie, from = origin) {
  return {
    method: 'POST',
    headers: { origin: from, 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  };
}

async function signIn(fetchWorker, email = firstEmail, overrides = {}) {
  const challenge = await fetchWorker('/api/session');
  const { nonce } = await challenge.json();
  const credential = await new SignJWT({ email, email_verified: true, nonce, ...overrides })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer('https://accounts.google.com').setAudience(env.GOOGLE_CLIENT_ID)
    .setSubject('google-user-' + email).setIssuedAt().setExpirationTime('5m').sign(privateKey);
  return fetchWorker('/api/login', post({ credential }, challenge.headers.get('set-cookie').split(';')[0]));
}

test('an authorized Google account receives a secure session and can access the template assets', async (t) => {
  const fetchWorker = await harness(t);
  const login = await signIn(fetchWorker);
  assert.equal(login.status, 200);
  const cookie = login.headers.getSetCookie().find(value => value.startsWith('__Host-storyboard='));
  assert.match(cookie, /; Secure; HttpOnly; SameSite=Strict/);
  const headers = { cookie: cookie.split(';')[0] };
  assert.equal((await (await fetchWorker('/api/session', { headers })).json()).email, firstEmail);
  assert.equal((await fetchWorker('/slide-kit/templates.json', { headers })).status, 200);
});

test('unverified, nonce-mismatched and anonymous users cannot use AI', async (t) => {
  const fetchWorker = await harness(t);
  assert.equal((await signIn(fetchWorker, firstEmail, { email_verified: false })).status, 403);
  assert.equal((await signIn(fetchWorker, firstEmail, { nonce: 'other' })).status, 403);
  assert.equal((await fetchWorker('/api/ai', post({}, ''))).status, 401);
  assert.equal((await fetchWorker('/slide-kit/templates.json')).status, 401);
});

test('AI returns only valid field proposals to the signed-in caller on the same origin', async (t) => {
  const fields = [{ id: 'title', label: 'タイトル', value: '旧タイトル' }];
  let modelOutput = '{"edits":[{"id":"title","value":"新タイトル"}]}';
  const fetchWorker = await harness(t, { run: async () => ({ response: modelOutput }) });
  const login = await signIn(fetchWorker);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const request = { instruction: '短く', fields };
  assert.equal((await fetchWorker('/api/ai', post(request, cookie, 'https://other.example.org'))).status, 403);
  const result = await fetchWorker('/api/ai', post(request, cookie));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { edits: [{ id: 'title', value: '新タイトル' }] });
  modelOutput = '{"edits":[{"id":"invented","value":"新タイトル"}]}';
  assert.equal((await fetchWorker('/api/ai', post(request, cookie))).status, 502);
});

test('new Google users get isolated workspaces and stale revisions cannot overwrite a draft', async (t) => {
  const fetchWorker = await harness(t);
  const first = await signIn(fetchWorker);
  const second = await signIn(fetchWorker, 'other@example.org');
  assert.equal(second.status, 200);
  const owner = first.headers.getSetCookie()[0].split(';')[0];
  const stranger = second.headers.getSetCookie()[0].split(';')[0];
  const draft = { name: '下書き.html', html: '<section class="slide"></section>' };
  const created = await fetchWorker('/api/decks', post(draft, owner));
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const path = '/api/decks/' + id;
  assert.equal((await fetchWorker(path, { headers: { cookie: stranger } })).status, 404);
  assert.deepEqual(await (await fetchWorker('/api/decks', { headers: { cookie: stranger } })).json(), []);
  const edit = { ...post({ ...draft, revision: 1 }, owner), method: 'PUT' };
  assert.equal((await fetchWorker(path, edit)).status, 200);
  assert.equal((await fetchWorker(path, edit)).status, 409);
});

test('AI daily quota is limited per Google account', async (t) => {
  const fetchWorker = await harness(t, { run: async () => ({ response: '{"edits":[]}' }) });
  const login = await signIn(fetchWorker);
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const request = { instruction: '短く', fields: [{ id: 'title', label: 'タイトル', value: 'タイトル' }] };
  for (let count = 0; count < 5; count++) {
    assert.equal((await fetchWorker('/api/ai', post(request, cookie))).status, 200);
  }
  assert.equal((await fetchWorker('/api/ai', post(request, cookie))).status, 429);
});
