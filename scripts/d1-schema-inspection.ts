export type D1SchemaObject = {
  type: string;
  name: string;
  tbl_name: string;
  sql: string | null;
};

export function isApplicationSchemaObject(
  object: Pick<D1SchemaObject, "name" | "tbl_name">,
): boolean {
  const isInternalName = (name: string) => {
    const normalized = name.toLowerCase();
    return (
      normalized.startsWith("sqlite_") ||
      normalized.startsWith("_cf_") ||
      normalized === "d1_migrations"
    );
  };

  return (
    !isInternalName(object.name) &&
    !isInternalName(object.tbl_name)
  );
}

export function quoteSqliteIdentifier(identifier: string): string {
  if (!identifier) throw new Error("SQLite identifiers cannot be empty.");
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function tableInfoStatement(tableName: string): string {
  return `PRAGMA table_info(${quoteSqliteIdentifier(tableName)})`;
}

export function extractD1Rows(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    for (const item of value) {
      const rows = extractD1Rows(item);
      if (rows.length > 0) return rows;
    }
    return [];
  }

  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;

  if (Array.isArray(record.results)) {
    const rows = record.results;
    if (rows.every((row) => row && typeof row === "object" && !Array.isArray(row))) {
      return rows as Record<string, unknown>[];
    }
  }

  for (const child of Object.values(record)) {
    const rows = extractD1Rows(child);
    if (rows.length > 0) return rows;
  }
  return [];
}
