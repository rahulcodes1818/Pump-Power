// Fixed-point financial arithmetic.
// Money is stored and calculated in integer paise (₹1 = 100 paise).
// Fuel quantity is stored in integer millilitres (1 L = 1000 ml, 0.001 L
// precision, matching dispenser/ATG display resolution).
// Conversion uses decimal-string rounding (half away from zero) so values
// like 1.005 or 2.675 do not drift through binary floating point.

function decimalToScaled(value: number, scale: number): number {
  if (!Number.isFinite(value)) throw new Error("Amount/quantity must be a finite number.");
  const neg = value < 0;
  const text = Math.abs(value).toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
  const [whole = "0", frac = ""] = text.split(".");
  const digits = scale === 100 ? 2 : 3;
  const kept = (frac + "000").slice(0, digits);
  const rest = frac.slice(digits);
  let scaled = Number(whole) * scale + Number(kept || "0");
  if (rest && Number(rest[0]) >= 5) scaled += 1;
  if (!Number.isSafeInteger(scaled)) throw new Error("Amount/quantity is too large for exact paise/millilitre storage.");
  return neg ? -scaled : scaled;
}

export const toPaise = (rupees: number): number => decimalToScaled(rupees, 100);
export const toMilli = (litres: number): number => decimalToScaled(litres, 1000);
export const paiseToRupees = (paise: number): number => paise / 100;
export const milliToLitres = (milli: number): number => milli / 1000;

/** Exact percentage of a paise amount, rounded half away from zero. */
export function percentOfPaise(paise: number, percent: number): number {
  const bp = Math.round(percent * 100); // basis points of percent, 2dp rate precision
  const raw = paise * bp;
  const rounded = Math.floor((Math.abs(raw) + 5000) / 10000);
  return raw < 0 ? -rounded : rounded;
}

/** qty (millilitres) × rate (paise per litre) → paise, exact integer math. */
export function qtyRatePaise(qtyMilli: number, ratePaisePerLitre: number): number {
  const raw = qtyMilli * ratePaisePerLitre;
  const rounded = Math.floor((Math.abs(raw) + 500) / 1000);
  return raw < 0 ? -rounded : rounded;
}

export const sumPaise = (values: number[]): number => values.reduce((a, b) => a + b, 0);
export const formatPaise = (paise: number): string =>
  "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
