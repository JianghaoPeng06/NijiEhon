import '../auth-config.js';

export async function verifiedOrderUser(request) {
  const authorization = request.headers.get('Authorization');
  if (!authorization || !/^Bearer [A-Za-z0-9._-]+$/.test(authorization)) return null;
  const { supabaseUrl, publishableKey } = globalThis.NIJI_AUTH_CONFIG;
  const response = await fetch(new URL('/auth/v1/user', supabaseUrl), {
    headers: { Authorization: authorization, apikey: publishableKey }, signal: AbortSignal.timeout(8000)
  });
  if ([400, 401, 403].includes(response.status)) return null;
  if (!response.ok) throw new Error('Account verification is unavailable.');
  const user = await response.json();
  return user.id && user.email && user.email_confirmed_at ? { id: user.id, email: user.email } : null;
}
