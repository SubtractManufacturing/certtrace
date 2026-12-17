import { defaultFieldSchemaV1, type FieldSchemaV1 } from "@certtrace/types";
import { describe, expect, it } from "vitest";
import type { IndexedMaterial } from "../hooks/useSearchIndex";
import { buildDisplayedMaterialColumns, type MaterialColumn } from "./material-columns";
import {
  effectiveMaterialSort,
  nextMaterialSort,
  reconcileMaterialSort,
  sortMaterials,
} from "./material-sort";

const schema: FieldSchemaV1 = {
  ...structuredClone(defaultFieldSchemaV1),
  fields: [
    ...structuredClone(defaultFieldSchemaV1.fields),
    {
      key: "tags",
      label: "Tags",
      type: "multi_select",
      required: false,
      filterable: true,
      options: [
        { id: "rush", label: "Rush" },
        { id: "remnant", label: "Remnant" },
        { id: "alpha", label: "Alpha" },
      ],
    },
    {
      key: "qty",
      label: "Quantity",
      type: "number",
      required: false,
      filterable: false,
    },
    {
      key: "grade",
      label: "Grade",
      type: "single_select",
      required: false,
      filterable: true,
      options: [
        { id: "z_first", label: "Aerospace" },
        { id: "a_last", label: "Commercial" },
      ],
    },
  ],
};

function makeMaterial(id: string, overrides: Partial<IndexedMaterial> = {}): IndexedMaterial {
  return {
    version: 4,
    id,
    fields: {},
    identifiers: {},
    archived: false,
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
    libraryPath: "/shop-a",
    libraryName: "Shop A",
    ...overrides,
  };
}

const allColumns: MaterialColumn[] = buildDisplayedMaterialColumns(schema, {
  overrideColumns: [
    { kind: "id" },
    { kind: "field", key: "family" },
    { kind: "field", key: "grade" },
    { kind: "field", key: "storage_location" },
    { kind: "field", key: "notes" },
    { kind: "field", key: "tags" },
    { kind: "field", key: "qty" },
    { kind: "field", key: "thickness" },
    { kind: "field", key: "date_received" },
    { kind: "size" },
    { kind: "identifier", key: "heat_number" },
    { kind: "attachments" },
    { kind: "identifiers" },
  ],
  showLibraryColumn: true,
});

const resolveSchema = () => schema;
const emptyAttachments = new Map<string, number>();

describe("nextMaterialSort", () => {
  it("cycles id with zero dead clicks relative to default id asc (null)", () => {
    expect(nextMaterialSort(null, "id")).toEqual({ columnId: "id", direction: "desc" });
    expect(nextMaterialSort({ columnId: "id", direction: "desc" }, "id")).toBeNull();
    expect(nextMaterialSort({ columnId: "id", direction: "asc" }, "id")).toEqual({
      columnId: "id",
      direction: "desc",
    });
    expect(nextMaterialSort({ columnId: "field:alloy", direction: "asc" }, "id")).toBeNull();
    expect(nextMaterialSort({ columnId: "field:alloy", direction: "desc" }, "id")).toBeNull();
  });

  it("cycles non-id columns through asc -> desc -> null (default id asc)", () => {
    expect(nextMaterialSort(null, "field:alloy")).toEqual({
      columnId: "field:alloy",
      direction: "asc",
    });
    expect(nextMaterialSort({ columnId: "field:alloy", direction: "asc" }, "field:alloy")).toEqual({
      columnId: "field:alloy",
      direction: "desc",
    });
    expect(
      nextMaterialSort({ columnId: "field:alloy", direction: "desc" }, "field:alloy"),
    ).toBeNull();
    expect(nextMaterialSort({ columnId: "field:alloy", direction: "desc" }, "attachments")).toEqual(
      {
        columnId: "attachments",
        direction: "asc",
      },
    );
  });
});

describe("reconcileMaterialSort and effectiveMaterialSort", () => {
  it("resets orphaned sort columns to null and keeps visible columns", () => {
    const narrowColumns: MaterialColumn[] = [
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "family", label: "Material" },
    ];

    expect(reconcileMaterialSort(null, narrowColumns)).toBeNull();
    expect(
      reconcileMaterialSort({ columnId: "field:family", direction: "desc" }, narrowColumns),
    ).toEqual({ columnId: "field:family", direction: "desc" });
    expect(
      reconcileMaterialSort({ columnId: "field:custom_gone", direction: "asc" }, narrowColumns),
    ).toBeNull();
    expect(
      reconcileMaterialSort({ columnId: "library", direction: "asc" }, narrowColumns),
    ).toBeNull();
  });

  it("returns default id asc as effective sort when sort is null", () => {
    expect(effectiveMaterialSort(null)).toEqual({ columnId: "id", direction: "asc" });
    expect(effectiveMaterialSort({ columnId: "attachments", direction: "desc" })).toEqual({
      columnId: "attachments",
      direction: "desc",
    });
  });
});

describe("sortMaterials", () => {
  it("sorts Material IDs naturally (AL-2 before AL-10) without mutating input", () => {
    const rows = [
      makeMaterial("AL-10"),
      makeMaterial("AL-2"),
      makeMaterial("al-1"),
      makeMaterial("AL-20"),
    ];
    const snapshot = rows.map((entry) => entry.id);

    expect(
      sortMaterials(rows, allColumns, null, resolveSchema, emptyAttachments).map((m) => m.id),
    ).toEqual(["al-1", "AL-2", "AL-10", "AL-20"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "id", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["AL-20", "AL-10", "AL-2", "al-1"]);

    expect(rows.map((entry) => entry.id)).toEqual(snapshot);
  });

  it("sorts number fields numerically (including negatives, 0, decimals) with blanks last", () => {
    const rows = [
      makeMaterial("M-1", { fields: { qty: 10 } }),
      makeMaterial("M-2", { fields: {} }),
      makeMaterial("M-3", { fields: { qty: 2 } }),
      makeMaterial("M-4", { fields: { qty: -5 } }),
      makeMaterial("M-5", { fields: { qty: 0 } }),
      makeMaterial("M-6", { fields: { qty: 0.5 } }),
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:qty", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-4", "M-5", "M-6", "M-3", "M-1", "M-2"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:qty", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-1", "M-3", "M-6", "M-5", "M-4", "M-2"]);
  });

  it("sorts shipped dimension number fields numerically", () => {
    const rows = [
      makeMaterial("M-1", { fields: { shape: "plate", thickness: 10 }, sizeUnit: "mm" }),
      makeMaterial("M-2", { fields: { shape: "plate", thickness: 2 }, sizeUnit: "mm" }),
      makeMaterial("M-3", { fields: {} }),
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:thickness", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-2", "M-1", "M-3"]);
  });

  it("sorts date fields chronologically with blanks last in both directions", () => {
    const rows = [
      makeMaterial("M-1", { fields: { date_received: "2026-10-01" } }),
      makeMaterial("M-2", { fields: {} }),
      makeMaterial("M-3", { fields: { date_received: "2025-12-31" } }),
      makeMaterial("M-4", { fields: { date_received: "2026-01-02" } }),
      makeMaterial("M-5", { fields: { date_received: "" } }),
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:date_received", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-3", "M-4", "M-1", "M-2", "M-5"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:date_received", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-1", "M-4", "M-3", "M-2", "M-5"]);
  });

  it("sorts single_select by resolved label and keeps blanks last", () => {
    const rows = [
      makeMaterial("M-1", { fields: { grade: "a_last" } }),
      makeMaterial("M-2", { fields: {} }),
      makeMaterial("M-3", { fields: { grade: "z_first" } }),
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:grade", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-3", "M-1", "M-2"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:grade", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-1", "M-3", "M-2"]);
  });

  it("sorts multi_select deterministically regardless of option selection order with blanks last", () => {
    const rows = [
      makeMaterial("M-10", { fields: { tags: ["rush", "remnant"] } }),
      makeMaterial("M-2", { fields: { tags: ["remnant", "rush"] } }),
      makeMaterial("M-3", { fields: { tags: ["alpha"] } }),
      makeMaterial("M-4", { fields: { tags: [] } }),
      makeMaterial("M-5", { fields: {} }),
    ];

    // M-2 and M-10 both normalize to "Remnant, Rush", so natural ID tie-breaker puts M-2 before M-10.
    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:tags", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-3", "M-2", "M-10", "M-4", "M-5"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:tags", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-2", "M-10", "M-3", "M-4", "M-5"]);
  });

  it("sorts text and long_text fields naturally with whitespace blanks last", () => {
    const rows = [
      makeMaterial("M-1", { fields: { storage_location: "Rack 10" } }),
      makeMaterial("M-2", { fields: { storage_location: "   " } }),
      makeMaterial("M-3", { fields: { storage_location: "rack 2" } }),
      makeMaterial("M-4", { fields: {} }),
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:storage_location", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-3", "M-1", "M-2", "M-4"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:storage_location", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-1", "M-3", "M-2", "M-4"]);
  });

  it("sorts attachments numerically with missing entries treated as 0 (not blank)", () => {
    const rows = [
      makeMaterial("M-1"),
      makeMaterial("M-2"),
      makeMaterial("M-3"),
      makeMaterial("M-4"),
    ];
    const counts = new Map<string, number>([
      ["/shop-a:M-1", 10],
      ["/shop-a:M-2", 2],
      ["/shop-a:M-3", 0],
      // M-4 missing -> 0
    ]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "attachments", direction: "asc" },
        resolveSchema,
        counts,
      ).map((m) => m.id),
    ).toEqual(["M-3", "M-4", "M-2", "M-1"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "attachments", direction: "desc" },
        resolveSchema,
        counts,
      ).map((m) => m.id),
    ).toEqual(["M-1", "M-2", "M-3", "M-4"]);
  });

  it("sorts Size via mm-normalized compareSizeSortKeys with empty sizes last", () => {
    const rows = [
      makeMaterial("M-1", { fields: { shape: "plate", thickness: 2 }, sizeUnit: "in" }), // 50.8 mm
      makeMaterial("M-2", { fields: {} }), // empty
      makeMaterial("M-3", { fields: { shape: "plate", thickness: 30 }, sizeUnit: "mm" }), // 30 mm
      makeMaterial("M-4", { fields: { shape: "plate", thickness: 1 }, sizeUnit: "in" }), // 25.4 mm
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "size", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-4", "M-3", "M-1", "M-2"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "size", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-1", "M-3", "M-4", "M-2"]);
  });

  it("sorts single identifier and compact identifiers columns naturally with blanks last", () => {
    const rows = [
      makeMaterial("M-1", { identifiers: { heat_number: "H-10" } }),
      makeMaterial("M-2", { identifiers: {} }),
      makeMaterial("M-3", { identifiers: { heat_number: "H-2" } }),
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "identifier:heat_number", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-3", "M-1", "M-2"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "identifiers", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["M-1", "M-3", "M-2"]);
  });

  it("sorts by library name and breaks equal ties by id then libraryPath", () => {
    const rows = [
      makeMaterial("AL-1", { libraryPath: "/z-lib", libraryName: "Beta" }),
      makeMaterial("AL-1", { libraryPath: "/a-lib", libraryName: "Beta" }),
      makeMaterial("AL-2", { libraryPath: "/a-lib", libraryName: "Alpha" }),
      makeMaterial("AL-10", { libraryPath: "/a-lib", libraryName: "Alpha" }),
    ];

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "library", direction: "asc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => `${m.libraryName}:${m.id}:${m.libraryPath}`),
    ).toEqual(["Alpha:AL-2:/a-lib", "Alpha:AL-10:/a-lib", "Beta:AL-1:/a-lib", "Beta:AL-1:/z-lib"]);

    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "library", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => `${m.libraryName}:${m.id}:${m.libraryPath}`),
    ).toEqual(["Beta:AL-1:/a-lib", "Beta:AL-1:/z-lib", "Alpha:AL-2:/a-lib", "Alpha:AL-10:/a-lib"]);
  });

  it("falls back to default id asc when given an orphaned sort column", () => {
    const rows = [makeMaterial("AL-10"), makeMaterial("AL-2")];
    expect(
      sortMaterials(
        rows,
        allColumns,
        { columnId: "field:nonexistent", direction: "desc" },
        resolveSchema,
        emptyAttachments,
      ).map((m) => m.id),
    ).toEqual(["AL-2", "AL-10"]);
  });
});
