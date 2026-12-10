import { createDatabase } from '../src/db/database.js';
import { reconcileLedger } from '../src/modules/inventory/index.js';

// npm run ledger:check: every stock balance must be the sum of its movements (#51, ADR-0004). Exits 1 and lists
// the lots and locations where it is not. Read-only; runs as the API's user.
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL must be set');
  process.exit(1);
}

const database = createDatabase(url, { max: 1 });
try {
  const differences = await reconcileLedger(database.db);
  if (differences.length === 0) {
    console.log('Stock ledger sound: every balance is the sum of its movements.');
  } else {
    console.error(`Stock ledger and balances DIFFER at ${differences.length} lot(s) and location(s):`);
    for (const d of differences.slice(0, 50)) {
      console.error(`  lot ${d.lotId} at ${d.locationId}: movements ${d.ledger}, balance ${d.balance}`);
    }
    process.exitCode = 1;
  }
} finally {
  await database.close();
}
