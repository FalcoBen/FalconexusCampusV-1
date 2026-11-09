/**
 * Helpers for translating Prisma errors without importing the generated client
 * into call sites that only need to inspect `code` / `meta`.
 *
 * Prisma throws `PrismaClientKnownRequestError` with:
 *   P2002 unique constraint violation  -> 409
 *   P2003 foreign key violation       -> 400
 *   P2025 record required but missing -> 404
 */

type PrismaKnownError = {
  code?: unknown;
  meta?: { target?: unknown; field_name?: unknown };
};

const asKnownError = (error: unknown): PrismaKnownError | null =>
  typeof error === 'object' && error !== null
    ? (error as PrismaKnownError)
    : null;

export const prismaErrorCode = (error: unknown): string | null => {
  const code = asKnownError(error)?.code;
  return typeof code === 'string' ? code : null;
};

const targetFields = (target: unknown): string[] => {
  if (typeof target === 'string') return [target];
  if (Array.isArray(target)) {
    return target.filter((value): value is string => typeof value === 'string');
  }
  return [];
};

/**
 * Column names (or the Postgres constraint/index name) behind a P2002.
 * Prisma usually reports `meta.target = ['email']`; some drivers report
 * `meta.field_name = 'users_email_key'` instead, so both are returned.
 */
export const uniqueViolationFields = (error: unknown): string[] => {
  if (prismaErrorCode(error) !== 'P2002') return [];
  const meta = asKnownError(error)?.meta;
  const fields = targetFields(meta?.target);
  if (typeof meta?.field_name === 'string') fields.push(meta.field_name);
  return fields;
};

/**
 * True for a P2002. With `field`, only when that column (or a constraint name
 * containing it) caused the violation.
 */
export const isUniqueViolation = (error: unknown, field?: string): boolean => {
  if (prismaErrorCode(error) !== 'P2002') return false;
  if (!field) return true;
  const needle = field.toLowerCase();
  return uniqueViolationFields(error).some((value) =>
    value.toLowerCase().includes(needle),
  );
};
