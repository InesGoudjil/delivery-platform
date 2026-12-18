/** A column or table the database doesn't have yet (PostgREST's schema cache, or Postgres itself). */
export function isUnknownColumn(error: { code?: string; message?: string } | null, column: string): boolean {
  return Boolean(error && (error.code === "PGRST204" || error.code === "42703") && error.message?.includes(column));
}

export function isUnknownTable(error: { code?: string } | null): boolean {
  return error?.code === "PGRST205" || error?.code === "42P01";
}
