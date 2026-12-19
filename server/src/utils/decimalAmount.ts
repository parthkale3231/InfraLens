const SCALE_DIGITS = 8;
const SCALE_FACTOR = 10n ** BigInt(SCALE_DIGITS);

/**
 * Parses an AWS decimal monetary string (including negative credits/refunds or scientific
 * notation such as "1.5E-4") into an exact scaled 10^-8 integer BigInt without float drift.
 */
export function parseDecimalToScaledBigInt(raw: string | undefined): bigint {
  const trimmed = (raw ?? "0").trim();
  if (trimmed.length === 0) {
    return 0n;
  }

  let normalized = trimmed;
  if (/e/i.test(trimmed)) {
    const match = /^([+-]?\d+(?:\.\d+)?)[eE]([+-]?\d+)$/.exec(trimmed);
    if (!match) {
      throw new Error(`Invalid decimal monetary string: "${trimmed}"`);
    }
    const mantissa = match[1]!;
    const exponent = Number.parseInt(match[2]!, 10);
    const sign = mantissa.startsWith("-") ? "-" : "";
    const unsigned = mantissa.replace(/^[+-]/, "");
    const parts = unsigned.split(".");
    const intPart = parts[0] ?? "0";
    const fracPart = parts[1] ?? "";
    const digits = `${intPart}${fracPart}`;
    const pointPos = intPart.length + exponent;

    if (pointPos <= 0) {
      normalized = `${sign}0.${"0".repeat(Math.abs(pointPos))}${digits}`;
    } else if (pointPos >= digits.length) {
      normalized = `${sign}${digits}${"0".repeat(pointPos - digits.length)}`;
    } else {
      normalized = `${sign}${digits.slice(0, pointPos)}.${digits.slice(pointPos)}`;
    }
  }

  const signMatch = /^([+-])?(.*)$/.exec(normalized);
  const negative = signMatch?.[1] === "-";
  const body = (signMatch?.[2] ?? normalized).trim();

  if (!/^\d+(?:\.\d+)?$/.test(body)) {
    throw new Error(`Invalid decimal monetary string: "${trimmed}"`);
  }

  const [wholeStr = "0", fracStr = ""] = body.split(".");
  const paddedFrac = `${fracStr}${"0".repeat(SCALE_DIGITS + 1)}`;
  const mainFrac = paddedFrac.slice(0, SCALE_DIGITS);
  const roundingDigit = paddedFrac[SCALE_DIGITS] ?? "0";

  let scaled = BigInt(wholeStr) * SCALE_FACTOR + BigInt(mainFrac);
  if (roundingDigit >= "5") {
    scaled += 1n;
  }

  return negative ? -scaled : scaled;
}

const MEANINGFUL_CURRENCY_BASELINE_SCALED = 1_000_000n; // $0.01 in 10^-8 scale

/**
 * Formats an exact 10^-8 scaled BigInt into a stable human-readable monetary string.
 * Normalizes negative zero cleanly after rounding so tiny negative residuals format
 * as "0.00", while preserving legitimate negative costs/credits and up to 4 decimals
 * for non-zero sub-cent amounts.
 */
export function formatScaledBigIntToDecimalString(value: bigint): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;

  // Round to 4 decimal places cleanly when micro-fraction exists, else 2 decimals.
  const microRemainder = abs % 1_000_000n; // Remainder beyond 2 decimal places (10^-2 = 10^6 scaled)
  const useFourDecimals = abs > 0n && abs < 1_000_000n && microRemainder !== 0n;

  if (useFourDecimals) {
    const unitStep = 10_000n; // 10^-4
    let units = abs / unitStep;
    if ((abs % unitStep) * 2n >= unitStep) {
      units += 1n;
    }
    if (units === 0n) {
      return "0.00";
    }
    const whole = units / 10_000n;
    const frac = (units % 10_000n).toString().padStart(4, "0");
    return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
  }

  const centStep = 1_000_000n; // 10^-2
  let cents = abs / centStep;
  if ((abs % centStep) * 2n >= centStep) {
    cents += 1n;
  }
  if (cents === 0n) {
    return "0.00";
  }
  const whole = cents / 100n;
  const frac = (cents % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole.toString()}.${frac}`;
}

export function computeSharePercent(part: bigint, total: bigint): number | null {
  if (total < MEANINGFUL_CURRENCY_BASELINE_SCALED || part < 0n) {
    return null;
  }
  const basisPoints = (part * 10000n) / total;
  return Number(basisPoints) / 100;
}

export function computeComparableDeltaPercent(
  current: bigint,
  previous: bigint,
): number | null {
  // Omit percentage change when comparison baseline is zero, negative, or below $0.01
  // so tiny free-tier/credit rounding residuals never produce misleading spikes.
  if (previous < MEANINGFUL_CURRENCY_BASELINE_SCALED) {
    return null;
  }
  const diff = current - previous;
  const scaledPct = (diff * 10000n) / previous;
  const pct = Number(scaledPct) / 100;
  return Number.isFinite(pct) ? pct : null;
}
