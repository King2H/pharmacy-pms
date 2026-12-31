// Types for check-css-baseline.mjs, which the web app's style test imports.
export declare const TOO_NEW: readonly { pattern: RegExp; what: string; since: string; unlessIn?: RegExp }[];
export declare function problems(css: string): { found: string[]; legacy: string[] };
