import { describe, expect, it } from "vitest";
import {
  appSettingsV1Schema,
  createDefaultAppSettingsV1,
  materialTableColumnWidthsV1Schema,
  materialTableColumnWidthV1Schema,
  materialTableSortDirectionV1Schema,
  materialTableSortV1Schema,
  materialTableViewV1Schema,
} from "../src/schemas/app-settings.js";

describe("appSettingsV1Schema materialTableViews", () => {
  it("defaults materialTableViews to an empty array in defaults and legacy payloads", () => {
    const defaults = createDefaultAppSettingsV1();
    expect(defaults.materialTableViews).toEqual([]);
    expect(appSettingsV1Schema.parse(defaults)).toEqual(defaults);

    const legacy = appSettingsV1Schema.parse({
      version: 1,
      theme: "system",
      recentLibraries: [],
      checkForUpdates: true,
      defaultLibraryOnLaunch: null,
    });
    expect(legacy.materialTableViews).toEqual([]);
  });

  it("parses valid per-library and all-libraries Materials table views", () => {
    expect(materialTableSortDirectionV1Schema.parse("asc")).toBe("asc");
    expect(materialTableSortDirectionV1Schema.parse("desc")).toBe("desc");
    expect(materialTableSortV1Schema.parse({ columnId: "field:family", direction: "asc" })).toEqual(
      { columnId: "field:family", direction: "asc" },
    );

    const parsed = appSettingsV1Schema.parse({
      ...createDefaultAppSettingsV1(),
      materialTableViews: [
        {
          scopeKey: "/libraries/main",
          columns: [
            { kind: "id" },
            { kind: "field", key: "family" },
            { kind: "identifier", key: "heat_number" },
            { kind: "attachments" },
            { kind: "size" },
            { kind: "identifiers" },
          ],
          sort: { columnId: "attachments", direction: "desc" },
          columnWidths: {
            id: 140,
            "field:family": 220,
            "identifier:heat_number": 48,
            attachments: 1200,
          },
        },
        {
          scopeKey: "all",
          sort: null,
        },
        {
          scopeKey: "/libraries/secondary",
          sort: { columnId: "id", direction: "asc" },
        },
      ],
    });

    expect(parsed.materialTableViews).toHaveLength(3);
    expect(parsed.materialTableViews[0]?.columns).toHaveLength(6);
    expect(parsed.materialTableViews[0]?.sort).toEqual({
      columnId: "attachments",
      direction: "desc",
    });
    expect(parsed.materialTableViews[0]?.columnWidths).toEqual({
      id: 140,
      "field:family": 220,
      "identifier:heat_number": 48,
      attachments: 1200,
    });
    expect(parsed.materialTableViews[1]?.sort).toBeNull();
    expect(parsed.materialTableViews[1]?.columnWidths).toBeUndefined();
    expect(parsed.materialTableViews[2]?.columnWidths).toBeUndefined();
  });

  it("validates columnWidths bounds, integers, non-empty keys, and legacy views", () => {
    expect(materialTableColumnWidthV1Schema.parse(48)).toBe(48);
    expect(materialTableColumnWidthV1Schema.parse(1200)).toBe(1200);
    expect(
      materialTableColumnWidthsV1Schema.parse({
        id: 120,
        "field:alloy": 240,
      }),
    ).toEqual({
      id: 120,
      "field:alloy": 240,
    });

    // Legacy view payloads without columnWidths parse cleanly.
    const withoutWidths = materialTableViewV1Schema.parse({
      scopeKey: "/libraries/legacy",
      columns: [{ kind: "id" }, { kind: "size" }],
      sort: { columnId: "id", direction: "asc" },
    });
    expect(withoutWidths.columnWidths).toBeUndefined();

    // Out-of-range widths (< 48 or > 1200) and non-integers are rejected.
    expect(materialTableColumnWidthV1Schema.safeParse(47).success).toBe(false);
    expect(materialTableColumnWidthV1Schema.safeParse(0).success).toBe(false);
    expect(materialTableColumnWidthV1Schema.safeParse(-100).success).toBe(false);
    expect(materialTableColumnWidthV1Schema.safeParse(1201).success).toBe(false);
    expect(materialTableColumnWidthV1Schema.safeParse(120.5).success).toBe(false);
    expect(materialTableColumnWidthV1Schema.safeParse(Number.NaN).success).toBe(false);

    // Empty column key and invalid width values inside columnWidths are rejected.
    expect(materialTableColumnWidthsV1Schema.safeParse({ "": 120 }).success).toBe(false);
    expect(materialTableColumnWidthsV1Schema.safeParse({ id: 47 }).success).toBe(false);
    expect(materialTableColumnWidthsV1Schema.safeParse({ id: 1201 }).success).toBe(false);
    expect(materialTableColumnWidthsV1Schema.safeParse({ id: 100.25 }).success).toBe(false);
    expect(
      materialTableViewV1Schema.safeParse({
        scopeKey: "/libraries/main",
        columnWidths: { id: 32 },
      }).success,
    ).toBe(false);
  });

  it("rejects empty columns, duplicate columns, invalid sort, and duplicate scopeKeys", () => {
    expect(
      materialTableViewV1Schema.safeParse({
        scopeKey: "",
        sort: null,
      }).success,
    ).toBe(false);

    expect(
      materialTableViewV1Schema.safeParse({
        scopeKey: "/libraries/main",
        columns: [],
      }).success,
    ).toBe(false);

    expect(
      materialTableViewV1Schema.safeParse({
        scopeKey: "/libraries/main",
        columns: [{ kind: "id" }, { kind: "id" }],
      }).success,
    ).toBe(false);

    expect(
      materialTableViewV1Schema.safeParse({
        scopeKey: "/libraries/main",
        columns: [
          { kind: "field", key: "alloy" },
          { kind: "field", key: "alloy" },
        ],
      }).success,
    ).toBe(false);

    expect(
      materialTableSortV1Schema.safeParse({
        columnId: "",
        direction: "asc",
      }).success,
    ).toBe(false);

    expect(
      materialTableSortV1Schema.safeParse({
        columnId: "id",
        direction: "none",
      }).success,
    ).toBe(false);

    expect(
      appSettingsV1Schema.safeParse({
        ...createDefaultAppSettingsV1(),
        materialTableViews: [
          { scopeKey: "/libraries/main", sort: { columnId: "id", direction: "asc" } },
          { scopeKey: "/libraries/main", sort: { columnId: "size", direction: "desc" } },
        ],
      }).success,
    ).toBe(false);
  });
});
