// Node.js 22+. One-shot read-only probe based on Kingfather0/BlackCombat.
// No login, browser, cookies, reservation, payment, database writes or retries.
import {writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const input = process.argv[2];
const id = /^\d+$/.test(input ?? '') ? input :
  /^https:\/\/ticket\.29cm\.co\.kr\/catalog\/(\d+)(?:[?#].*)?$/.exec(input ?? '')?.[1];
if (!id) {
  console.error('Usage: node check-29cm.mjs <29CM catalog ID or ticket URL>');
  process.exit(2);
}
const report = {
  capturedAt: new Date().toISOString(), timeZone: 'Asia/Seoul', itemId: id,
  sourceCommit: 'de92d1d8c6a72442d478ac37bc19d75fea6e2990',
  scope: 'At most five unauthenticated GET requests; first returned round only.',
  requests: [], outcome: 'incomplete',
};
const root = 'https://ticket.29cm.co.kr';
async function get(stage, path, params) {
  const url = new URL(path, root);
  url.search = new URLSearchParams(params).toString();
  const entry = {stage, url: url.href, method: 'GET'};
  report.requests.push(entry);
  const start = performance.now();
  try {
    const response = await fetch(url, {
      method: 'GET', credentials: 'omit', redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    entry.httpStatus = response.status;
    entry.contentType = response.headers.get('content-type');
    if (!response.ok) {
      if (entry.contentType?.includes('json')) {
        const failure = await response.json().catch(() => null);
        if (failure) {
          entry.resultCode = failure.resultCode;
          entry.resultMessage = failure.resultMessage;
        }
      }
      throw new Error(`HTTP ${response.status}; stopped without retry`);
    }
    const json = await response.json();
    entry.resultCode = json.resultCode;
    entry.resultMessage = json.resultMessage;
    entry.dataShape = Array.isArray(json.data) ? `array(${json.data.length})` : typeof json.data;
    if (String(json.resultCode) !== '200') throw new Error('Business response was not successful');
    return json.data;
  } catch (error) {
    entry.error = error.message;
    if (error.cause) entry.cause = {code: error.cause.code, message: error.cause.message};
    throw error;
  } finally {
    entry.elapsedMs = Math.round(performance.now() - start);
    console.log(JSON.stringify(entry));
  }
}
function code(value, name) {
  if (!/^\d+$/.test(String(value))) throw new Error(`Unexpected ${name} shape`);
  return String(value);
}
try {
  const base = '/api/public/product/ticket';
  const pmc = code(await get('catalog-to-product', `${base}/item/code`, {itemId: id}), 'productMasterCode');
  report.productMasterCode = pmc;
  const info = await get('product-info', `${base}/info`, {productMasterCode: pmc});
  report.product = Object.fromEntries(['productName', 'placeName', 'productRunStartDate', 'productRunEndDate', 'seatGradePriceList']
    .filter(k => info?.[k] !== undefined).map(k => [k, info[k]]));
  const turns = await get('rounds', `${base}/turn/info`, {productMasterCode: pmc});
  if (!Array.isArray(turns)) throw new Error('Unexpected rounds schema');
  report.rounds = turns.map(t => ({turnSequence: t.turnSequence, turnDateTime: t.turnDateTime, placeId: t.placeId}));
  if (!turns.length) {
    report.outcome = 'metadata-readable-no-rounds';
  } else {
    const turn = turns[0];
    const turnSequence = code(turn.turnSequence, 'turnSequence');
    const details = await get('grade-availability', `${base}/turn/detail/seat/info`, {productMasterCode: pmc, turnSequence});
    const row = Array.isArray(details) ? details.find(d => String(d.turnSequence) === turnSequence) : null;
    if (!row || !Array.isArray(row.quantityList)) throw new Error('Expected round quantityList missing');
    report.grades = row.quantityList.map(q => ({name: q.seatGradeName, code: q.seatGradeCode, remaining: q.turnClassificationRemainingProductQuantity}));
    const place = turn.placeId ?? row.placeId;
    report.outcome = 'grade-availability-readable';
    if (place != null) {
      const seats = await get('seat-map', '/api/preempt/seat/info', {productMasterCode: pmc, turnSequence, placeId: code(place, 'placeId')});
      if (!Array.isArray(seats?.seatAssignUnits)) throw new Error('Expected seatAssignUnits missing');
      report.seatMap = {placeId: place, returnedSeatRecords: seats.seatAssignUnits.length,
        note: 'Returned record count is not verified venue capacity or guaranteed purchasable inventory.',
        rawStatusCounts: {}};
      for (const seat of seats.seatAssignUnits) {
        const key = String(seat.seatSaleStatusCode ?? 'missing');
        report.seatMap.rawStatusCounts[key] = (report.seatMap.rawStatusCounts[key] ?? 0) + 1;
      }
      report.outcome = 'read-only-flow-completed';
    }
  }
} catch (error) {
  report.outcome = 'stopped';
  report.reason = error.message;
  process.exitCode = 1;
} finally {
  const destination = join(dirname(fileURLToPath(import.meta.url)), `29cm-check-${id}.json`);
  await writeFile(destination, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({outcome: report.outcome, saved: destination, product: report.product?.productName}));
}
