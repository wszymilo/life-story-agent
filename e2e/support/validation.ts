/**
 * Runtime type guards shared by E2E support code.
 *
 * Fetch and file payloads arrive as `unknown` at these boundaries. Narrow them
 * with these helpers before returning a typed value, instead of asserting with
 * `as`.
 */

/** True when the value is a plain object with string keys. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Return a required string field or throw a labelled error. */
export function expectString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`${field} must be a string`)
  }
  return value
}

/** Return a required number field or throw a labelled error. */
export function expectNumber(value: unknown, field: string): number {
  if (typeof value !== 'number') {
    throw new Error(`${field} must be a number`)
  }
  return value
}

/** Return a string field that may be null, or throw a labelled error. */
export function expectNullableString(
  value: unknown,
  field: string,
): string | null {
  if (value === null) return null
  if (typeof value !== 'string') {
    throw new Error(`${field} must be a string or null`)
  }
  return value
}

/** Return a required array of strings or throw a labelled error. */
export function expectStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${field} must be an array of strings`)
  }
  return value
}
