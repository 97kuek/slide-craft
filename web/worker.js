import { authConfigured, beginSignIn, logoutCookie, sessionCookies, sessionUser, verifyGoogle } from './auth.js';
import { suggestEdits, suggestSkill, validAiRequest } from './ai.js';
import { createSkill, deleteSkill, listSkills, readSkill, skillIdPattern, updateSkill, validSkill } from './skills.js';
import { createDeck, deleteDeck, listDecks, readDeck, registerAccount, updateDeck, useAiQuota } from './workspace.js';

const maxDraftBytes = 1024 * 1024;
const publicPaths = new Set(['/', '/index.html', '/privacy.html', '/styles.css', '/board.css', '/board.js', '/skills-ui.js', '/app.js', '/document.js', '/resources.js']);
const headers = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
  'content-security-policy': [
    "default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
    "script-src 'self' https://accounts.google.com/gsi/client",
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    "connect-src 'self' https://accounts.google.com/gsi/",
    "frame-src 'self' https://accounts.google.com/gsi/",
    "img-src 'self' data: blob: https://accounts.google.com",
    "form-action 'self'",
  ].join('; '),
};

function json(data, status = 200, cookies = []) {
  const response = new Headers(headers);
  for (const value of cookies) response.append('set-cookie', value);
  return Response.json(data, { status, headers: response });
}

const error = (message, status) => json({ error: message }, status);

async function readJson(request, maxBytes) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '') ||
      Number(request.headers.get('content-length')) > maxBytes || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  const contents = [];
  let count = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    count += value.byteLength;
    if (count > maxBytes) {
      await reader.cancel();
      return null;
    }
    contents.push(decoder.decode(value, { stream: true }));
  }
  try {
    return JSON.parse(contents.join('') + decoder.decode());
  } catch {
    return null;
  }
}

async function deckApi(request, env, owner, path) {
  if (request.method === 'GET' && path === '/api/decks') return json(await listDecks(env.DB, owner));
  const id = path.match(/^\/api\/decks\/([0-9a-f-]{36})$/)?.[1];
  if (id && request.method === 'GET') {
    const deck = await readDeck(env.DB, owner, id);
    return deck ? json(deck) : error('資料が見つかりません。', 404);
  }
  if (id && request.method === 'DELETE') {
    return await deleteDeck(env.DB, owner, id) ? json({ deleted: true }) : error('資料が見つかりません。', 404);
  }
  const creating = path === '/api/decks' && request.method === 'POST';
  if (!creating && !(id && request.method === 'PUT')) return error('資料が見つかりません。', 404);
  const body = await readJson(request, maxDraftBytes * 2);
  if (typeof body?.html !== 'string' || !body.html || new TextEncoder().encode(body.html).length > maxDraftBytes ||
      typeof body?.name !== 'string' || !body.name.trim() || body.name.length > 240 ||
      (!creating && (!Number.isSafeInteger(body.revision) || body.revision < 1))) {
    return error('保存できるHTMLは1 MBまでです。ファイル名と資料の内容を確認してください。', 400);
  }
  if (creating) {
    const created = await createDeck(env.DB, owner, body.name.trim(), body.html);
    return created ? json(created, 201) : error('個人の資料一覧は100件までです。', 409);
  }
  const updated = await updateDeck(env.DB, owner, id, { ...body, name: body.name.trim() });
  if (updated) return json(updated);
  return await readDeck(env.DB, owner, id)
    ? error('別の画面で資料が更新されました。HTMLを書き出してから、最新版を開き直してください。', 409)
    : error('資料が見つかりません。', 404);
}

async function skillApi(request, env, owner, path) {
  const db = env.DB;
  const listing = path === '/api/skills';
  const id = path.split('/').at(-1);
  const item = !listing && skillIdPattern.test(id);
  if (listing && request.method === 'GET') return json(await listSkills(db, owner));
  if (item && request.method === 'GET') {
    const skill = await readSkill(db, owner, id);
    return skill ? json(skill) : error('スキルが見つかりません。', 404);
  }
  if (item && request.method === 'DELETE') {
    return await deleteSkill(db, owner, id) ? json({ deleted: true }) : error('スキルが見つかりません。', 404);
  }
  const creating = listing && request.method === 'POST';
  const suggesting = path === '/api/skills/suggest' && request.method === 'POST';
  const revising = item && request.method === 'PUT';
  if (!creating && !suggesting && !revising) return error('スキルが見つかりません。', 404);
  const body = await readJson(request, 64 * 1024);
  if (!validSkill(body)) return error('スキル名は80文字、本文は12,000文字までです。', 400);

  if (suggesting) {
    if (typeof body.instruction !== 'string' || !body.instruction.trim() || body.instruction.length > 2000) {
      return error('AIへの修正指示を2,000文字以内で入力してください。', 400);
    }
    if (!env.AI) return error('AIの設定が完了していません。', 503);
    if (!await useAiQuota(db, owner)) return error('本日のAI利用上限に達しました。', 429);
    try {
      return json(await suggestSkill(env.AI, env.AI_MODEL, body));
    } catch {
      return error('AIから修正案を受け取れませんでした。指示を変えてお試しください。', 502);
    }
  }
  if (creating) {
    const created = await createSkill(db, owner, body);
    return created ? json(created, 201) : error('マイスキルは50件までです。', 409);
  }
  if (!Number.isSafeInteger(body.revision) || body.revision < 1) {
    return error('スキルを開き直してください。', 400);
  }
  const updated = await updateSkill(db, owner, id, body);
  if (updated) return json(updated);
  return await readSkill(db, owner, id)
    ? error('別の画面でスキルが更新されました。最新版を開き直してください。', 409)
    : error('スキルが見つかりません。', 404);
}

export function createWorker(googleKeys) {
  return {
    async fetch(request, env) {
      const url = new URL(request.url);
      const path = url.pathname;
      const isApi = path.startsWith('/api/');
      if (isApi && request.method !== 'GET' && request.headers.get('origin') !== url.origin) {
        return error('このリクエストは受け付けられません。', 403);
      }

      try {
        const user = await sessionUser(request, env);
        if (path === '/api/session' && request.method === 'GET') {
          if (user) return json({ email: user.email });
          if (!authConfigured(env) || !env.DB) return error('Googleログインの設定がまだ完了していません。', 503);
          const challenge = beginSignIn(request, env);
          return json(challenge.data, 200, [challenge.cookie]);
        }
        if (path === '/api/login' && request.method === 'POST') {
          if (!authConfigured(env) || !env.DB) return error('Googleログインの設定がまだ完了していません。', 503);
          const body = await readJson(request, 10 * 1024);
          const account = await verifyGoogle(request, body?.credential, env, googleKeys);
          if (!account) return error('Googleログインを確認できませんでした。もう一度お試しください。', 403);
          await registerAccount(env.DB, account);
          return json({ email: account.email }, 200, await sessionCookies(account, env));
        }
        if (path === '/api/logout' && request.method === 'POST') {
          return json({ signedOut: true }, 200, [logoutCookie()]);
        }
        if ((isApi || (!publicPaths.has(path) && !path.startsWith('/icons/'))) && !user) return error('Googleでログインしてください。', 401);
        if (path === '/api/ai' && request.method === 'POST') {
          const body = await readJson(request, 64 * 1024);
          if (!validAiRequest(body)) return error('AIへの指示とスライドの文字数を確認してください。', 400);
          const skill = body.skillId ? await readSkill(env.DB, user.id, body.skillId) : null;
          if (body.skillId && !skill) return error('選択したスキルが見つかりません。', 404);
          if (!env.AI) return error('AIの設定が完了していません。', 503);
          if (!await useAiQuota(env.DB, user.id)) return error('本日のAI利用上限に達しました。', 429);
          try {
            return json(await suggestEdits(env.AI, env.AI_MODEL, body, skill));
          } catch {
            return error('AIから修正案を受け取れませんでした。指示を変えてお試しください。', 502);
          }
        }
        if (path === '/api/decks' || path.startsWith('/api/decks/')) return await deckApi(request, env, user.id, path);
        if (path === '/api/skills' || path.startsWith('/api/skills/')) return await skillApi(request, env, user.id, path);
        if (isApi) return error('この機能は見つかりません。', 404);

        const assetRequest = path === '/' ? new Request(new URL('/index.html', url), request) : request;
        const asset = await env.ASSETS.fetch(assetRequest);
        const assetHeaders = new Headers(asset.headers);
        for (const [name, value] of Object.entries(headers)) assetHeaders.set(name, value);
        return new Response(asset.body, { status: asset.status, headers: assetHeaders });
      } catch {
        return error('処理できませんでした。時間をおいてもう一度お試しください。', 500);
      }
    },
  };
}

export default createWorker();
