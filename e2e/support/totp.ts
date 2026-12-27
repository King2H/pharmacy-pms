import { createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The authenticator app, for the journeys (#170): RFC 6238 codes (SHA-1, 30 seconds, 6 digits) from the key the
 * set-up screen shows. The keys are kept in a file between the journeys, which run in order, and a code is never
 * used twice: the server refuses that.
 */
const store = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test-results', 'authenticator.json');

interface Account {
  secret: string;
  lastStep: number;
}

function load(): Record<string, Account> {
  try {
    return JSON.parse(readFileSync(store, 'utf8')) as Record<string, Account>;
  } catch {
    return {};
  }
}

function save(accounts: Record<string, Account>) {
  mkdirSync(dirname(store), { recursive: true });
  writeFileSync(store, JSON.stringify(accounts));
}

function base32(text: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of text.replace(/\s/g, '').toUpperCase()) bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  const bytes = bits.match(/.{8}/g) ?? [];
  return Buffer.from(bytes.map((byte) => parseInt(byte, 2)));
}

function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32(secret)).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Adds the account to the app, as a user scanning the QR code would. */
export function addAccount(username: string, secret: string) {
  save({ ...load(), [username]: { secret: secret.replace(/\s/g, ''), lastStep: 0 } });
}

/** The code the app shows now, waiting for the next one if the last code it gave was this one. */
export async function nextCode(username: string): Promise<string> {
  const accounts = load();
  const account = accounts[username];
  if (!account) throw new Error(`No authenticator account for ${username}`);
  let step = Math.floor(Date.now() / 30_000);
  if (step <= account.lastStep) {
    await new Promise((resolve) => setTimeout(resolve, (account.lastStep + 1) * 30_000 - Date.now() + 500));
    step = account.lastStep + 1;
  }
  save({ ...accounts, [username]: { ...account, lastStep: step } });
  return codeAt(account.secret, step);
}
