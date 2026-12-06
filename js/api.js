// Thin client for the Endo-Warrior API. Stores only the server address and session token on this device.
const SESSION_KEY = 'endo-warrior:session';
const SERVER_KEY = 'endo-warrior:server';
const DEFAULT_SERVER = (typeof window !== 'undefined' && window.EW_DEFAULT_API) || 'http://localhost:4000';

function getStorage() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      const k = '__api_test__';
      globalThis.localStorage.setItem(k, k);
      globalThis.localStorage.removeItem(k);
      return globalThis.localStorage;
    }
  } catch {}
  const mem = new Map();
  return {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
}

export const apiBase = () => getStorage().getItem(SERVER_KEY) || DEFAULT_SERVER;
export const setApiBase = (url) => getStorage().setItem(SERVER_KEY, url.trim().replace(/\/$/, ''));

export const session = () => {
  try {
    return JSON.parse(getStorage().getItem(SESSION_KEY));
  } catch {
    return null;
  }
};
export const saveSession = (value) => getStorage().setItem(SESSION_KEY, JSON.stringify(value));
export const clearSession = () => getStorage().removeItem(SESSION_KEY);

export async function call(method, path, body) {
  const s = session();
  let res;
  try {
    res = await fetch(apiBase() + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(s ? { authorization: `Bearer ${s.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    const err = new Error('offline');
    err.code = 'offline';
    throw err;
  }
  const text = res.status === 204 ? '' : await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

export const api = {
  register: (email, password, displayName) => call('POST', '/api/auth/register', { email, password, displayName }),
  login: (email, password) => call('POST', '/api/auth/login', { email, password }),
  logout: () => call('POST', '/api/auth/logout'),
  me: () => call('GET', '/api/me'),

  supporters: () => call('GET', '/api/supporters'),
  invitations: () => call('GET', '/api/invitations'),
  invite: (body) => call('POST', '/api/invitations', body),
  accept: (token) => call('POST', '/api/invitations/accept', { token }),
  resend: (id, body) => call('POST', `/api/invitations/${id}/resend`, body),
  activate: (id) => call('POST', `/api/invitations/${id}/activate`),
  patchGrants: (supporterId, enabled) => call('PATCH', `/api/supporters/${supporterId}/grants`, { enabled }),
  pauseSupporter: (supporterId, on) => call('POST', `/api/supporters/${supporterId}/${on ? 'pause' : 'resume'}`),
  revoke: (supporterId) => call('DELETE', `/api/supporters/${supporterId}`),
  pauseAll: (on) => call('POST', `/api/me/sharing/${on ? 'pause' : 'resume'}`),
  activity: () => call('GET', '/api/me/activity'),

  putStatus: (body) => call('PUT', '/api/me/status', body),
  putCard: (card) => call('PUT', '/api/me/emergency-card', { card }),
  startEmergency: (body) => call('POST', '/api/emergency-shares', body),
  endEmergency: (id) => call('POST', `/api/emergency-shares/${id}/end`),
  myEmergencyShares: () => call('GET', '/api/me/emergency-shares'),

  sharedWithMe: () => call('GET', '/api/shared-with-me'),
  sharedStatus: (ownerId) => call('GET', `/api/shared/${ownerId}/status`),
  sharedEmergency: (ownerId) => call('GET', `/api/shared/${ownerId}/emergency`),
};
