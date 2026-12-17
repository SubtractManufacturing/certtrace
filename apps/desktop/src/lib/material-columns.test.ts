import type { FieldSchemaV1, MaterialTableColumnV1 } from "@certtrace/types";
import { describe, expect, it } from "vitest";
import {
  buildDisplayedMaterialColumns,
  canMoveMaterialColumn,
  defaultMaterialColumns,
  ensureIdColumnPinned,
  isPinnedMaterialColumn,
  type MaterialColumn,
  materialColumns,
  moveMaterialColumn,
  normalizeMaterialColumns,
  reorderMaterialColumns,
  reorderMaterialColumnsByIndex,
  resolvedMaterialColumnIdentity,
  resolveMaterialColumns,
  toggleMaterialColumn,
  toPersistedMaterialColumns,
} from "./material-columns";

const fullSchema: FieldSchemaV1 = {
  version: 4,
  fields: [
    {
      key: "family",
      label: "Material",
      type: "single_select",
      required: false,
      filterable: true,
      options: [{ id: "aluminum", label: "Aluminum" }],
    },
    {
      key: "alloy",
      label: "Alloy",
      type: "single_select",
      required: false,
      filterable: true,
      options: [{ id: "6061", label: "6061" }],
    },
    {
      key: "temper",
      label: "Temper",
      type: "single_select",
      required: false,
      filterable: true,
      options: [{ id: "t6", label: "T6" }],
    },
    {
      key: "supplier",
      label: "Supplier",
      type: "single_select",
      required: false,
      filterable: true,
      options: [{ id: "mcmaster", label: "McMaster" }],
    },
    {
      key: "storage_location",
      label: "Storage Location",
      type: "text",
      required: false,
      filterable: true,
    },
    {
      key: "notes",
      label: "Notes",
      type: "long_text",
      required: false,
      filterable: false,
    },
  ],
  identifierKinds: [
    { key: "heat_number", label: "Heat Number", required: false, filterable: true },
  ],
  attachmentKinds: [],
};

describe("defaultMaterialColumns", () => {
  it("returns the shipped default column set when those keys exist in the schema", () => {
    expect(defaultMaterialColumns(fullSchema)).toEqual([
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "family", label: "Material" },
      { kind: "field", key: "alloy", label: "Alloy" },
      { kind: "field", key: "temper", label: "Temper" },
      { kind: "field", key: "supplier", label: "Supplier" },
      { kind: "field", key: "storage_location", label: "Storage Location" },
      { kind: "attachments", key: "attachments", label: "Attachments" },
      { kind: "identifiers", key: "identifiers", label: "Identifiers" },
    ]);
  });

  it("omits default field columns whose keys are missing from the schema", () => {
    const schema: FieldSchemaV1 = {
      version: 4,
      fields: [
        {
          key: "family",
          label: "Material",
          type: "single_select",
          required: false,
          filterable: true,
          options: [{ id: "aluminum", label: "Aluminum" }],
        },
        {
          key: "storage_location",
          label: "Bin",
          type: "text",
          required: false,
          filterable: true,
        },
      ],
      identifierKinds: [],
      attachmentKinds: [],
    };

    expect(defaultMaterialColumns(schema)).toEqual([
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "family", label: "Material" },
      { kind: "field", key: "storage_location", label: "Bin" },
      { kind: "attachments", key: "attachments", label: "Attachments" },
    ]);
  });

  it("resolves selected field and identifier columns and drops deleted definitions", () => {
    const schema: FieldSchemaV1 = {
      version: 4,
      fields: [
        {
          key: "notes",
          label: "Notes",
          type: "long_text",
          required: false,
          filterable: false,
        },
      ],
      identifierKinds: [
        { key: "heat_number", label: "Heat Number", required: false, filterable: true },
      ],
      attachmentKinds: [],
      tableColumns: [
        { kind: "id" },
        { kind: "field", key: "deleted_field" },
        { kind: "field", key: "notes" },
        { kind: "identifier", key: "heat_number" },
        { kind: "identifier", key: "deleted_identifier" },
      ],
    };

    expect(materialColumns(schema)).toEqual([
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "notes", label: "Notes" },
      { kind: "identifier", key: "heat_number", label: "Heat Number" },
    ]);
  });

  it("keeps field and identifier columns distinct when their stable keys match", () => {
    expect(
      [
        { kind: "field" as const, key: "shared", label: "Field" },
        { kind: "identifier" as const, key: "shared", label: "Identifier" },
      ].map(resolvedMaterialColumnIdentity),
    ).toEqual(["field:shared", "identifier:shared"]);
  });
});

describe("ID pinning and normalization", () => {
  it("identifies only the id column as pinned", () => {
    expect(isPinnedMaterialColumn({ kind: "id" })).toBe(true);
    expect(isPinnedMaterialColumn({ kind: "id", key: "id", label: "ID" })).toBe(true);
    expect(isPinnedMaterialColumn({ kind: "attachments" })).toBe(false);
    expect(isPinnedMaterialColumn({ kind: "size" })).toBe(false);
    expect(isPinnedMaterialColumn({ kind: "field", key: "family" })).toBe(false);
    expect(isPinnedMaterialColumn({ kind: "library", key: "libraryName", label: "Library" })).toBe(
      false,
    );
  });

  it("pins id at index 0 when absent, displaced, empty, or duplicated", () => {
    expect(ensureIdColumnPinned([])).toEqual([{ kind: "id" }]);
    expect(
      ensureIdColumnPinned([
        { kind: "field", key: "alloy" },
        { kind: "id" },
        { kind: "attachments" },
        { kind: "field", key: "alloy" },
        { kind: "id" },
      ]),
    ).toEqual([{ kind: "id" }, { kind: "field", key: "alloy" }, { kind: "attachments" }]);
    expect(normalizeMaterialColumns([{ kind: "size" }])).toEqual([
      { kind: "id" },
      { kind: "size" },
    ]);
  });

  it("always resolves id first even when schema.tableColumns or overrides omit it", () => {
    const schema: FieldSchemaV1 = {
      ...fullSchema,
      tableColumns: [{ kind: "field", key: "supplier" }, { kind: "id" }],
    };

    expect(materialColumns(schema)).toEqual([
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "supplier", label: "Supplier" },
    ]);

    expect(
      resolveMaterialColumns(schema, [
        { kind: "attachments" },
        { kind: "field", key: "deleted_field" },
        { kind: "field", key: "notes" },
      ]),
    ).toEqual([
      { kind: "id", key: "id", label: "ID" },
      { kind: "attachments", key: "attachments", label: "Attachments" },
      { kind: "field", key: "notes", label: "Notes" },
    ]);
  });
});

describe("buildDisplayedMaterialColumns and toPersistedMaterialColumns", () => {
  it("injects the synthetic library column before identifiers in All-libraries mode", () => {
    const displayed = buildDisplayedMaterialColumns(fullSchema, {
      overrideColumns: [
        { kind: "id" },
        { kind: "field", key: "alloy" },
        { kind: "identifiers" },
        { kind: "attachments" },
      ],
      showLibraryColumn: true,
    });

    expect(displayed).toEqual([
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "alloy", label: "Alloy" },
      { kind: "library", key: "libraryName", label: "Library" },
      { kind: "identifiers", key: "identifiers", label: "Identifiers" },
      { kind: "attachments", key: "attachments", label: "Attachments" },
    ]);
  });

  it("appends the library column at the end when identifiers column is not shown", () => {
    const displayed = buildDisplayedMaterialColumns(fullSchema, {
      overrideColumns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
      showLibraryColumn: true,
    });

    expect(displayed).toEqual([
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "alloy", label: "Alloy" },
      { kind: "library", key: "libraryName", label: "Library" },
    ]);
  });

  it("strips the synthetic library column when converting back to persisted columns", () => {
    const runtime: MaterialColumn[] = [
      { kind: "id", key: "id", label: "ID" },
      { kind: "field", key: "alloy", label: "Alloy" },
      { kind: "library", key: "libraryName", label: "Library" },
      { kind: "identifier", key: "heat_number", label: "Heat Number" },
      { kind: "attachments", key: "attachments", label: "Attachments" },
      { kind: "size", key: "size", label: "Size" },
      { kind: "identifiers", key: "identifiers", label: "Identifiers" },
    ];

    expect(toPersistedMaterialColumns(runtime)).toEqual([
      { kind: "id" },
      { kind: "field", key: "alloy" },
      { kind: "identifier", key: "heat_number" },
      { kind: "attachments" },
      { kind: "size" },
      { kind: "identifiers" },
    ]);
  });
});

describe("column reordering and toggling helpers", () => {
  const persisted: MaterialTableColumnV1[] = [
    { kind: "id" },
    { kind: "field", key: "family" },
    { kind: "field", key: "alloy" },
    { kind: "attachments" },
    { kind: "identifiers" },
  ];

  it("reorders columns by identity with before/after placement without mutating input", () => {
    const beforeForward = reorderMaterialColumns(
      persisted,
      "field:family",
      "attachments",
      "before",
    );
    expect(beforeForward).toEqual([
      { kind: "id" },
      { kind: "field", key: "alloy" },
      { kind: "field", key: "family" },
      { kind: "attachments" },
      { kind: "identifiers" },
    ]);

    const afterForward = reorderMaterialColumns(persisted, "field:family", "attachments", "after");
    expect(afterForward).toEqual([
      { kind: "id" },
      { kind: "field", key: "alloy" },
      { kind: "attachments" },
      { kind: "field", key: "family" },
      { kind: "identifiers" },
    ]);

    const beforeBackward = reorderMaterialColumns(
      persisted,
      "identifiers",
      "field:alloy",
      "before",
    );
    expect(beforeBackward).toEqual([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "identifiers" },
      { kind: "field", key: "alloy" },
      { kind: "attachments" },
    ]);

    const afterBackward = reorderMaterialColumns(persisted, "identifiers", "field:alloy", "after");
    expect(afterBackward).toEqual([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "identifiers" },
      { kind: "attachments" },
    ]);

    // Input array was not mutated.
    expect(persisted[1]).toEqual({ kind: "field", key: "family" });
  });

  it("never moves pinned id and never places another column ahead of index 0", () => {
    expect(reorderMaterialColumns(persisted, "id", "attachments", "after")).toEqual(persisted);
    expect(reorderMaterialColumns(persisted, "attachments", "id", "before")).toEqual([
      { kind: "id" },
      { kind: "attachments" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "identifiers" },
    ]);
    expect(reorderMaterialColumns(persisted, "attachments", "id", "after")).toEqual([
      { kind: "id" },
      { kind: "attachments" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "identifiers" },
    ]);
  });

  it("works on runtime MaterialColumn arrays including the synthetic library column", () => {
    const displayed = buildDisplayedMaterialColumns(fullSchema, {
      overrideColumns: [
        { kind: "id" },
        { kind: "field", key: "family" },
        { kind: "attachments" },
        { kind: "identifiers" },
      ],
      showLibraryColumn: true,
    });

    const reordered = reorderMaterialColumns(displayed, "attachments", "field:family", "before");
    expect(reordered.map(resolvedMaterialColumnIdentity)).toEqual([
      "id",
      "attachments",
      "field:family",
      "library",
      "identifiers",
    ]);
    expect(toPersistedMaterialColumns(reordered)).toEqual([
      { kind: "id" },
      { kind: "attachments" },
      { kind: "field", key: "family" },
      { kind: "identifiers" },
    ]);
  });

  it("reorders by index while clamping behind pinned id", () => {
    expect(reorderMaterialColumnsByIndex(persisted, 0, 3)).toEqual(persisted);
    expect(reorderMaterialColumnsByIndex(persisted, 3, 0)).toEqual([
      { kind: "id" },
      { kind: "attachments" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "identifiers" },
    ]);
    expect(reorderMaterialColumnsByIndex(persisted, 1, 4)).toEqual([
      { kind: "id" },
      { kind: "field", key: "alloy" },
      { kind: "attachments" },
      { kind: "identifiers" },
      { kind: "field", key: "family" },
    ]);
  });

  it("moves columns one step with moveMaterialColumn and blocks crossing pinned id", () => {
    expect(canMoveMaterialColumn(persisted, "id", 1)).toBe(false);
    expect(canMoveMaterialColumn(persisted, "field:family", -1)).toBe(false);
    expect(canMoveMaterialColumn(persisted, "field:family", 1)).toBe(true);
    expect(canMoveMaterialColumn(persisted, "identifiers", 1)).toBe(false);

    expect(moveMaterialColumn(persisted, "id", 1)).toEqual(persisted);
    expect(moveMaterialColumn(persisted, "field:family", -1)).toEqual(persisted);
    expect(moveMaterialColumn(persisted, "field:family", 1)).toEqual([
      { kind: "id" },
      { kind: "field", key: "alloy" },
      { kind: "field", key: "family" },
      { kind: "attachments" },
      { kind: "identifiers" },
    ]);
    expect(moveMaterialColumn(persisted, "attachments", -1)).toEqual([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "attachments" },
      { kind: "field", key: "alloy" },
      { kind: "identifiers" },
    ]);
  });

  it("toggles non-pinned columns and refuses to hide pinned id", () => {
    expect(toggleMaterialColumn(persisted, { kind: "id" }, false)).toEqual(persisted);
    expect(toggleMaterialColumn(persisted, { kind: "id" })).toEqual(persisted);

    const removed = toggleMaterialColumn(persisted, { kind: "field", key: "alloy" }, false);
    expect(removed).toEqual([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "attachments" },
      { kind: "identifiers" },
    ]);

    const added = toggleMaterialColumn(removed, { kind: "size" }, true);
    expect(added).toEqual([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "attachments" },
      { kind: "identifiers" },
      { kind: "size" },
    ]);

    // Implicit toggle off then back on appends to end.
    const toggledOff = toggleMaterialColumn(added, { kind: "attachments" });
    expect(toggledOff.some((column) => column.kind === "attachments")).toBe(false);
    const toggledOn = toggleMaterialColumn(toggledOff, { kind: "attachments" });
    expect(toggledOn.at(-1)).toEqual({ kind: "attachments" });
  });
});
