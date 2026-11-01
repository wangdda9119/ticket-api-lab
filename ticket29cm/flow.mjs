import {TICKET, QUEUE, COMMERCE, requireThat, FlowError} from './http.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const BASE = '/api/public/product/ticket';
const QUEUE_BASE = '/api2/munoqueue/api/queue';
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
export function positive(value) { return Number.isSafeInteger(Number(value)) && Number(value) > 0; }
export function koreanTime(value) {
  if (typeof value !== 'string') return NaN;
  const normalized = value.replace(' ', 'T');
  return Date.parse(/[zZ]$|[+-]\d\d:\d\d$/.test(normalized) ? normalized : `${normalized}+09:00`);
}
export async function inspect(client, {itemId, turnSequence}) {
  requireThat(positive(itemId) && positive(turnSequence), 'ITEM_AND_ROUND_REQUIRED');
  const productMasterCode = Number(await client.ticket(`${BASE}/item/code`, {itemId}));
  requireThat(positive(productMasterCode), 'PRODUCT_CODE_SCHEMA');
  const q = {productMasterCode};
  const [product, turns, member] = await Promise.all([
    client.ticket(`${BASE}/info`, q), client.ticket(`${BASE}/turn/detail/seat/info`, q), client.ticket('/api/member/me'),
  ]);
  requireThat(Number(product?.productMasterCode) === productMasterCode, 'PRODUCT_MISMATCH');
  requireThat(Array.isArray(turns), 'ROUND_SCHEMA');
  const turn = turns.find(t => Number(t.turnSequence) === Number(turnSequence));
  requireThat(turn && Number(turn.productMasterCode) === productMasterCode && positive(turn.placeId), 'ROUND_MISMATCH');
  requireThat(Array.isArray(member) && member.length === 1 && positive(member[0].id), 'AUTHENTICATED_MEMBER_REQUIRED');
  const memberSequence = member[0].id;
  const scope = {productMasterCode, turnSequence: Number(turnSequence), placeId: Number(turn.placeId)};
  const pricesQuery = {productMasterCode, turnSequence};
  const [rawSeatMap, prices, fees, grades, capacity, langs] = await Promise.all([
    client.ticket('/api/preempt/seat/info', scope),
    client.ticket('/api/order/assigns/prices', pricesQuery),
    client.ticket(`${BASE}/use/fee/info`, q),
    client.ticket('/api/order/unit/assigns/grades', q),
    client.ticket('/api/preempt/order/quantity/check', {...pricesQuery, memberSequence}),
    client.ticket('/api/order/unit/places/langs', {placeId: scope.placeId}),
  ]);
  const seatMapAvailable = rawSeatMap !== null;
  const seatMap = rawSeatMap === null ? {...scope, seatAssignUnits: []} : rawSeatMap;
  requireThat(seatMap && Object.entries(scope).every(([k, v]) => Number(seatMap[k]) === v), 'SEAT_MAP_SCOPE_MISMATCH');
  requireThat(Array.isArray(seatMap.seatAssignUnits) && Array.isArray(prices) && Array.isArray(fees) && Array.isArray(grades) && Array.isArray(langs), 'DETAIL_SCHEMA');
  requireThat(Array.isArray(turn.quantityList), 'PUBLIC_GRADE_LIST_REQUIRED');
  // Internal/reserved grades may have price records. Only publicly offered grades
  // with reported inventory may become selection candidates.
  const availableGrades = grades.filter(g => turn.quantityList.some(q => q.seatGradeCode === g.seatGradeCode && q.turnClassificationRemainingProductQuantity > 0));
  return {capturedAt: new Date().toISOString(), itemId: Number(itemId), ...scope, product, turn, memberSequence, seatMapAvailable, seatMap, prices, fees, grades: availableGrades, capacity, langs};
}
export function candidate(seat, grades, prices) {
  return seat.seatTypeCode === '1' && seat.seatSaleStatusCode === '0' && seat.seatPreemptStatusCode === '0'
    && seat.seatSalePossibleStatusCode === '0' && [null, undefined, '0'].includes(seat.seatHoldStatusCode)
    && !seat.seatHoldRoleSequence && grades.some(g => g.useYn !== 'N' && g.seatGradeCode === seat.seatGradeCode)
    && prices.some(p => p.seatGradeCode === seat.seatGradeCode && p.priceTypeCode === 'N');
}
export function summary(s) {
  return {capturedAt: s.capturedAt, itemId: s.itemId, productMasterCode: s.productMasterCode, turnSequence: s.turnSequence, placeId: s.placeId,
    authenticated: true, productName: s.product.productName, opensAt: s.product.productOnlineSaleStartDateTime,
    saleWindowOpen: koreanTime(s.product.serverTime) >= koreanTime(s.product.productOnlineSaleStartDateTime)
      && koreanTime(s.product.serverTime) <= koreanTime(s.product.productOnlineSaleEndDateTime),
    queueKey: s.product.netFunnelKey, round: pick(s.turn, ['turnDateTime', 'soldOutYn', 'quantityList']),
    seatMapAvailable: s.seatMapAvailable, seatRecords: s.seatMap.seatAssignUnits.length,
    candidateCount: s.seatMap.seatAssignUnits.filter(x => candidate(x, s.grades, s.prices)).length,
    note: 'Candidate status is a local filter, not a server guarantee of availability.',
    candidates: s.seatMap.seatAssignUnits.filter(x => candidate(x, s.grades, s.prices)).map(x => pick(x, ['seatUnitId', 'seatGradeCode', 'floor', 'blockId', 'seatrow', 'num', 'pos1', 'pos2'])),
    prices: s.prices.filter(x => s.turn.quantityList.some(q => q.seatGradeCode === x.seatGradeCode)).map(x => pick(x, ['seatGradeCode', 'seatGradeName', 'productSalePrice', 'priceTypeCode', 'productTurnPriceSequence'])),
    fees: s.fees, requestsAreReadOnly: true};
}
function resolveSeats(s, config, serviceFeesFor) {
  if (Array.isArray(config.seatIds) && config.seatIds.length) {
    requireThat(!config.selection, 'CHOOSE_EXACT_IDS_OR_PREFERENCES'); return config.seatIds;
  }
  const selection = config.selection;
  requireThat(selection && positive(selection.quantity) && Array.isArray(selection.gradeCodes) && selection.gradeCodes.length > 0, 'SEAT_SELECTION_REQUIRED');
  requireThat(['same-row-consecutive', 'any'].includes(selection.arrangement), 'SEAT_ARRANGEMENT_REQUIRED');
  requireThat(selection.gradeCodes.every(x => typeof x === 'string') && new Set(selection.gradeCodes).size === selection.gradeCodes.length, 'GRADE_PREFERENCES_INVALID');
  requireThat(!selection.preferredRows || Array.isArray(selection.preferredRows) && selection.preferredRows.every(x => typeof x === 'string'), 'ROW_PREFERENCES_INVALID');
  const quantity = Number(selection.quantity);
  const rows = selection.preferredRows ?? [];
  for (const gradeCode of selection.gradeCodes) {
    const prices = s.prices.filter(x => x.seatGradeCode === gradeCode && x.priceTypeCode === 'N');
    if (prices.length !== 1 || !Number.isSafeInteger(prices[0].productSalePrice) || prices[0].productSalePrice < 0) continue;
    if (prices[0].productSalePrice * quantity + serviceFeesFor(quantity) > Number(config.maxTotalKrw)) continue;
    const seats = s.seatMap.seatAssignUnits.filter(x => x.seatGradeCode === gradeCode && candidate(x, s.grades, s.prices));
    const rowRank = row => rows.includes(row) ? rows.indexOf(row) : rows.length;
    seats.sort((a, b) => rowRank(a.seatrow) - rowRank(b.seatrow) || [a.floor, a.blockId, a.seatrow].join('|').localeCompare([b.floor, b.blockId, b.seatrow].join('|'), 'en', {numeric: true}) || Number(a.num) - Number(b.num) || a.seatUnitId.localeCompare(b.seatUnitId));
    if (selection.arrangement === 'any' && seats.length >= quantity) return seats.slice(0, quantity).map(x => x.seatUnitId);
    // Same row and consecutive seat numbers; aisles/physical geometry are not inferred.
    for (let start = 0; start <= seats.length - quantity; start++) {
      const group = seats.slice(start, start + quantity); const first = group[0];
      if (group.every((x, i) => x.floor === first.floor && x.blockId === first.blockId && x.seatrow === first.seatrow
        && /^\d+$/.test(x.num) && Number(x.num) === Number(first.num) + i)) return group.map(x => x.seatUnitId);
    }
  }
  throw new FlowError('NO_SEATS_MATCH_PREFERENCES_AND_BUDGET');
}
export function makePlan(s, config, {enforceWindow = true} = {}) {
  const p = s.product;
  requireThat(Number(config.itemId) === s.itemId && Number(config.turnSequence) === s.turnSequence, 'CONFIG_SCOPE_MISMATCH');
  requireThat(p.productCompositionCode === '1' && p.salePatternCode === '2' && p.autoSeatUseYn === 'N', 'ONLY_DESIGNATED_SEATS_SUPPORTED');
  requireThat(p.priceUnitCode === 'KRW' && ['1', '2'].includes(p.ticketReceiveCode), 'DELIVERY_OR_CURRENCY_UNSUPPORTED');
  requireThat(p.saleStatusCode === '1', 'PRODUCT_NOT_SELLABLE');
  const now = koreanTime(p.serverTime), open = koreanTime(p.productOnlineSaleStartDateTime), end = koreanTime(p.productOnlineSaleEndDateTime);
  requireThat(Number.isFinite(now) && Number.isFinite(open) && Number.isFinite(end), 'SALE_TIME_SCHEMA');
  if (enforceWindow) requireThat(now >= open && now <= end, 'SALE_WINDOW_CLOSED');
  requireThat(s.seatMapAvailable, 'SEAT_MAP_NOT_AVAILABLE');
  requireThat(s.turn.soldOutYn === 'N', 'ROUND_SOLD_OUT');
  requireThat(positive(config.maxTotalKrw), 'MAX_TOTAL_REQUIRED');
  const feesFor = count => {
    let sum = 0;
    for (const fee of s.fees) {
      requireThat(fee.fixedRateYn === 'N' && Number.isSafeInteger(fee.useFee) && fee.useFee >= 0, 'UNSUPPORTED_FEE_SCHEMA');
      sum += fee.useFee * (fee.applyTypeCode === '1' ? count : 1);
    }
    return sum;
  };
  const seatIds = resolveSeats(s, config, feesFor);
  requireThat(new Set(seatIds).size === seatIds.length, 'EXACT_UNIQUE_SEAT_IDS_REQUIRED');
  const count = seatIds.length;
  requireThat(count <= Number(p.orderPerPurchaseQuantity) && count <= Number(s.turn.orderPerPurchaseQuantity), 'QUANTITY_LIMIT');
  requireThat(s.capacity?.useYn === 'Y' && positive(s.capacity.userPreemptQuantity) && count <= Number(s.capacity.userPreemptQuantity), 'MEMBER_QUANTITY_LIMIT');
  const seats = seatIds.map(id => {
    requireThat(typeof id === 'string', 'SEAT_ID_TYPE');
    const matches = s.seatMap.seatAssignUnits.filter(x => x.seatUnitId === id);
    requireThat(matches.length === 1 && candidate(matches[0], s.grades, s.prices), 'SEAT_UNAVAILABLE'); return matches[0];
  });
  const prices = seats.map(seat => {
    const options = s.prices.filter(x => x.seatGradeCode === seat.seatGradeCode && x.priceTypeCode === 'N');
    requireThat(options.length === 1 && Number.isSafeInteger(options[0].productSalePrice) && options[0].productSalePrice >= 0, 'NORMAL_PRICE_AMBIGUOUS');
    return options[0];
  });
  const subtotal = prices.reduce((sum, p) => sum + p.productSalePrice, 0);
  // Unknown percentage fees are deliberately stopped, rather than guessed.
  const serviceFees = feesFor(count);
  requireThat(Number(p.deliveryFee) === 0, 'NONZERO_DELIVERY_FEE_UNSUPPORTED');
  const totalKrw = subtotal + serviceFees;
  requireThat(Number.isSafeInteger(totalKrw) && totalKrw <= Number(config.maxTotalKrw), 'MAX_TOTAL_EXCEEDED');
  const payload = seats.map(seat => ({...pick(seat, ['blockId', 'floor', 'seatrow', 'num', 'seatGradeCode', 'pos1', 'pos2', 'seatUnitId']),
    productMasterCode: s.productMasterCode, turnSequence: s.turnSequence, placeId: s.placeId, preemptMemberSequence: s.memberSequence}));
  return {seats, prices, payload, subtotalKrw: subtotal, serviceFeesKrw: serviceFees, totalKrw, saleWindowOpen: now >= open && now <= end};
}

export async function enterQueue(client, event, {maxWaitMs = 600000, sleep = delay, clock = Date.now, onProgress = () => {}} = {}) {
  requireThat(/^eventKey_\d+$/.test(event), 'QUEUE_KEY_UNSUPPORTED');
  requireThat(Number.isFinite(maxWaitMs) && maxWaitMs > 0 && maxWaitMs <= 3600000, 'QUEUE_WAIT_LIMIT');
  const deadline = clock() + maxWaitMs;
  let state = await client.request(QUEUE, `${QUEUE_BASE}/${event}/enter`, {method: 'POST', body: {}});
  let queueToken = state.queueToken;
  for (;;) {
    requireThat(clock() < deadline, 'QUEUE_TIMEOUT');
    onProgress({stage: 'QUEUE', status: state.status, position: state.position ?? null});
    if (state.activeToken && (state.status === 'ACTIVE' || state.tokenType === 'ACTIVE')) {
      requireThat(Date.parse(state.expiresAt) > clock(), 'QUEUE_TOKEN_EXPIRED');
      const verified = await client.request(QUEUE, `${QUEUE_BASE}/verify`, {query: {eventId: event}, bearer: state.activeToken});
      requireThat(verified.valid === true, 'QUEUE_NOT_VERIFIED');
      const token = {queueToken: queueToken ?? '', activeToken: state.activeToken, expiresAt: state.expiresAt, entryMode: state.entryMode ?? 'AUTO'};
      client.setQueueCookie(event, token); return token;
    }
    queueToken = state.queueToken ?? queueToken;
    requireThat(typeof queueToken === 'string' && queueToken.length > 0, 'QUEUE_TOKEN_MISSING');
    if (state.status === 'ADMITTED' && state.canEnter !== false) {
      state = await client.request(QUEUE, `${QUEUE_BASE}/${event}/complete`, {method: 'POST', body: {queueToken}});
      requireThat(!!state.activeToken, 'QUEUE_COMPLETION_FAILED');
      state = {...state, status: 'ACTIVE'}; continue;
    }
    requireThat(state.status === 'WAITING', 'QUEUE_STATE_UNSUPPORTED');
    requireThat(Number.isFinite(state.pollingIntervalMs) && state.pollingIntervalMs >= 0, 'QUEUE_INTERVAL_SCHEMA');
    const interval = Math.max(1000, state.pollingIntervalMs);
    requireThat(clock() + interval < deadline, 'QUEUE_TIMEOUT');
    await sleep(interval);
    state = await client.request(QUEUE, `${QUEUE_BASE}/${event}/position`, {query: {queueToken}});
  }
}

export function checkoutData(s, plan, hold, orderId) {
  const fields = ['partnerCode', 'productName', 'placeName', 'salePatternCode', 'priceUnitCode', 'pgCode', 'orderPerPurchaseQuantity',
    'deliveryFee', 'bundleDeliveryPossibleYn', 'ticketPatternCode', 'ticketReceiveCode', 'audienceUseYn', 'refundPossibleYn',
    'autoSeatUseYn', 'orderQuantityLimitTypeCode', 'cancelServiceChargeList', 'cancelPossibleDday', 'cancelPossibleTime', 'saleStatusCode',
    'productOnlineSaleDeadlinePatternCode', 'productOnlineSaleDeadlinePatternDday', 'productOnlineSaleDeadlinePatternTime',
    'productOnlineSaleEndDateTime', 'minorityPurchasePossibleYn', 'cancelServiceChargeYn', 'productCharacterCode'];
  const ticketReqData = {...pick(s.product, fields), itemId: s.itemId, productMasterCode: s.productMasterCode, turnSequence: s.turnSequence,
    placeId: s.placeId, ...pick(s.turn, ['turnDate', 'turnDateTime', 'turnTime', 'cancelPossibleDateTime']), preemptMemberSequence: s.memberSequence};
  const labels = Object.fromEntries(s.langs.map(l => [l.varNm, l.contents]));
  const tickets = plan.seats.map((seat, index) => ({...plan.payload[index], seatRow: seat.seatrow, seatTypeCode: seat.seatTypeCode,
    blockName: seat.blockName ?? '', floorAlias: labels.floor ?? '', floorUseYn: s.turn.floorUseYn ?? 'N',
    blockAlias: labels.block ?? '', blockNameUseYn: s.turn.blockNameUseYn ?? 'N', seatRowAlias: labels.seatrow ?? '', seatRowUseYn: s.turn.seatrowUseYn ?? 'N',
    numAlias: labels.num ?? '', numUseYn: s.turn.numUseYn ?? 'N', pos1Alias: labels.pos1 ?? '', pos1UseYn: s.turn.pos1UseYn ?? 'N',
    pos2Alias: labels.pos2 ?? '', pos2UseYn: s.turn.pos2UseYn ?? 'N'}));
  const orderReqData = {orderId, productAmount: 0, priceUnitCode: s.product.priceUnitCode, ticketReceiveCode: s.product.ticketReceiveCode,
    pgCode: s.product.pgCode, ticketInformation: [{ticketSummary: {
      productName: s.product.productName, ticketName: s.turn.productName, salePatternCode: s.turn.salePatternCode,
      productMasterCode: s.productMasterCode, placeId: s.placeId, turnSequence: s.turnSequence, placeName: labels.plc_nm ?? s.product.placeName,
      ticketTurnDatePlace: `${s.turn.turnDate ?? ''} | ${labels.plc_nm ?? s.product.placeName}`, seatGradeName: plan.seats.map((seat, i) => `[${plan.prices[i].seatGradeName}] ${seat.floor} ${seat.seatrow} ${seat.num}`).join('<br>'),
      deliveryFee: s.product.deliveryFee, purchaseQuantity: plan.seats.length, turnDate: s.turn.turnDateTime?.replaceAll('-', '.'),
      preemptStartDatetime: '', preemptEndDatetime: '', orderQuantityLimitTypeCode: s.turn.orderQuantityLimitTypeCode,
      orderPerPurchaseQuantity: s.product.orderPerPurchaseQuantity, audienceUseYn: s.product.audienceUseYn, partnerCode: s.product.partnerCode,
    }, ticket: tickets}]};
  return {ticketReqData, orderReqData, processEndTime: hold.processEndTime, netFunnelKey: s.product.netFunnelKey};
}

export async function prepare(client, config, {journal, onProgress = () => {}, queueOptions = {}} = {}) {
  requireThat(typeof journal === 'function', 'DURABLE_JOURNAL_REQUIRED');
  // Validate exact seats, sale window and price before joining a queue or reserving anything.
  let snapshot = await inspect(client, config); makePlan(snapshot, config);
  const queueKey = snapshot.product.netFunnelKey;
  const token = await enterQueue(client, queueKey, {...queueOptions, onProgress});
  snapshot = await inspect(client, config); const plan = makePlan(snapshot, config);
  requireThat(snapshot.product.netFunnelKey === queueKey, 'QUEUE_CONFIG_CHANGED');
  requireThat(Date.parse(token.expiresAt) > Date.now(), 'QUEUE_TOKEN_EXPIRED');
  // Catalog/session's validation is authoritative when it explicitly rejects the flow.
  const validation = await client.request(TICKET, `${BASE}/validation`, {query: {productMasterCode: snapshot.productMasterCode, turnSequence: snapshot.turnSequence}});
  requireThat(validation.data !== false, 'PRODUCT_VALIDATION_FAILED');
  // This is a read-only payment-method lookup, not creation of a payment session.
  requireThat(client.sessions.has(COMMERCE), 'COMMERCE_SESSION_REQUIRED');
  requireThat(positive(snapshot.product.frontBrandId), 'BRAND_ID_REQUIRED');
  const methods = await client.request(COMMERCE, '/api/v2/ticket/payment-methods', {method: 'POST', body: {
    orderAmount: plan.totalKrw, itemList: [{itemId: snapshot.itemId, itemAmount: plan.subtotalKrw, partnerBrandId: Number(snapshot.product.frontBrandId)}], userDeviceType: 'PC_WEB',
  }});
  requireThat(Array.isArray(methods.data?.payMethodInfoList) && methods.data.payMethodInfoList.length > 0, 'PAYMENT_METHOD_SCHEMA');
  const receipt = {version: 1, stage: 'HOLD_PENDING', createdAt: new Date().toISOString(), itemId: snapshot.itemId,
    turnSequence: snapshot.turnSequence, seatIds: plan.seats.map(x => x.seatUnitId), totalKrw: plan.totalKrw, payload: plan.payload,
    queue: {eventId: queueKey, ...token}, paymentExecuted: false};
  await journal(receipt);
  try {
    onProgress({stage: 'HOLD_PENDING'});
    const hold = (await client.request(TICKET, '/api/preempt/unit', {method: 'POST', body: plan.payload})).data;
    requireThat(hold?.seatPreemptUnitResult === true, 'HOLD_REJECTED');
    requireThat(hold.seatPreemptUnitCount === plan.seats.length, 'HOLD_COUNT_MISMATCH');
    receipt.stage = 'HELD'; receipt.hold = hold; await journal(receipt);
    requireThat(typeof hold.processEndTime === 'string' && Number.isFinite(koreanTime(hold.processEndTime)), 'HOLD_TIMESTAMP_MISSING');
    receipt.stage = 'PROCESS_ID_PENDING'; await journal(receipt);
    const orderId = (await client.request(TICKET, '/api/orders/process/id', {method: 'POST'})).data;
    requireThat(typeof orderId === 'string' && /^[\w-]{1,200}$/.test(orderId), 'ORDER_ID_SCHEMA');
    receipt.orderId = orderId;
    receipt.storage = checkoutData(snapshot, plan, hold, orderId);
    receipt.checkoutUrl = `${TICKET}/checkout/${encodeURIComponent(orderId)}`;
    receipt.pricing = {subtotalKrw: plan.subtotalKrw, serviceFeesKrw: plan.serviceFeesKrw, totalKrw: plan.totalKrw, prices: plan.prices};
    receipt.paymentMethodCount = methods.data.payMethodInfoList.length;
    receipt.paymentMethodsStatus = 'AVAILABLE';
    receipt.stage = 'CHECKOUT_DATA_READY';
    receipt.note = 'Order process ID and local checkout data prepared. No payment session or payment approval created. Browser URL alone is insufficient; storage is required. Hold may expire.';
    await journal(receipt);
    onProgress({stage: receipt.stage, quantity: plan.seats.length, totalKrw: plan.totalKrw}); return receipt;
  } catch (error) {
    receipt.failedAtStage = receipt.stage; receipt.stage = 'STOPPED_REVIEW_REQUIRED';
    receipt.errorCode = error instanceof FlowError ? error.code : 'LOCAL_ERROR';
    // Do not repeat or automatically undo a possibly completed hold.
    await journal(receipt); throw error;
  }
}
