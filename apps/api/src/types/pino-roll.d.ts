// pino-roll ships no types; this covers the options the API uses (lib/log.ts).
declare module 'pino-roll' {
  import type { DestinationStream } from 'pino';

  interface RollOptions {
    file: string;
    extension?: string;
    frequency?: 'daily' | 'hourly' | number;
    dateFormat?: string;
    mkdir?: boolean;
    limit?: { count: number };
  }

  export default function roll(options: RollOptions): Promise<DestinationStream & { end(): void }>;
}
