import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';

const googleJwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const sessionCookie = '__Host-storyboard';
const nonceCookie = '__Host-storyboard-nonce';
const sessionAge = 8 * 60 * 60;
const sessionAudience = 'storyboard-web';

function cookieValue(request, name) {
  return request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='))?.slice(name.length + 1);
}

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
}

export function authConfigured(env) {
  return env.GOOGLE_CLIENT_ID?.endsWith('.apps.googleusercontent.com') && env.SESSION_SECRET?.length >= 32;
}

export function beginSignIn(request, env) {
  const existingNonce = cookieValue(request, nonceCookie);
  const nonce = /^[a-f0-9-]{36}$/.test(existingNonce ?? '') ? existingNonce : crypto.randomUUID();
  return {
    data: { clientId: env.GOOGLE_CLIENT_ID, nonce },
    cookie: cookie(nonceCookie, nonce, 600),
  };
}

export async function verifyGoogle(request, credential, env, keys = googleJwks) {
  const nonce = cookieValue(request, nonceCookie);
  if (!nonce || typeof credential !== 'string' || credential.length > 8192) return null;
  try {
    const { payload } = await jwtVerify(credential, keys, {
      algorithms: ['RS256'],
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: env.GOOGLE_CLIENT_ID,
      requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
      maxTokenAge: '10 minutes',
      clockTolerance: 5,
    });
    if (payload.nonce !== nonce || payload.email_verified !== true ||
        typeof payload.email !== 'string' || !payload.email || !payload.sub ||
        (payload.azp && payload.azp !== env.GOOGLE_CLIENT_ID)) return null;
    return { id: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}

export async function sessionCookies(user, env) {
  const token = await new SignJWT({ email: user.email }).setSubject(user.id)
    .setProtectedHeader({ alg: 'HS256' }).setIssuer(sessionAudience).setAudience(sessionAudience)
    .setIssuedAt().setExpirationTime(`${sessionAge}s`)
    .sign(new TextEncoder().encode(env.SESSION_SECRET));
  return [cookie(sessionCookie, token, sessionAge), cookie(nonceCookie, '', 0)];
}

export async function sessionUser(request, env) {
  const token = cookieValue(request, sessionCookie);
  if (!token || !authConfigured(env)) return null;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(env.SESSION_SECRET), {
      algorithms: ['HS256'],
      issuer: sessionAudience,
      audience: sessionAudience,
      requiredClaims: ['sub', 'exp'],
    });
    return { id: payload.sub, email: payload.email };
  } catch {
    return null;
  }
}

export function logoutCookie() {
  return cookie(sessionCookie, '', 0);
}
