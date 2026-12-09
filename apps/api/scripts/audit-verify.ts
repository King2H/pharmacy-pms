import { createDatabase } from '../src/db/database.js';
import { verifyAuditChain } from '../src/modules/audit/audit.service.js';

// npm run audit:verify: recomputes every hash and link of the audit chain (#20). Exits 1 if anything was
// changed, removed or cut off, naming the first event that fails. Read-only; runs as the API's user.
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL must be set');
  process.exit(1);
}

const database = createDatabase(url, { max: 1 });
try {
  const report = await verifyAuditChain(database.db);
  if (report.ok) {
    console.log(`Audit chain intact: ${report.checked} events, last #${report.lastSeq ?? '-'}.`);
  } else {
    const where = report.problem?.seq ? `event #${report.problem.seq}` : 'the head';
    const why = {
      hash_mismatch: 'its content no longer matches its hash (it was changed)',
      broken_link: 'it does not follow the event before it (one was removed or reordered)',
      head_mismatch: 'the last event is not the recorded head (events were removed from the end)',
    }[report.problem?.problem ?? 'head_mismatch'];
    console.error(`Audit chain BROKEN at ${where}: ${why}. ${report.checked} events before it are intact.`);
    process.exitCode = 1;
  }
} finally {
  await database.close();
}
