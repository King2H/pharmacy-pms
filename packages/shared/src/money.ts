/**
 * Exact money arithmetic for ETB (ADR-0004, ADR-0008). Never floating point.
 *
 * A `Money` holds an integer number of ten-thousandths of a birr (4 decimal places), the precision of a
 * unit cost (`numeric(14,4)`). Amounts on documents have 2 decimal places (`numeric(14,2)`): round them
 * with `round()` before storing. Values come in and go out as decimal strings, as PostgreSQL and the API
 * send them; JavaScript numbers are accepted only when they are whole.
 *
 * Rounding is "half away from zero" (1.005 → 1.01, -1.005 → -1.01), the usual commercial rule.
 */

/** Decimal places held internally. */
export const MONEY_SCALE = 4;
/** Decimal places of an amount on a document, receipt or report. */
export const AMOUNT_DECIMALS = 2;

/** A money amount as the API sends it: up to 2 decimal places, e.g. "1234.50". */
export const AMOUNT_PATTERN = /^-?\d{1,12}(\.\d{1,2})?$/;
/** A unit cost as the API sends it: up to 4 decimal places, e.g. "3.1250". */
export const UNIT_COST_PATTERN = /^-?\d{1,10}(\.\d{1,4})?$/;

const ONE = 10n ** BigInt(MONEY_SCALE);
const DECIMAL = /^([+-])?(\d+)(?:\.(\d+))?$/;

export class MoneyError extends Error {
  override name = 'MoneyError';
}

/** A decimal written as an exact fraction numerator / 10^decimals. */
interface Fraction {
  numerator: bigint;
  denominator: bigint;
}

function parseDecimal(value: string | number | bigint, what: string): Fraction {
  if (typeof value === 'bigint') return { numerator: value, denominator: 1n };
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new MoneyError(`${what} must be a whole number or a decimal string, not ${value}`);
    }
    return { numerator: BigInt(value), denominator: 1n };
  }
  const match = DECIMAL.exec(value.trim());
  if (!match) throw new MoneyError(`${what} is not a decimal number: "${value}"`);
  const [, sign, whole, fraction = ''] = match;
  const digits = BigInt(`${whole}${fraction}`);
  return { numerator: sign === '-' ? -digits : digits, denominator: 10n ** BigInt(fraction.length) };
}

/** numerator / denominator rounded half away from zero. `denominator` must not be 0. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const quotient = n / d + (2n * (n % d) >= d ? 1n : 0n);
  return negative ? -quotient : quotient;
}

function decimalsStep(decimals: number): bigint {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MONEY_SCALE) {
    throw new MoneyError(`Decimal places must be a whole number from 0 to ${MONEY_SCALE}, not ${decimals}`);
  }
  return 10n ** BigInt(MONEY_SCALE - decimals);
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export class Money {
  /** Ten-thousandths of a birr. */
  private readonly units: bigint;

  private constructor(units: bigint) {
    this.units = units;
  }

  static readonly zero = new Money(0n);

  /**
   * From a decimal string ("1234.50", "-3.1250") or a whole number. More than 4 decimal places is refused
   * rather than silently rounded: such a value is a mistake upstream.
   */
  static of(value: string | number | bigint): Money {
    const { numerator, denominator } = parseDecimal(value, 'A money amount');
    if (denominator > ONE) {
      throw new MoneyError(`A money amount has at most ${MONEY_SCALE} decimal places: "${String(value)}"`);
    }
    return new Money((numerator * ONE) / denominator);
  }

  static sum(amounts: readonly Money[]): Money {
    return new Money(amounts.reduce((total, amount) => total + amount.units, 0n));
  }

  static min(first: Money, ...rest: Money[]): Money {
    return rest.reduce((min, m) => (m.units < min.units ? m : min), first);
  }

  static max(first: Money, ...rest: Money[]): Money {
    return rest.reduce((max, m) => (m.units > max.units ? m : max), first);
  }

  plus(other: Money): Money {
    return new Money(this.units + other.units);
  }

  minus(other: Money): Money {
    return new Money(this.units - other.units);
  }

  negate(): Money {
    return new Money(-this.units);
  }

  abs(): Money {
    return this.units < 0n ? this.negate() : this;
  }

  /**
   * Multiplied by a quantity or a decimal factor ("0.15", "1.5"), rounded to 4 decimal places.
   * Round the result with `round()` for a document amount.
   */
  times(factor: string | number | bigint): Money {
    const { numerator, denominator } = parseDecimal(factor, 'A factor');
    return new Money(divideRounded(this.units * numerator, denominator));
  }

  /** `rate` percent of this amount ("15" → 15 %), rounded to 4 decimal places. */
  percent(rate: string | number | bigint): Money {
    const { numerator, denominator } = parseDecimal(rate, 'A rate');
    return new Money(divideRounded(this.units * numerator, denominator * 100n));
  }

  /** Divided by a quantity or a decimal ("12" units in a lot), rounded to 4 decimal places: a unit cost. */
  dividedBy(divisor: string | number | bigint): Money {
    const { numerator, denominator } = parseDecimal(divisor, 'A divisor');
    if (numerator === 0n) throw new MoneyError('Cannot divide money by zero');
    return new Money(divideRounded(this.units * denominator, numerator));
  }

  /** Rounded to `decimals` places (default 2, a document amount), half away from zero. */
  round(decimals: number = AMOUNT_DECIMALS): Money {
    const step = decimalsStep(decimals);
    return new Money(divideRounded(this.units, step) * step);
  }

  /** Rounded to a multiple of `increment` (cash rounding to 0.50 or 1.00 ETB), half away from zero. */
  roundToIncrement(increment: Money): Money {
    if (increment.units <= 0n) throw new MoneyError('A rounding increment must be more than zero');
    return new Money(divideRounded(this.units, increment.units) * increment.units);
  }

  /**
   * Splits this amount in proportion to whole-number `weights`, in steps of `decimals` places (default 2),
   * so that the parts add up exactly to the amount: a sale discount spread over its lines, a delivery
   * charge over receipt lines. Leftover cents go to the parts with the largest remainders, earliest first.
   */
  allocate(weights: readonly number[], decimals: number = AMOUNT_DECIMALS): Money[] {
    const step = decimalsStep(decimals);
    if (this.units % step !== 0n) {
      throw new MoneyError(`Round the amount to ${decimals} decimal places before splitting it: ${this.toString()}`);
    }
    if (weights.length === 0 || weights.some((w) => !Number.isSafeInteger(w) || w < 0)) {
      throw new MoneyError('Weights must be a non-empty list of whole numbers that are not negative');
    }
    const total = weights.reduce((sum, w) => sum + BigInt(w), 0n);
    if (total === 0n) throw new MoneyError('At least one weight must be more than zero');

    const negative = this.units < 0n;
    const steps = (negative ? -this.units : this.units) / step;
    const parts = weights.map((w, index) => {
      const exact = steps * BigInt(w);
      return { index, share: exact / total, remainder: exact % total };
    });
    let leftover = steps - parts.reduce((sum, p) => sum + p.share, 0n);
    for (const part of [...parts].sort((a, b) =>
      a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1,
    )) {
      if (leftover === 0n) break;
      part.share += 1n;
      leftover -= 1n;
    }
    return parts.map((p) => new Money((negative ? -p.share : p.share) * step));
  }

  compare(other: Money): -1 | 0 | 1 {
    return this.units < other.units ? -1 : this.units > other.units ? 1 : 0;
  }

  equals(other: Money): boolean {
    return this.units === other.units;
  }

  lessThan(other: Money): boolean {
    return this.units < other.units;
  }

  greaterThan(other: Money): boolean {
    return this.units > other.units;
  }

  isZero(): boolean {
    return this.units === 0n;
  }

  isNegative(): boolean {
    return this.units < 0n;
  }

  isPositive(): boolean {
    return this.units > 0n;
  }

  /** Exactly `decimals` places (default 2), rounded half away from zero: "1234.50". */
  toFixed(decimals: number = AMOUNT_DECIMALS): string {
    const rounded = divideRounded(this.units, decimalsStep(decimals));
    const negative = rounded < 0n;
    const digits = (negative ? -rounded : rounded).toString().padStart(decimals + 1, '0');
    const whole = digits.slice(0, digits.length - decimals);
    const fraction = digits.slice(digits.length - decimals);
    return `${negative ? '-' : ''}${whole}${decimals > 0 ? `.${fraction}` : ''}`;
  }

  /** The exact value with at least 2 decimal places, no trailing zeros beyond them: "12.50", "3.125". */
  toString(): string {
    let text = this.toFixed(MONEY_SCALE);
    while (text.endsWith('0') && text.length - text.indexOf('.') - 1 > AMOUNT_DECIMALS) text = text.slice(0, -1);
    return text;
  }

  /** JSON carries the exact decimal string, never a number. */
  toJSON(): string {
    return this.toString();
  }

  /** For display: "ETB 1,234.50" (en) or "1,234.50 ብር" (am), rounded to `decimals` places. */
  format(locale: 'am' | 'en', decimals: number = AMOUNT_DECIMALS): string {
    const fixed = this.toFixed(decimals);
    const negative = fixed.startsWith('-');
    const [whole = '', fraction] = (negative ? fixed.slice(1) : fixed).split('.');
    const number = `${negative ? '-' : ''}${groupThousands(whole)}${fraction === undefined ? '' : `.${fraction}`}`;
    return locale === 'am' ? `${number} ብር` : `ETB ${number}`;
  }
}
