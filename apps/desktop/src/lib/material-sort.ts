import { compareSizeSortKeys, materialSizeSortKey } from "@certtrace/library-engine";
import type { FieldSchemaV1, FieldValueV1 } from "@certtrace/types";
import type { IndexedMaterial } from "../hooks/useSearchIndex";
import { type MaterialColumn, resolvedMaterialColumnIdentity } from "./material-columns";
import { formatFieldValue, formatIdentifiersCue } from "./material-display";

export type MaterialSortDirection = "asc" | "desc";

export type MaterialTableSort = {
  columnId: string;
  direction: MaterialSortDirection;
} | null;

export interface EffectiveMaterialSort {
  columnId: string;
  direction: MaterialSortDirection;
}

export const DEFAULT_MATERIAL_SORT_COLUMN_ID = "id" as const;

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/**
 * Single-column tri-state sort transition with zero dead clicks.
 * `null` represents the default sort (`id` ascending).
 */
export function nextMaterialSort(
  current: MaterialTableSort,
  clickedColumnId: string,
): MaterialTableSort {
  if (clickedColumnId === DEFAULT_MATERIAL_SORT_COLUMN_ID) {
    if (current === null) {
      return { columnId: DEFAULT_MATERIAL_SORT_COLUMN_ID, direction: "desc" };
    }
    if (current.columnId === DEFAULT_MATERIAL_SORT_COLUMN_ID) {
      return current.direction === "desc"
        ? null
        : { columnId: DEFAULT_MATERIAL_SORT_COLUMN_ID, direction: "desc" };
    }
    return null;
  }

  if (current === null || current.columnId !== clickedColumnId) {
    return { columnId: clickedColumnId, direction: "asc" };
  }
  if (current.direction === "asc") {
    return { columnId: clickedColumnId, direction: "desc" };
  }
  return null;
}

/**
 * Reset orphaned sort state to `null` when the sorted column is no longer visible
 * (e.g. after switching libraries or hiding a column).
 */
export function reconcileMaterialSort(
  sort: MaterialTableSort,
  visibleColumns: readonly MaterialColumn[],
): MaterialTableSort {
  if (sort === null) {
    return null;
  }
  const exists = visibleColumns.some(
    (column) => resolvedMaterialColumnIdentity(column) === sort.columnId,
  );
  return exists ? sort : null;
}

/** Resolve active sort column & direction for header indicators and `aria-sort`. */
export function effectiveMaterialSort(sort: MaterialTableSort): EffectiveMaterialSort {
  return sort ?? { columnId: DEFAULT_MATERIAL_SORT_COLUMN_ID, direction: "asc" };
}

type FieldSortKey =
  | { kind: "empty" }
  | { kind: "number"; value: number }
  | { kind: "date"; value: number }
  | { kind: "text"; value: string };

function compareNaturalStrings(left: string, right: string): number {
  return naturalCollator.compare(left, right);
}

function compareTieBreaker(left: IndexedMaterial, right: IndexedMaterial): number {
  const idCompare = naturalCollator.compare(left.id, right.id);
  if (idCompare !== 0) {
    return idCompare;
  }
  if (left.id !== right.id) {
    return left.id < right.id ? -1 : 1;
  }
  const pathCompare = naturalCollator.compare(left.libraryPath, right.libraryPath);
  if (pathCompare !== 0) {
    return pathCompare;
  }
  if (left.libraryPath !== right.libraryPath) {
    return left.libraryPath < right.libraryPath ? -1 : 1;
  }
  return 0;
}

function compareNullable<T>(
  left: T | null | undefined,
  right: T | null | undefined,
  direction: MaterialSortDirection,
  comparePresent: (a: T, b: T) => number,
): number {
  const leftEmpty = left === null || left === undefined;
  const rightEmpty = right === null || right === undefined;
  if (leftEmpty && rightEmpty) {
    return 0;
  }
  if (leftEmpty) {
    return 1;
  }
  if (rightEmpty) {
    return -1;
  }
  const result = comparePresent(left, right);
  return direction === "asc" ? result : -result;
}

function extractNumericValue(raw: FieldValueV1 | undefined): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function extractDateTimestamp(raw: FieldValueV1 | undefined): number | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

function extractMultiSelectSortText(
  schema: FieldSchemaV1,
  key: string,
  raw: readonly string[],
): string | null {
  const options = schema.fields.find((entry) => entry.key === key)?.options;
  const labels = raw
    .map((id) => (options?.find((option) => option.id === id)?.label ?? id).trim())
    .filter((label) => label.length > 0);
  if (labels.length === 0) {
    return null;
  }
  labels.sort(compareNaturalStrings);
  return labels.join(", ");
}

function extractFieldSortKey(
  schema: FieldSchemaV1,
  key: string,
  raw: FieldValueV1 | undefined,
): FieldSortKey {
  if (raw === undefined) {
    return { kind: "empty" };
  }

  const field = schema.fields.find((entry) => entry.key === key);

  if (field?.type === "number") {
    const numeric = extractNumericValue(raw);
    return numeric === null ? { kind: "empty" } : { kind: "number", value: numeric };
  }

  if (field?.type === "date") {
    const timestamp = extractDateTimestamp(raw);
    return timestamp === null ? { kind: "empty" } : { kind: "date", value: timestamp };
  }

  if (field?.type === "multi_select" || Array.isArray(raw)) {
    const values = Array.isArray(raw) ? raw : [String(raw)];
    const joined = extractMultiSelectSortText(schema, key, values);
    return joined === null ? { kind: "empty" } : { kind: "text", value: joined };
  }

  const text = formatFieldValue(schema, key, raw).trim();
  return text.length === 0 ? { kind: "empty" } : { kind: "text", value: text };
}

function compareFieldSortKeys(
  left: FieldSortKey,
  right: FieldSortKey,
  direction: MaterialSortDirection,
): number {
  if (left.kind === "empty" && right.kind === "empty") {
    return 0;
  }
  if (left.kind === "empty") {
    return 1;
  }
  if (right.kind === "empty") {
    return -1;
  }

  let comparison: number;
  if (left.kind === "number" && right.kind === "number") {
    comparison = left.value - right.value;
  } else if (left.kind === "date" && right.kind === "date") {
    comparison = left.value - right.value;
  } else {
    const leftText = left.kind === "text" ? left.value : String(left.value);
    const rightText = right.kind === "text" ? right.value : String(right.value);
    comparison = compareNaturalStrings(leftText, rightText);
  }

  return direction === "asc" ? comparison : -comparison;
}

/**
 * Sort materials deterministically according to the active column and direction.
 * Always keeps empty/blank values last (except numeric attachment count `0`),
 * uses natural alphanumeric sorting for IDs/text/selects/identifiers,
 * true numeric sorting for number fields & attachments, chronological sorting for dates,
 * and mm-normalized Size sorting via `@certtrace/library-engine`.
 */
export function sortMaterials(
  materials: readonly IndexedMaterial[],
  columns: readonly MaterialColumn[],
  sort: MaterialTableSort,
  resolveSchema: (libraryPath: string) => FieldSchemaV1,
  attachmentCounts: ReadonlyMap<string, number>,
): IndexedMaterial[] {
  const reconciled = reconcileMaterialSort(sort, columns);
  const active = effectiveMaterialSort(reconciled);
  const activeColumn = columns.find(
    (column) => resolvedMaterialColumnIdentity(column) === active.columnId,
  );
  const direction = active.direction;

  if (!activeColumn || activeColumn.kind === "id") {
    return [...materials].sort((left, right) => {
      const idCompare = compareNaturalStrings(left.id, right.id);
      if (idCompare !== 0) {
        return direction === "asc" ? idCompare : -idCompare;
      }
      return compareTieBreaker(left, right);
    });
  }

  if (activeColumn.kind === "library") {
    const decorated = materials.map((material) => ({
      material,
      key: material.libraryName.trim() || null,
    }));
    decorated.sort((left, right) => {
      const primary = compareNullable(left.key, right.key, direction, compareNaturalStrings);
      return primary !== 0 ? primary : compareTieBreaker(left.material, right.material);
    });
    return decorated.map((entry) => entry.material);
  }

  if (activeColumn.kind === "attachments") {
    const decorated = materials.map((material) => ({
      material,
      key: attachmentCounts.get(`${material.libraryPath}:${material.id}`) ?? 0,
    }));
    decorated.sort((left, right) => {
      const diff = left.key - right.key;
      if (diff !== 0) {
        return direction === "asc" ? diff : -diff;
      }
      return compareTieBreaker(left.material, right.material);
    });
    return decorated.map((entry) => entry.material);
  }

  if (activeColumn.kind === "size") {
    const decorated = materials.map((material) => ({
      material,
      key: materialSizeSortKey(resolveSchema(material.libraryPath), material),
    }));
    decorated.sort((left, right) => {
      const primary = compareSizeSortKeys(left.key, right.key, direction);
      return primary !== 0 ? primary : compareTieBreaker(left.material, right.material);
    });
    return decorated.map((entry) => entry.material);
  }

  if (activeColumn.kind === "identifier") {
    const identifierKey = activeColumn.key;
    const decorated = materials.map((material) => ({
      material,
      key: material.identifiers[identifierKey]?.trim() || null,
    }));
    decorated.sort((left, right) => {
      const primary = compareNullable(left.key, right.key, direction, compareNaturalStrings);
      return primary !== 0 ? primary : compareTieBreaker(left.material, right.material);
    });
    return decorated.map((entry) => entry.material);
  }

  if (activeColumn.kind === "identifiers") {
    const decorated = materials.map((material) => ({
      material,
      key:
        formatIdentifiersCue(resolveSchema(material.libraryPath), material.identifiers).trim() ||
        null,
    }));
    decorated.sort((left, right) => {
      const primary = compareNullable(left.key, right.key, direction, compareNaturalStrings);
      return primary !== 0 ? primary : compareTieBreaker(left.material, right.material);
    });
    return decorated.map((entry) => entry.material);
  }

  const fieldKey = activeColumn.key;
  const decorated = materials.map((material) => ({
    material,
    key: extractFieldSortKey(
      resolveSchema(material.libraryPath),
      fieldKey,
      material.fields[fieldKey],
    ),
  }));
  decorated.sort((left, right) => {
    const primary = compareFieldSortKeys(left.key, right.key, direction);
    return primary !== 0 ? primary : compareTieBreaker(left.material, right.material);
  });
  return decorated.map((entry) => entry.material);
}
