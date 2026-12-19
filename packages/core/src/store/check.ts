// Small structural checks for stored items; each returns a reason or undefined.

import { fail, ok, type Result } from '../result.js';

export type Check = (value: unknown) => string | undefined;

export const isString: Check = (v) => (typeof v === 'string' ? undefined : 'expected a string');

export const isNonEmptyString: Check = (v) =>
  typeof v === 'string' && v.trim() !== '' ? undefined : 'expected a non-empty string';

export const isBoolean: Check = (v) => (typeof v === 'boolean' ? undefined : 'expected a boolean');
/** A flag written only when set. */
export const isTrue: Check = (v) => (v === true ? undefined : 'expected true');

export function isOneOf(values: readonly string[]): Check {
  return (v) =>
    typeof v === 'string' && values.includes(v)
      ? undefined
      : `expected one of ${values.join(', ')}`;
}

export function matches(pattern: RegExp): Check {
  return (v) =>
    typeof v === 'string' && pattern.test(v) ? undefined : `expected ${String(pattern)}`;
}

export function arrayOf(item: Check, { nonEmpty = false } = {}): Check {
  return (v) => {
    if (!Array.isArray(v)) return 'expected an array';
    if (nonEmpty && v.length === 0) return 'expected at least one element';
    for (const [i, element] of v.entries()) {
      const problem = item(element);
      if (problem !== undefined) return `[${String(i)}]: ${problem}`;
    }
    return undefined;
  };
}

/** Checks named fields of an object; fields listed in `optional` may be absent. */
export function object(
  fields: Readonly<Record<string, Check>>,
  optional: readonly string[] = [],
): Check {
  return (v) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'expected an object';
    const record = v as Record<string, unknown>;
    for (const [name, check] of Object.entries(fields)) {
      if (!(name in record) && optional.includes(name)) continue;
      const problem = check(record[name]);
      if (problem !== undefined) return `${name}: ${problem}`;
    }
    return undefined;
  };
}

/** Turns a structural check into a validator for a type the check describes. */
export function validator<T>(check: Check): (value: unknown) => Result<T> {
  return (value) => {
    const problem = check(value);
    return problem === undefined ? ok(value as T) : fail(problem);
  };
}
