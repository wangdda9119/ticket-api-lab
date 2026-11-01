#!/usr/bin/env node
import {readFile, writeFile, mkdir, open, rename, unlink} from 'node:fs/promises';
import {dirname, resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Client, loadCurl, COMMERCE, commerceSession, FlowError, requireThat} from '../ticket29cm/http.mjs';
import {inspect, summary, makePlan, prepare} from '../ticket29cm/flow.mjs';

const HELP = `29CM HTTP client — Node 22+
  node scripts/ticket29cm.mjs inspect --curl <private-curl.txt> --item <id> --turn <id>
  node scripts/ticket29cm.mjs plan --curl <private-curl.txt> --config <selection.json>
  node scripts/ticket29cm.mjs prepare --curl <private-curl.txt> --config <selection.json> --execute
  Optional: --commerce-curl <commerce-origin-curl.txt>

inspect: read-only, prints availability and exact candidate seat IDs.
plan: read-only, validates selection and maximum total; no hold.
prepare: normal queue admission, one seat hold, one process ID; stops before payment.
Credentials are read from files, never executed as shell commands or printed.
Results and private recovery journal go in ignored runtime/. A previous prepare journal
blocks a new prepare until reviewed and archived manually. No payment endpoints exist.
`;
const argv = process.argv.slice(2);
const command = argv.shift();
const flags = {};
try {
  if (!command || ['help', '--help', '-h'].includes(command)) { console.log(HELP); process.exit(0); }
  requireThat(['inspect', 'plan', 'prepare'].includes(command), 'UNKNOWN_COMMAND');
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    requireThat(['--curl', '--commerce-curl', '--config', '--item', '--turn', '--execute'].includes(flag) && !(flag in flags), 'UNKNOWN_OR_DUPLICATE_FLAG');
    if (flag === '--execute') flags[flag] = true;
    else { requireThat(!!argv[i + 1] && !argv[i + 1].startsWith('--'), 'FLAG_VALUE_REQUIRED'); flags[flag] = argv[++i]; }
  }
  requireThat(flags['--curl'], 'CURL_FILE_REQUIRED');
  requireThat(command === 'prepare' || !flags['--execute'], 'EXECUTE_ONLY_WITH_PREPARE');
  const sessions = [await loadCurl(flags['--curl'])];
  if (flags['--commerce-curl']) sessions.push(await loadCurl(flags['--commerce-curl'], COMMERCE));
  else if (command === 'prepare') sessions.push(commerceSession(sessions[0]));
  const client = new Client({sessions, log: entry => console.error(JSON.stringify(entry))});
  const config = flags['--config'] ? JSON.parse(await readFile(flags['--config'], 'utf8')) : {itemId: Number(flags['--item']), turnSequence: Number(flags['--turn'])};
  const runtime = resolve(dirname(fileURLToPath(import.meta.url)), '../runtime');
  await mkdir(runtime, {recursive: true});
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  if (command === 'prepare') {
    requireThat(flags['--execute'] === true && flags['--config'], 'PREPARE_REQUIRES_CONFIG_AND_EXECUTE');
    const journalPath = join(runtime, 'prepare-current.private.json');
    const lockPath = join(runtime, 'prepare.lock');
    let lock;
    try { lock = await open(lockPath, 'wx', 0o600); } catch { throw new FlowError('PREVIOUS_PREPARE_LOCK_REVIEW_REQUIRED'); }
    try {
      let seed;
      try { seed = await open(journalPath, 'wx', 0o600); } catch { throw new FlowError('PREVIOUS_PREPARE_JOURNAL_REVIEW_REQUIRED'); }
      await seed.writeFile(JSON.stringify({stage: 'STARTING', createdAt: new Date().toISOString(), paymentExecuted: false})); await seed.sync(); await seed.close();
      const journal = async data => {
        const temp = `${journalPath}.tmp`;
        const fd = await open(temp, 'w', 0o600);
        try { await fd.writeFile(JSON.stringify(data, null, 2)); await fd.sync(); } finally { await fd.close(); }
        await rename(temp, journalPath);
      };
      const receipt = await prepare(client, config, {journal, onProgress: e => console.error(JSON.stringify(e))});
      console.log(JSON.stringify({stage: receipt.stage, paymentExecuted: false, journal: journalPath, paymentMethodsStatus: receipt.paymentMethodsStatus ?? 'AVAILABLE'}));
    } finally { await lock.close(); await unlink(lockPath); }
  } else {
    const snapshot = await inspect(client, config);
    let result = summary(snapshot);
    if (command === 'plan') {
      const plan = makePlan(snapshot, config, {enforceWindow: false});
      result = {capturedAt: snapshot.capturedAt, itemId: snapshot.itemId, turnSequence: snapshot.turnSequence,
        stage: 'DRY_RUN', seatIds: plan.seats.map(x => x.seatUnitId), saleWindowOpen: plan.saleWindowOpen,
        subtotalKrw: plan.subtotalKrw, serviceFeesKrw: plan.serviceFeesKrw, totalKrw: plan.totalKrw,
        paymentExecuted: false, reservationExecuted: false};
    }
    const output = join(runtime, `${command}-${config.itemId}-${timestamp}.json`);
    await writeFile(output, JSON.stringify(result, null, 2), {mode: 0o600});
    console.log(JSON.stringify({...result, saved: output}, null, 2));
  }
} catch (error) {
  // Network/body/credential values never appear in error logs.
  console.error(JSON.stringify({stage: 'STOPPED', code: error instanceof FlowError ? error.code : 'LOCAL_INPUT_OR_IO_ERROR', paymentExecuted: false}));
  process.exitCode = 1;
}
