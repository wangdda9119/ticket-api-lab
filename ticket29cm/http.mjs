import {readFile} from 'node:fs/promises';

export const TICKET = 'https://ticket.29cm.co.kr';
export const QUEUE = 'https://api.one.musinsa.com';
export const COMMERCE = 'https://commerce-api.29cm.co.kr';
export class FlowError extends Error {
  constructor(code, detail = '') { super(detail ? `${code}: ${detail}` : code); this.code = code; }
}
export function requireThat(value, code) { if (!value) throw new FlowError(code); }

// Parse copied Bash cURL as data. No shell or subprocess is ever invoked.
export function words(text) {
  const result = []; let word = '', quote = '', started = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === "'") { if (ch === "'") quote = ''; else word += ch; started = true; continue; }
    if (ch === '\\' && text[i + 1] === '\r' && text[i + 2] === '\n') { i += 2; continue; }
    if (ch === '\\' && text[i + 1] === '\n') { i++; continue; }
    if (ch === '\\') { requireThat(i + 1 < text.length, 'CURL_ESCAPE'); word += text[++i]; started = true; continue; }
    if (quote === '"') { if (ch === '"') quote = ''; else word += ch; started = true; continue; }
    if (ch === "'" || ch === '"') { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) { if (started) result.push(word); word = ''; started = false; continue; }
    requireThat(!';|&<>`'.includes(ch), 'CURL_SHELL_OPERATOR');
    word += ch; started = true;
  }
  requireThat(!quote, 'CURL_UNCLOSED_QUOTE');
  if (started) result.push(word);
  return result;
}
export function parseCurl(text, expectedOrigin = TICKET) {
  const argv = words(text.replace(/^\uFEFF/, '').trim());
  requireThat(['curl', 'curl.exe'].includes(argv.shift()), 'CURL_COMMAND');
  let url, method = 'GET'; const headers = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (['--compressed', '--globoff'].includes(flag)) continue;
    if (['--url', '-H', '--header', '-b', '--cookie', '-X', '--request', '--data-raw'].includes(flag)) {
      const value = argv[++i]; requireThat(value !== undefined, 'CURL_MISSING_VALUE');
      if (flag === '--url') url = value;
      else if (flag === '-H' || flag === '--header') {
        const pos = value.indexOf(':'); requireThat(pos > 0, 'CURL_HEADER');
        const key = value.slice(0, pos).trim().toLowerCase();
        requireThat(!/[\r\n]/.test(value), 'CURL_HEADER_NEWLINE');
        headers[key] = value.slice(pos + 1).trim();
      } else if (flag === '-b' || flag === '--cookie') {
        requireThat(value.includes('=') && !/[\r\n]/.test(value), 'COOKIE_MUST_BE_INLINE'); headers.cookie = value;
      } else if (flag === '-X' || flag === '--request') method = value.toUpperCase();
      else method = 'POST'; // Body is never replayed; only extract origin-scoped credentials.
    } else if (flag.startsWith('https://') && !url) url = flag;
    else throw new FlowError('CURL_UNSUPPORTED_FLAG');
  }
  let parsed; try { parsed = new URL(url); } catch { throw new FlowError('CURL_URL'); }
  requireThat(parsed.origin === expectedOrigin && !parsed.username && !parsed.password, 'CURL_WRONG_ORIGIN');
  const kept = {};
  for (const key of ['authorization', 'cookie', 'accept-language', 'user-agent']) if (headers[key]) kept[key] = headers[key];
  return {origin: parsed.origin, path: parsed.pathname, method, headers: kept};
}
export async function loadCurl(path, origin = TICKET) { return parseCurl(await readFile(path, 'utf8'), origin); }

// The captured first-party APIService applies the same access-token Bearer header
// to useCommerce(). Forward that one header to this fixed 29CM origin only.
// Raw Cookie lacks Domain/Path metadata, so never copy it across origins.
export function commerceSession(ticketSession) {
  requireThat(ticketSession.origin === TICKET && /^Bearer \S+$/i.test(ticketSession.headers.authorization ?? ''), 'COMMERCE_BEARER_REQUIRED');
  return {origin: COMMERCE, headers: {authorization: ticketSession.headers.authorization}};
}

const reads = new Set([
  '/api/member/me', '/api/public/product/ticket/item/code', '/api/public/product/ticket/info',
  '/api/public/product/ticket/turn/info', '/api/public/product/ticket/turn/detail/seat/info',
  '/api/preempt/seat/info', '/api/preempt/order/quantity/check', '/api/order/assigns/prices',
  '/api/order/unit/assigns/grades', '/api/order/unit/places/langs',
  '/api/public/product/ticket/use/fee/info', '/api/public/product/ticket/validation',
]);
const writes = new Set(['/api/preempt/unit', '/api/orders/process/id']);
export function permitted(url, method) {
  if (url.origin === TICKET) return method === 'GET' ? reads.has(url.pathname) : method === 'POST' && writes.has(url.pathname);
  if (url.origin === COMMERCE) return method === 'POST' && url.pathname === '/api/v2/ticket/payment-methods';
  if (url.origin !== QUEUE) return false;
  return method === 'GET'
    ? /^\/api2\/munoqueue\/api\/queue\/(eventKey_\d+\/position|verify)$/.test(url.pathname)
    : method === 'POST' && /^\/api2\/munoqueue\/api\/queue\/eventKey_\d+\/(enter|complete)$/.test(url.pathname);
}
export function decodeJson(bytes) {
  let text;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { text = new TextDecoder('euc-kr', {fatal: true}).decode(bytes); }
  try { return JSON.parse(text); } catch { throw new FlowError('RESPONSE_NOT_JSON'); }
}
export class Client {
  constructor({sessions = [], fetchImpl = fetch, timeoutMs = 15000, log = () => {}} = {}) {
    this.sessions = new Map(sessions.map(s => [s.origin, {...s.headers}]));
    this.fetchImpl = fetchImpl; this.timeoutMs = timeoutMs; this.log = log;
  }
  setQueueCookie(event, token) {
    requireThat(/^eventKey_\d+$/.test(event), 'QUEUE_EVENT');
    const headers = this.sessions.get(TICKET) ?? {};
    const name = `mq_token_${event}`;
    const cookies = (headers.cookie ?? '').split(/;\s*/).filter(c => c && c.split('=')[0] !== name);
    cookies.push(`${name}=${encodeURIComponent(JSON.stringify(token))}`);
    this.sessions.set(TICKET, {...headers, cookie: cookies.join('; ')});
  }
  async request(origin, path, {method = 'GET', query = {}, body, bearer} = {}) {
    const url = new URL(path, origin);
    requireThat(url.origin === origin && permitted(url, method), 'ENDPOINT_NOT_ALLOWED');
    url.search = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined)).toString();
    // Queue tokens never reuse 29CM account cookies. Redirects never forward credentials.
    const headers = {accept: 'application/json', ...(origin === QUEUE ? {} : this.sessions.get(origin))};
    if (method === 'POST') headers['content-type'] = 'application/json';
    if (bearer) { requireThat(origin === QUEUE && url.pathname.endsWith('/verify'), 'BEARER_SCOPE'); headers.authorization = `Bearer ${bearer}`; }
    const start = performance.now(); let status;
    try {
      const response = await this.fetchImpl(url, {method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(this.timeoutMs)});
      status = response.status;
      requireThat(status < 300 || status >= 400, 'REDIRECT_REFUSED');
      if (!response.ok) throw new FlowError(`HTTP_${status}`);
      const json = decodeJson(await response.arrayBuffer());
      requireThat(json && typeof json === 'object' && !Array.isArray(json), 'RESPONSE_SCHEMA');
      if (origin === TICKET) requireThat(url.pathname === '/api/member/me' ? json.result === 'SUCCESS' : json.resultCode !== undefined, 'BUSINESS_ENVELOPE_MISSING');
      if (origin === COMMERCE) requireThat(json.result !== undefined, 'BUSINESS_ENVELOPE_MISSING');
      if (json.resultCode !== undefined) {
        if (String(json.resultCode) !== '200') throw new FlowError(`BUSINESS_${String(json.resultCode).replace(/[^\w-]/g, '').slice(0, 20)}`);
      } else if (json.result !== undefined && json.result !== 'SUCCESS') throw new FlowError('BUSINESS_FAILED');
      return json;
    } catch (error) {
      if (error instanceof FlowError) throw error;
      // No automatic retries: a timed-out POST can still have succeeded server-side.
      throw new FlowError(method === 'POST' ? 'WRITE_OUTCOME_UNKNOWN' : 'READ_NETWORK_FAILED');
    } finally { this.log({method, origin, path: url.pathname, httpStatus: status ?? null, elapsedMs: Math.round(performance.now() - start)}); }
  }
  async ticket(path, query = {}) { return (await this.request(TICKET, path, {query})).data; }
}
