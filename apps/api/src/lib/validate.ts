/**
 * A ~90 line validator. Small enough to read in one sitting, which is worth
 * more here than a schema library's feature set.
 */
import { badRequest } from './errors';

export type Check<T> = (value: unknown, field: string) => T;

export function parse<S extends Record<string, Check<unknown>>>(
  input: unknown,
  schema: S,
): { [K in keyof S]: ReturnType<S[K]> } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw badRequest('Request body must be a JSON object');
  }
  const source = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [field, check] of Object.entries(schema)) {
    out[field] = check(source[field], field);
  }
  return out as { [K in keyof S]: ReturnType<S[K]> };
}

export function str(opts: { min?: number; max?: number; trim?: boolean } = {}): Check<string> {
  const { min = 1, max = 500, trim = true } = opts;
  return (value, field) => {
    if (typeof value !== 'string') throw badRequest(`${field} must be a string`);
    const out = trim ? value.trim() : value;
    if (out.length < min) throw badRequest(`${field} must be at least ${min} characters`);
    if (out.length > max) throw badRequest(`${field} must be at most ${max} characters`);
    return out;
  };
}

export function num(opts: { min?: number; max?: number } = {}): Check<number> {
  const { min = -Number.MAX_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = opts;
  return (value, field) => {
    const out = typeof value === 'string' ? Number(value) : value;
    if (typeof out !== 'number' || !Number.isFinite(out)) {
      throw badRequest(`${field} must be a number`);
    }
    if (out < min) throw badRequest(`${field} must be at least ${min}`);
    if (out > max) throw badRequest(`${field} must be at most ${max}`);
    return out;
  };
}

export function oneOf<T extends string>(values: readonly T[]): Check<T> {
  return (value, field) => {
    if (typeof value !== 'string' || !values.includes(value as T)) {
      throw badRequest(`${field} must be one of: ${values.join(', ')}`);
    }
    return value as T;
  };
}

export function email(): Check<string> {
  const check = str({ min: 3, max: 254 });
  return (value, field) => {
    const out = check(value, field).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out)) throw badRequest(`${field} must be a valid email`);
    return out;
  };
}

/** YYYY-MM-DD, validated as a real calendar date. */
export function isoDate(): Check<string> {
  return (value, field) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw badRequest(`${field} must be a date in YYYY-MM-DD form`);
    }
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || !parsed.toISOString().startsWith(value)) {
      throw badRequest(`${field} is not a valid date`);
    }
    return value;
  };
}

/** Absent or null -> undefined; otherwise run the inner check. */
export function optional<T>(check: Check<T>): Check<T | undefined> {
  return (value, field) => (value === undefined || value === null ? undefined : check(value, field));
}

export function withDefault<T>(check: Check<T>, fallback: T): Check<T> {
  return (value, field) => (value === undefined || value === null ? fallback : check(value, field));
}

/** Reads and parses a JSON body, turning malformed JSON into a 400. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw badRequest('Request body must be valid JSON');
  }
}
