import { z } from 'zod';
import { createDatabase } from '../src/db/database.js';
import { generateReferenceDataset, loadReferenceDataset } from '../src/db/referenceDataset.js';
import { withTransaction } from '../src/db/tx.js';

// npm run db:reference-data [-- <products>]: fills an empty catalogue with the reference dataset (15,000 products
// by default) for demos and performance checks. Refuses a catalogue that has products. Runs as the API's user.
const count = z.coerce.number().int().min(1).max(100_000).default(15_000).safeParse(process.argv[2]);
const url = process.env.DATABASE_URL;
if (!url || !count.success) {
  console.error('Usage: npm run db:reference-data [-- <products, default 15000>]   (DATABASE_URL must be set)');
  process.exit(1);
}

const database = createDatabase(url, { max: 1 });
try {
  const started = performance.now();
  const added = await withTransaction(database.db, (tx) =>
    loadReferenceDataset(tx, generateReferenceDataset({ products: count.data })),
  );
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  console.log(
    `Added ${added.products} products, ${added.units} units, ${added.barcodes} barcodes and ${added.generics} generics in ${seconds} s.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
