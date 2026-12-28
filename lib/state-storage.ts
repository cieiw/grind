type QueryResult = { error: { code?: string; message: string } | null };
let stateTable = "notes_states";

export async function queryStateTable<T extends QueryResult>(query: (table: string) => PromiseLike<T>): Promise<T> {
  const table = stateTable;
  const result = await query(table);
  // Older deployments still use the original table. Retry only a missing table,
  // never permission, authentication, or connectivity failures.
  if (table === "notes_states" && (result.error?.code === "PGRST205" || result.error?.code === "42P01")) {
    const legacyResult = await query("grind_states");
    if (!legacyResult.error) stateTable = "grind_states";
    return legacyResult;
  }
  return result;
}
