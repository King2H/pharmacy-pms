// Types for styleSources.mjs, which the web app's style test imports.
export declare const webSrc: string;
export declare const legacyCss: string;
export declare const BUILT_FROM_PIECES: readonly { file: string; prefix: string }[];
export declare function legacyClasses(css?: string): Set<string>;
export declare function sourceFiles(dir?: string): string[];
export interface ClassAttribute {
  line: number;
  classes: string[];
  /** Lines where part of a class name is built from pieces. */
  pieces: number[];
}
export declare function classStrings(
  file: string,
  text?: string,
): { attributes: ClassAttribute[]; literals: string[]; constantClasses: string[] };
export declare function tailwindGenerates(): Promise<(candidates: Iterable<string>) => Set<string>>;
