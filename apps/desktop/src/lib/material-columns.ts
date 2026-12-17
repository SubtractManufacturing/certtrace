import {
  type FieldSchemaV1,
  type MaterialTableColumnV1,
  materialTableColumnIdentity,
} from "@certtrace/types";

export type MaterialColumnKind =
  | "id"
  | "field"
  | "identifier"
  | "size"
  | "identifiers"
  | "attachments"
  | "library";

export interface MaterialColumn {
  kind: MaterialColumnKind;
  key: string;
  label: string;
}

export type AnyMaterialColumn = MaterialTableColumnV1 | MaterialColumn;

export type MaterialColumnDropPlacement = "before" | "after";

export interface BuildDisplayedMaterialColumnsOptions {
  overrideColumns?: readonly MaterialTableColumnV1[];
  showLibraryColumn?: boolean;
}

/** Shipped default list columns for the new field model (PRD #77 / issue #79). */
const DEFAULT_FIELD_KEYS = ["family", "alloy", "temper", "supplier", "storage_location"] as const;

const DEFAULT_TABLE_COLUMNS: readonly MaterialTableColumnV1[] = [
  { kind: "id" },
  ...DEFAULT_FIELD_KEYS.map((key) => ({ kind: "field" as const, key })),
  { kind: "attachments" },
  { kind: "identifiers" },
];

export function isPinnedMaterialColumn(column: AnyMaterialColumn): boolean {
  return column.kind === "id";
}

export function materialColumnIdentity(column: AnyMaterialColumn): string {
  return column.kind === "field" || column.kind === "identifier"
    ? materialTableColumnIdentity({ kind: column.kind, key: column.key })
    : column.kind;
}

export function resolvedMaterialColumnIdentity(column: MaterialColumn): string {
  return materialColumnIdentity(column);
}

/**
 * Deduplicate table columns by identity and pin `{ kind: "id" }` at index 0.
 * Preserves the relative order of all other columns.
 */
export function ensureIdColumnPinned(
  columns: readonly MaterialTableColumnV1[],
): MaterialTableColumnV1[] {
  const seen = new Set<string>(["id"]);
  const result: MaterialTableColumnV1[] = [{ kind: "id" }];

  for (const column of columns) {
    const identity = materialTableColumnIdentity(column);
    if (seen.has(identity)) {
      continue;
    }
    seen.add(identity);
    result.push(column);
  }

  return result;
}

export function normalizeMaterialColumns(
  columns: readonly MaterialTableColumnV1[],
): MaterialTableColumnV1[] {
  return ensureIdColumnPinned(columns);
}

export function defaultMaterialColumns(schema: FieldSchemaV1): MaterialColumn[] {
  return resolveSelectedColumns(schema, DEFAULT_TABLE_COLUMNS);
}

export function materialColumns(schema: FieldSchemaV1): MaterialColumn[] {
  return schema.tableColumns
    ? resolveSelectedColumns(schema, schema.tableColumns)
    : defaultMaterialColumns(schema);
}

/**
 * Resolve table columns for a schema, preferring a machine-local override when supplied.
 * Guarantees the pinned `id` column is present at index 0 and drops deleted definitions.
 */
export function resolveMaterialColumns(
  schema: FieldSchemaV1,
  configuredColumns?: readonly MaterialTableColumnV1[],
): MaterialColumn[] {
  if (configuredColumns) {
    return resolveSelectedColumns(schema, configuredColumns);
  }
  return materialColumns(schema);
}

/**
 * Resolve displayed table columns, optionally injecting the runtime-only `library` column
 * for the All-libraries aggregate view.
 */
export function buildDisplayedMaterialColumns(
  schema: FieldSchemaV1,
  options: BuildDisplayedMaterialColumnsOptions = {},
): MaterialColumn[] {
  const base = resolveMaterialColumns(schema, options.overrideColumns);
  if (!options.showLibraryColumn) {
    return base;
  }

  const identifiersIndex = base.findIndex((column) => column.kind === "identifiers");
  const libraryColumn: MaterialColumn = {
    kind: "library",
    key: "libraryName",
    label: "Library",
  };
  if (identifiersIndex === -1) {
    return [...base, libraryColumn];
  }
  return [...base.slice(0, identifiersIndex), libraryColumn, ...base.slice(identifiersIndex)];
}

/**
 * Convert runtime `MaterialColumn[]` back to persisted `MaterialTableColumnV1[]`,
 * stripping the synthetic `library` column and keeping `id` pinned at index 0.
 */
export function toPersistedMaterialColumns(
  columns: readonly MaterialColumn[],
): MaterialTableColumnV1[] {
  const persisted: MaterialTableColumnV1[] = [];

  for (const column of columns) {
    switch (column.kind) {
      case "library":
        break;
      case "field":
        persisted.push({ kind: "field", key: column.key });
        break;
      case "identifier":
        persisted.push({ kind: "identifier", key: column.key });
        break;
      case "id":
      case "size":
      case "attachments":
      case "identifiers":
        persisted.push({ kind: column.kind });
        break;
    }
  }

  return ensureIdColumnPinned(persisted);
}

/**
 * Reorder columns by stable identity with drop placement (`before` or `after`).
 * Pinned `id` can never be moved, and no column can be placed ahead of index 0 (`id`).
 */
export function reorderMaterialColumns<T extends AnyMaterialColumn>(
  columns: readonly T[],
  fromIdentity: string,
  toIdentity: string,
  placement: MaterialColumnDropPlacement = "before",
): T[] {
  const fromIndex = columns.findIndex((column) => materialColumnIdentity(column) === fromIdentity);
  if (fromIndex === -1 || isPinnedMaterialColumn(columns[fromIndex]!)) {
    return [...columns];
  }
  if (fromIdentity === toIdentity) {
    return [...columns];
  }
  if (!columns.some((column) => materialColumnIdentity(column) === toIdentity)) {
    return [...columns];
  }

  const moved = columns[fromIndex]!;
  const withoutMoved = columns.filter((_, index) => index !== fromIndex);
  const targetIndex = withoutMoved.findIndex(
    (column) => materialColumnIdentity(column) === toIdentity,
  );
  if (targetIndex === -1) {
    return [...columns];
  }

  const rawInsertIndex = placement === "after" ? targetIndex + 1 : targetIndex;
  const minInsertIndex = withoutMoved[0] && isPinnedMaterialColumn(withoutMoved[0]) ? 1 : 0;
  const insertIndex = Math.max(minInsertIndex, rawInsertIndex);

  const next = [...withoutMoved];
  next.splice(insertIndex, 0, moved);
  return next;
}

/**
 * Reorder columns by index.
 * Pinned `id` can never be moved, and target indices are clamped behind index 0 when `id` is pinned.
 */
export function reorderMaterialColumnsByIndex<T extends AnyMaterialColumn>(
  columns: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (fromIndex < 0 || fromIndex >= columns.length) {
    return [...columns];
  }
  const moved = columns[fromIndex]!;
  if (isPinnedMaterialColumn(moved)) {
    return [...columns];
  }

  const minIndex = columns[0] && isPinnedMaterialColumn(columns[0]) ? 1 : 0;
  const maxIndex = columns.length - 1;
  const clampedToIndex = Math.min(maxIndex, Math.max(minIndex, toIndex));
  if (clampedToIndex === fromIndex) {
    return [...columns];
  }

  const next = [...columns];
  next.splice(fromIndex, 1);
  next.splice(clampedToIndex, 0, moved);
  return next;
}

export function canMoveMaterialColumn<T extends AnyMaterialColumn>(
  columns: readonly T[],
  identity: string,
  delta: -1 | 1,
): boolean {
  const index = columns.findIndex((column) => materialColumnIdentity(column) === identity);
  if (index === -1 || isPinnedMaterialColumn(columns[index]!)) {
    return false;
  }
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= columns.length) {
    return false;
  }
  return !isPinnedMaterialColumn(columns[targetIndex]!);
}

/** Move a column one slot left/up (`-1`) or right/down (`+1`), refusing to move or cross pinned `id`. */
export function moveMaterialColumn<T extends AnyMaterialColumn>(
  columns: readonly T[],
  identity: string,
  delta: -1 | 1,
): T[] {
  if (!canMoveMaterialColumn(columns, identity, delta)) {
    return [...columns];
  }
  const index = columns.findIndex((column) => materialColumnIdentity(column) === identity);
  const targetIndex = index + delta;
  const next = [...columns];
  [next[index], next[targetIndex]] = [next[targetIndex]!, next[index]!];
  return next;
}

/**
 * Toggle visibility of a persisted column.
 * Refuses to hide pinned `id`; enabling a column appends it to the end.
 */
export function toggleMaterialColumn(
  columns: readonly MaterialTableColumnV1[],
  option: MaterialTableColumnV1,
  checked?: boolean,
): MaterialTableColumnV1[] {
  const normalized = ensureIdColumnPinned(columns);
  if (isPinnedMaterialColumn(option)) {
    return normalized;
  }

  const identity = materialTableColumnIdentity(option);
  const currentlyPresent = normalized.some(
    (column) => materialTableColumnIdentity(column) === identity,
  );
  const shouldInclude = checked ?? !currentlyPresent;

  if (shouldInclude) {
    return currentlyPresent ? normalized : [...normalized, option];
  }
  return normalized.filter((column) => materialTableColumnIdentity(column) !== identity);
}

export interface MaterialColumnOption {
  column: MaterialTableColumnV1;
  label: string;
}

export function materialColumnOptions(schema: FieldSchemaV1): MaterialColumnOption[] {
  return [
    { column: { kind: "id" }, label: "ID" },
    ...schema.fields.map((field) => ({
      column: { kind: "field" as const, key: field.key },
      label: field.label,
    })),
    ...schema.identifierKinds.map((kind) => ({
      column: { kind: "identifier" as const, key: kind.key },
      label: kind.label,
    })),
    { column: { kind: "attachments" }, label: "Attachment count" },
    { column: { kind: "size" }, label: "Size" },
    { column: { kind: "identifiers" }, label: "Identifiers (compact)" },
  ];
}

function resolveSelectedColumns(
  schema: FieldSchemaV1,
  selected: readonly MaterialTableColumnV1[],
): MaterialColumn[] {
  const normalized = ensureIdColumnPinned(selected);
  const fieldByKey = new Map(schema.fields.map((field) => [field.key, field]));
  const identifierByKey = new Map(schema.identifierKinds.map((kind) => [kind.key, kind]));
  const columns: MaterialColumn[] = [];

  for (const column of normalized) {
    switch (column.kind) {
      case "id":
        columns.push({ kind: "id", key: "id", label: "ID" });
        break;
      case "field": {
        const field = fieldByKey.get(column.key);
        if (field) {
          columns.push({ kind: "field", key: field.key, label: field.label });
        }
        break;
      }
      case "identifier": {
        const kind = identifierByKey.get(column.key);
        if (kind) {
          columns.push({ kind: "identifier", key: kind.key, label: kind.label });
        }
        break;
      }
      case "attachments":
        columns.push({ kind: "attachments", key: "attachments", label: "Attachments" });
        break;
      case "size":
        columns.push({ kind: "size", key: "size", label: "Size" });
        break;
      case "identifiers":
        if (schema.identifierKinds.length > 0) {
          columns.push({ kind: "identifiers", key: "identifiers", label: "Identifiers" });
        }
        break;
    }
  }

  return columns;
}
