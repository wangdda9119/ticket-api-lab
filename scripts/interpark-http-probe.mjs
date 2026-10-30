// HTTP-only exercise derived from potados99/interpark-ticket-watcher,
// lib/actor/Accessor.ts at 18cf1df. This performs one GET, never a reservation.
// Node.js 22+, no packages required. The default IDs are the upstream OLD example.
import {writeFile} from 'node:fs/promises';

const [goods = '22003760', place = '20000611', play = '001'] = process.argv.slice(2);
if (![goods, place, play].every(v => /^\d+$/.test(v))) {
  console.error('Usage: node interpark-http-probe.mjs [goods-code place-code play-seq]');
  process.exit(2);
}
const url = new URL('https://aspseat-ticket.interpark.com/Booking/App/MOSeatDetail.asp');
url.search = new URLSearchParams({
  GoodsCode: goods, PlaceCode: place, PlaySeq: play, Block: 'RGN001', TmgsOrNot: 'D2006'
}).toString();
const started = performance.now();
let report;
try {
  const response = await fetch(url, {
    method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(15000),
    headers: process.env.INTERPARK_COOKIE ? {Cookie: process.env.INTERPARK_COOKIE} : {}
  });
  const bytes = await response.arrayBuffer();
  const body = new TextDecoder('euc-kr').decode(bytes);
  report = {
    checkedAt: new Date().toISOString(), method: 'GET', url: url.href,
    status: response.status, contentType: response.headers.get('content-type'),
    elapsedMs: Math.round(performance.now() - started), bytes: bytes.byteLength,
    seatElementMatches: (body.match(/class\s*=\s*["'][^"']*\bstySeat\b/gi) ?? []).length,
    looksLikeLoginPage: /type\s*=\s*["']password["']/i.test(body),
    loginRejected: body.includes('로그인 정보가 올바르지 않습니다'),
    cookieProvided: Boolean(process.env.INTERPARK_COOKIE),
    note: 'HTTP success does not prove valid inventory or reservability. Default IDs are historical. No login submission, polling, seat hold, order, payment, or Slack call is made.'
  };
} catch (error) {
  report = {
    checkedAt: new Date().toISOString(), method: 'GET', url: url.href,
    elapsedMs: Math.round(performance.now() - started),
    error: error.message, cause: error.cause?.code ?? null,
    note: 'A failed request does not establish whether authenticated booking works.'
  };
  process.exitCode = 1;
}
console.log(JSON.stringify(report, null, 2));
await writeFile(new URL('./interpark-http-probe-result.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
