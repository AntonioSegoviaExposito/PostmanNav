// Best-effort masking of secrets before they reach the model's context.
// Masked values keep their last 4 characters (when the value is long enough to hide the rest): `****abcd`.

const SECRET_KEY = /token|secret|passw(?:or)?d|pwd|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|signing[-_ ]?key|credential|authoriz|bearer|jwt|signature|cookie|session[-_ ]?(?:id|key)|^auth$|^x-auth/i;
const SCHEME = /^(Bearer|Basic|Digest|Token|Bot|Hawk|MAC|ApiKey|OAuth|NTLM|Negotiate)\s+(\S.*)$/i;
const REFERENCE = /^(?:\{\{[^{}]+\}\})+$/; // {{variable}}: not a secret, just a pointer to one
const BEARER_ANYWHERE = /\b(Bearer|Basic)\s+([A-Za-z0-9._~+\/=-]{8,})/g;
const JWT = /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g;
// "key": "value" / key = 'value' (JSON, JS, .env-like) and set("key", "value") (pm.environment.set, ...)
const PAIR = /(?<![\w.-])(["']?)([\w.-]+)\1(\s*[:=]\s*)(["'])((?:(?!\4).)*)\4/g;
const CALL = /(\(\s*)(["'])([^"']+)\2(\s*,\s*)(["'])((?:(?!\5).)*)\5/g;
// Auth parameters that are settings, not secrets (everything else under `auth` is masked).
const AUTH_SAFE = new Set(['key', 'in', 'addTokenTo', 'grant_type', 'tokenType', 'headerPrefix', 'scope', 'authUrl', 'accessTokenUrl', 'redirect_uri', 'tokenName', 'algorithm', 'realm', 'client_authentication']);

export const isSecretKey = (key) => SECRET_KEY.test(String(key ?? ''));

export function maskValue(value) {
  const v = String(value ?? '');
  if (!v || REFERENCE.test(v)) return v;
  return v.length > 8 ? `****${v.slice(-4)}` : '****';
}

// "Bearer abcdefgh1234" -> "Bearer ****1234"; the scheme stays readable.
function maskCredential(value) {
  const v = String(value ?? '');
  const m = SCHEME.exec(v);
  return m ? `${m[1]} ${maskValue(m[2])}` : maskValue(v);
}

// Masks secrets inside free text (raw bodies, saved responses, scripts, variable values).
export function maskText(text) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(PAIR, (all, q, key, sep, vq, value) => (isSecretKey(key) ? `${q}${key}${q}${sep}${vq}${maskValue(value)}${vq}` : all))
    .replace(CALL, (all, open, kq, key, sep, vq, value) => (isSecretKey(key) ? `${open}${kq}${key}${kq}${sep}${vq}${maskValue(value)}${vq}` : all))
    .replace(BEARER_ANYWHERE, (_, scheme, token) => `${scheme} ${maskValue(token)}`)
    .replace(JWT, (t) => maskValue(t));
}

// Secret-looking query parameters and `user:password@` credentials inside a URL.
export function maskUrl(url) {
  if (typeof url !== 'string') return url;
  return url
    .replace(/(:\/\/[^\/\s:@]*:)([^\/\s@]+)(@)/, (_, a, pw, b) => a + maskValue(pw) + b)
    .replace(/([?&;])([^=&#;\s]+)=([^&#;\s]*)/g, (all, sep, key, value) => (isSecretKey(key) ? `${sep}${key}=${maskValue(value)}` : all));
}

const same = (_, v) => v;
const PLAIN = {
  value: same, header: same, field: same,
  cookie: (v) => v, secret: (v) => v, text: (t) => t, url: (u) => u, auth: same,
};

// reveal = true returns the identity functions, so callers never branch on it.
export function masker(reveal = false) {
  if (reveal) return PLAIN;
  return {
    // generic value whose key tells if it is secret (variables, form fields, query parameters)
    value: (key, v) => (isSecretKey(key) ? maskCredential(v) : maskText(String(v ?? ''))),
    field: (key, v) => (isSecretKey(key) ? maskCredential(v) : maskText(String(v ?? ''))),
    header: (key, v) => (isSecretKey(key) ? maskCredential(v) : maskText(String(v ?? ''))),
    // "a=1; b=2" -> "a=****; b=****"
    cookie: (v) => String(v ?? '').split(';').map((pair) => {
      pair = pair.trim();
      const i = pair.indexOf('=');
      return i < 0 ? pair : `${pair.slice(0, i + 1)}${maskValue(pair.slice(i + 1).trim())}`;
    }).join('; '),
    secret: maskCredential,
    text: maskText,
    url: maskUrl,
    auth: (key, v) => (AUTH_SAFE.has(key) ? String(v ?? '') : maskCredential(v)),
  };
}
