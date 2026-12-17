import type { OpenLibraryResult } from "@certtrace/library-engine";
import {
  createLabelContentItem,
  defaultFieldSchemaV1,
  type MaterialTableColumnV1,
  type MaterialTableViewV1,
} from "@certtrace/types";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IndexedMaterial } from "../hooks/useSearchIndex";
import { addLibraryFieldOption, addMaterial } from "../lib/library-client";
import type { MaterialTableSort } from "../lib/material-sort";
import { chooseSelectOption, getSelectValue } from "../test/select-helpers";
import { MaterialsWorkspace } from "./MaterialsWorkspace";

vi.mock("../lib/library-client", () => ({
  addLibraryFieldOption: vi.fn(),
  addMaterial: vi.fn(),
  fetchJobs: vi.fn(async () => []),
  fetchJobsForMaterial: vi.fn(async () => []),
  fetchMaterialAttachments: vi.fn(async () => []),
  updateMaterialMetadata: vi.fn(),
  updateLibraryFieldSchema: vi.fn(),
}));

vi.mock("../lib/label-client", () => ({
  generateLibraryLabelPdf: vi.fn(async () => ({ pdf: new Uint8Array([1]), warnings: [] })),
  printLabelPdf: vi.fn(),
  saveLabelPdfViaDialog: vi.fn(),
}));

const sampleLibrary = {
  paths: { root: "/tmp/shop", materials: "/tmp/shop/materials" },
  config: {
    name: "Main Shop",
    searchAllFields: true,
    labelTemplates: [
      {
        id: "starter-4x6",
        name: "4×6 in",
        size: { kind: "catalog", catalogId: "4x6" },
        displayUnit: "in",
        content: ["family", "alloy", "temper", "material_id", "qr"].map((key) =>
          createLabelContentItem(key),
        ),
      },
    ],
    defaultLabelTemplateId: "starter-4x6",
  },
  fieldSchema: defaultFieldSchemaV1,
} as OpenLibraryResult;

const materials: IndexedMaterial[] = [
  {
    id: "AL-falcon-101",
    version: 4,
    fields: {
      family: "aluminum",
      alloy: "6061",
      temper: "t6",
      supplier: "mcmaster",
      storage_location: "Rack A",
    },
    identifiers: {
      heat_number: "H-22",
    },
    archived: false,
    createdAt: "2026-05-28T12:00:00.000Z",
    updatedAt: "2026-05-28T12:00:00.000Z",
    libraryPath: "/tmp/shop",
    libraryName: "Main Shop",
  },
  {
    id: "AL-river-102",
    version: 4,
    fields: {
      family: "aluminum",
      alloy: "7075",
      supplier: "online_metals",
      storage_location: "Rack B",
    },
    identifiers: {
      heat_number: "H-44",
    },
    archived: false,
    createdAt: "2026-05-28T12:00:00.000Z",
    updatedAt: "2026-05-28T12:00:00.000Z",
    libraryPath: "/tmp/shop",
    libraryName: "Main Shop",
  },
];

async function openFilters() {
  await userEvent.click(screen.getByRole("button", { name: /Open filters/i }));
}

async function applyFilters() {
  await userEvent.click(screen.getByRole("button", { name: /Apply filters/i }));
}

describe("MaterialsWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("filters materials by search query", async () => {
    const filterMaterials = vi.fn((query: string) =>
      materials.filter((entry) =>
        `${entry.id} ${entry.identifiers.heat_number ?? ""}`
          .toLowerCase()
          .includes(query.toLowerCase()),
      ),
    );

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={filterMaterials}
      />,
    );

    expect(within(screen.getByRole("table")).getByText("6061")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("7075")).toBeTruthy();

    await userEvent.type(screen.getByPlaceholderText(/Search Main Shop/i), "H-44");

    expect(filterMaterials).toHaveBeenCalled();
    expect(filterMaterials.mock.calls.at(-1)?.[0]).toBe("H-44");
  });

  it("defaults to active materials and can show archived via the filter checkbox", async () => {
    const user = userEvent.setup();
    const mixed: IndexedMaterial[] = [materials[0]!, { ...materials[1]!, archived: true }];

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={mixed}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => mixed}
      />,
    );

    expect(within(screen.getByRole("table")).getByText("AL-falcon-101")).toBeTruthy();
    expect(within(screen.getByRole("table")).queryByText("AL-river-102")).toBeNull();

    await openFilters();
    await user.click(screen.getByLabelText("Show Archived"));
    await user.click(screen.getByRole("button", { name: /apply filters/i }));

    expect(within(screen.getByRole("table")).getByText("AL-river-102")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("Archived")).toBeTruthy();
    expect(within(screen.getByRole("table")).queryByText("AL-falcon-101")).toBeNull();
  });

  it("shows archived search hits even when browsing active materials", async () => {
    const mixed: IndexedMaterial[] = [materials[0]!, { ...materials[1]!, archived: true }];
    const filterMaterials = vi.fn((query: string) =>
      query.trim() ? mixed.filter((entry) => entry.id.includes(query)) : mixed,
    );

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={mixed}
        onRefreshLibrary={async () => undefined}
        filterMaterials={filterMaterials}
      />,
    );

    expect(within(screen.getByRole("table")).queryByText("AL-river-102")).toBeNull();
    await userEvent.type(screen.getByPlaceholderText(/Search Main Shop/i), "river");
    expect(within(screen.getByRole("table")).getByText("AL-river-102")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("Archived")).toBeTruthy();
  });

  it("shows filterable schema definitions in the flyout and narrows the current library", async () => {
    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => materials}
      />,
    );

    await openFilters();

    expect(screen.getByLabelText("Filter by Material")).toBeTruthy();
    expect(screen.getByLabelText("Filter by Supplier")).toBeTruthy();
    expect(screen.queryByLabelText("Filter by Notes")).toBeNull();
    expect(screen.queryByLabelText("Filter by Date Received")).toBeNull();
    expect(screen.queryByLabelText("Filter by Heat Number")).toBeNull();

    const storageFilter = screen.getByLabelText("Filter by Storage Location");
    await userEvent.click(storageFilter);
    expect(screen.getByRole("option", { name: "Rack A" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Rack B" })).toBeTruthy();
    await userEvent.click(storageFilter);

    await chooseSelectOption(screen.getByLabelText("Filter by Supplier"), "McMaster");
    await applyFilters();

    expect(within(screen.getByRole("table")).getByText("6061")).toBeTruthy();
    expect(within(screen.getByRole("table")).queryByText("7075")).toBeNull();
  });

  it("honors field dependencies in filter options", async () => {
    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => materials}
      />,
    );

    await openFilters();

    const familyFilter = screen.getByLabelText("Filter by Material");
    const alloyFilter = screen.getByLabelText("Filter by Alloy");
    await userEvent.click(alloyFilter);
    expect(screen.queryByRole("option", { name: "6061" })).toBeNull();
    await userEvent.click(alloyFilter);

    await chooseSelectOption(familyFilter, "Aluminum");

    await userEvent.click(alloyFilter);
    expect(screen.getByRole("option", { name: "6061" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "1018" })).toBeNull();
    await userEvent.click(alloyFilter);

    await chooseSelectOption(alloyFilter, "6061");
    await chooseSelectOption(familyFilter, "Steel");

    expect(getSelectValue(alloyFilter)).toBe("");
    await userEvent.click(alloyFilter);
    expect(screen.getByRole("option", { name: "1018" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "6061" })).toBeNull();
  });

  it("updates available filters when the reopened library schema changes", async () => {
    const commonProps = {
      activeLibraryPath: "/tmp/shop" as const,
      materials,
      onRefreshLibrary: async () => undefined,
      filterMaterials: () => materials,
    };
    const { rerender } = render(
      <MaterialsWorkspace
        {...commonProps}
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
      />,
    );

    await openFilters();
    expect(screen.getByLabelText("Filter by Material")).toBeTruthy();
    expect(screen.queryByLabelText("Filter by Notes")).toBeNull();

    const reopenedLibrary = {
      ...sampleLibrary,
      fieldSchema: {
        ...defaultFieldSchemaV1,
        fields: defaultFieldSchemaV1.fields.map((field) =>
          field.key === "family"
            ? { ...field, filterable: false }
            : field.key === "notes"
              ? { ...field, filterable: true }
              : field,
        ),
      },
    } as OpenLibraryResult;

    rerender(
      <MaterialsWorkspace
        {...commonProps}
        sessionLibraries={new Map([["/tmp/shop", reopenedLibrary]])}
      />,
    );

    await openFilters();
    expect(screen.queryByLabelText("Filter by Material")).toBeNull();
    expect(screen.getByLabelText("Filter by Notes")).toBeTruthy();
  });

  it("renders default list columns from the library field schema", () => {
    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => materials}
      />,
    );

    expect(screen.getByRole("button", { name: /^Material$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Alloy$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Temper$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Supplier$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Storage Location$/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Identifiers$/i })).toBeTruthy();
    expect(screen.getAllByText("Aluminum").length).toBeGreaterThan(0);
    expect(within(screen.getByRole("table")).getByText("McMaster")).toBeTruthy();
    expect(screen.getByText("H-22")).toBeTruthy();
  });

  it("renders the add form from the library field schema and saves keyed values", async () => {
    vi.mocked(addMaterial).mockResolvedValue({
      id: "AL-new-103",
      version: 4,
      fields: {},
      identifiers: {},
      archived: false,
      createdAt: "2026-05-28T12:00:00.000Z",
      updatedAt: "2026-05-28T12:00:00.000Z",
    });
    const onRefreshLibrary = vi.fn(async () => undefined);

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={onRefreshLibrary}
        filterMaterials={() => materials}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Add material/i }));

    expect(screen.getByLabelText("Material")).toBeTruthy();
    expect(screen.getByLabelText("Alloy")).toBeTruthy();
    expect(screen.getByLabelText("Temper")).toBeTruthy();
    expect(screen.getByLabelText("Shape")).toBeTruthy();
    expect(screen.getByLabelText("Traceability Type")).toBeTruthy();
    expect(screen.getByLabelText("Date Received")).toBeTruthy();
    expect(screen.getByLabelText("Heat Number")).toBeTruthy();
    expect(screen.getByLabelText("Lot Number")).toBeTruthy();
    expect(screen.getByLabelText("Purchase Order")).toBeTruthy();

    await chooseSelectOption(screen.getByLabelText("Material"), "Aluminum");
    await chooseSelectOption(screen.getByLabelText("Alloy"), "6061");
    await userEvent.type(screen.getByLabelText("Heat Number"), "H-100");

    await userEvent.click(screen.getAllByRole("button", { name: /^Add material$/i }).at(-1)!);

    expect(addMaterial).toHaveBeenCalledWith(
      sampleLibrary,
      expect.objectContaining({
        fields: expect.objectContaining({
          family: "aluminum",
          alloy: "6061",
        }),
        identifiers: expect.objectContaining({
          heat_number: "H-100",
        }),
      }),
    );
    expect(onRefreshLibrary).toHaveBeenCalledWith("/tmp/shop");
  });

  it("confirms and persists a new select option while receiving", async () => {
    const library = {
      ...sampleLibrary,
      fieldSchema: structuredClone(defaultFieldSchemaV1),
    } as OpenLibraryResult;
    vi.mocked(addLibraryFieldOption).mockImplementation(async () => {
      const option = { id: "5052_h32", label: "5052 H32" };
      const alloy = library.fieldSchema.fields.find((field) => field.key === "alloy");
      if (alloy) {
        alloy.options = [...(alloy.options ?? []), option];
        alloy.dependsOn = {
          ...alloy.dependsOn!,
          filterOptionsBy: {
            ...alloy.dependsOn?.filterOptionsBy,
            aluminum: [...(alloy.dependsOn?.filterOptionsBy?.aluminum ?? []), option.id],
          },
        };
      }
      return { option, fieldSchema: library.fieldSchema };
    });

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", library]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => materials}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Add material/i }));
    await chooseSelectOption(screen.getByLabelText("Material"), "Aluminum");
    await userEvent.click(screen.getByLabelText("Alloy"));
    await userEvent.click(screen.getByRole("button", { name: /Add Alloy/i }));
    await userEvent.type(screen.getByLabelText("New Alloy"), "5052 H32");

    expect(addLibraryFieldOption).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /Confirm add/i }));

    expect(addLibraryFieldOption).toHaveBeenCalledWith(library, {
      fieldKey: "alloy",
      label: "5052 H32",
      currentValues: { family: "aluminum" },
    });
    expect(getSelectValue(screen.getByLabelText("Alloy"))).toBe("5052_h32");
  });

  it("blocks save when required schema fields are empty", async () => {
    const requiredSchema = {
      ...defaultFieldSchemaV1,
      fields: defaultFieldSchemaV1.fields.map((field) =>
        field.key === "family" ? { ...field, required: true } : field,
      ),
    };
    const library = { ...sampleLibrary, fieldSchema: requiredSchema } as OpenLibraryResult;

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", library]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => materials}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Add material/i }));
    await userEvent.click(screen.getAllByRole("button", { name: /^Add material$/i }).at(-1)!);

    expect(screen.getByText(/Material is required/i)).toBeTruthy();
    expect(addMaterial).not.toHaveBeenCalled();
  });

  it("Print and Add creates the Material and opens Label preview", async () => {
    const created = {
      id: "AL-new-104",
      version: 4 as const,
      fields: { family: "aluminum", alloy: "6061" },
      identifiers: { heat_number: "H-200" },
      archived: false,
      createdAt: "2026-05-28T12:00:00.000Z",
      updatedAt: "2026-05-28T12:00:00.000Z",
    };
    vi.mocked(addMaterial).mockResolvedValue(created);
    const onRefreshLibrary = vi.fn(async () => undefined);

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={onRefreshLibrary}
        filterMaterials={() => materials}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Add material/i }));
    await chooseSelectOption(screen.getByLabelText("Material"), "Aluminum");
    await chooseSelectOption(screen.getByLabelText("Alloy"), "6061");
    await userEvent.type(screen.getByLabelText("Heat Number"), "H-200");
    await userEvent.click(screen.getByRole("button", { name: /^Print and Add$/i }));

    expect(addMaterial).toHaveBeenCalledWith(
      sampleLibrary,
      expect.objectContaining({
        fields: expect.objectContaining({
          family: "aluminum",
          alloy: "6061",
        }),
        identifiers: expect.objectContaining({
          heat_number: "H-200",
        }),
      }),
    );
    expect(onRefreshLibrary).toHaveBeenCalledWith("/tmp/shop");
    expect(await screen.findByRole("heading", { name: /Label preview/i })).toBeTruthy();
    expect(screen.getByText(/Preview and print or save a Label for AL-new-104/i)).toBeTruthy();
  });

  it("plain Add material saves without opening Label preview", async () => {
    vi.mocked(addMaterial).mockResolvedValue({
      id: "AL-new-105",
      version: 4,
      fields: {},
      identifiers: {},
      archived: false,
      createdAt: "2026-05-28T12:00:00.000Z",
      updatedAt: "2026-05-28T12:00:00.000Z",
    });

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => materials}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Add material/i }));
    await chooseSelectOption(screen.getByLabelText("Material"), "Aluminum");
    await userEvent.click(screen.getAllByRole("button", { name: /^Add material$/i }).at(-1)!);

    expect(addMaterial).toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: /Label preview/i })).toBeNull();
  });

  it("opens Columns popover from toolbar, toggles/reorders/resets columns, and calls persistence callbacks", async () => {
    const user = userEvent.setup();
    const onChangeColumnsSpy = vi.fn();
    const onResetColumnsSpy = vi.fn();

    function ControlledWorkspace() {
      const [tableView, setTableView] = useState<MaterialTableViewV1 | undefined>(undefined);

      return (
        <MaterialsWorkspace
          sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
          activeLibraryPath="/tmp/shop"
          materials={materials}
          onRefreshLibrary={async () => undefined}
          filterMaterials={() => materials}
          tableView={tableView}
          onChangeTableColumns={(columns: MaterialTableColumnV1[]) => {
            onChangeColumnsSpy(columns);
            setTableView((current) => ({
              scopeKey: "/tmp/shop",
              columns,
              ...(current?.sort !== undefined ? { sort: current.sort } : {}),
            }));
          }}
          onResetTableColumns={() => {
            onResetColumnsSpy();
            setTableView((current) =>
              current?.sort ? { scopeKey: "/tmp/shop", sort: current.sort } : undefined,
            );
          }}
        />
      );
    }

    render(<ControlledWorkspace />);

    const columnsButton = screen.getByRole("button", { name: /Columns/i });
    expect(columnsButton.getAttribute("data-customized")).toBe("false");

    await user.click(columnsButton);
    const popover = screen.getByRole("dialog", { name: "Columns" });

    // Hide Temper column
    await user.click(within(popover).getByLabelText("Temper column"));

    expect(onChangeColumnsSpy).toHaveBeenCalledTimes(1);
    const afterHide = onChangeColumnsSpy.mock.calls[0]![0] as MaterialTableColumnV1[];
    expect(afterHide[0]).toEqual({ kind: "id" });
    expect(afterHide).not.toContainEqual({ kind: "field", key: "temper" });
    expect(columnsButton.getAttribute("data-customized")).toBe("true");
    expect(
      within(screen.getByRole("table")).queryByRole("button", { name: /^Temper$/i }),
    ).toBeNull();

    // Move Alloy down (after Supplier)
    await user.click(within(popover).getByRole("button", { name: "Move Alloy down" }));

    expect(onChangeColumnsSpy).toHaveBeenCalledTimes(2);
    const headerIds = within(screen.getByRole("table"))
      .getAllByRole("columnheader")
      .map((cell) => cell.getAttribute("data-column-id"));
    expect(headerIds.indexOf("field:supplier")).toBeLessThan(headerIds.indexOf("field:alloy"));

    // Reset to default
    await user.click(within(popover).getByRole("button", { name: "Reset to default" }));

    expect(onResetColumnsSpy).toHaveBeenCalledTimes(1);
    expect(columnsButton.getAttribute("data-customized")).toBe("false");
    const resetHeaderIds = within(screen.getByRole("table"))
      .getAllByRole("columnheader")
      .map((cell) => cell.getAttribute("data-column-id"));
    expect(resetHeaderIds).toContain("field:temper");
    expect(resetHeaderIds.indexOf("field:alloy")).toBeLessThan(
      resetHeaderIds.indexOf("field:supplier"),
    );
  });

  it("preserves active sort across a 0-result search and empty state", async () => {
    const user = userEvent.setup();
    const filterMaterials = vi.fn((query: string) =>
      materials.filter((entry) =>
        `${entry.id} ${entry.fields.alloy ?? ""}`
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ),
    );

    render(
      <MaterialsWorkspace
        sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
        activeLibraryPath="/tmp/shop"
        materials={materials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={filterMaterials}
      />,
    );

    const alloyButton = within(screen.getByRole("table")).getByRole("button", { name: /^Alloy$/i });
    await user.click(alloyButton); // asc
    await user.click(alloyButton); // desc

    const getRowIds = () =>
      within(screen.getByRole("table"))
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0]?.textContent);

    expect(getRowIds()).toEqual(["AL-river-102", "AL-falcon-101"]);
    expect(alloyButton.closest("th")?.getAttribute("aria-sort")).toBe("descending");

    const searchInput = screen.getByPlaceholderText(/Search Main Shop/i);
    await user.type(searchInput, "no-matching-stock");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText(/No materials match your search or filters/i)).toBeTruthy();

    await user.clear(searchInput);
    const remountedTable = screen.getByRole("table");
    const remountedAlloyButton = within(remountedTable).getByRole("button", { name: /^Alloy$/i });
    expect(remountedAlloyButton.closest("th")?.getAttribute("aria-sort")).toBe("descending");
    expect(getRowIds()).toEqual(["AL-river-102", "AL-falcon-101"]);
  });

  it("clears active sort back to default ID asc when hiding or resetting away the sorted column", async () => {
    const user = userEvent.setup();
    const onChangeSortSpy = vi.fn();

    function ControlledWorkspace() {
      const [tableView, setTableView] = useState<MaterialTableViewV1 | undefined>(undefined);

      return (
        <MaterialsWorkspace
          sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
          activeLibraryPath="/tmp/shop"
          materials={materials}
          onRefreshLibrary={async () => undefined}
          filterMaterials={() => materials}
          tableView={tableView}
          onChangeTableColumns={(columns: MaterialTableColumnV1[]) => {
            setTableView((current) => ({
              scopeKey: "/tmp/shop",
              columns,
              ...(current?.sort !== undefined ? { sort: current.sort } : {}),
            }));
          }}
          onResetTableColumns={() => {
            setTableView((current) =>
              current?.sort ? { scopeKey: "/tmp/shop", sort: current.sort } : undefined,
            );
          }}
          onChangeTableSort={(sort: MaterialTableSort) => {
            onChangeSortSpy(sort);
            setTableView((current) => {
              const nextColumns = current?.columns;
              if (!nextColumns && sort === null) {
                return undefined;
              }
              return {
                scopeKey: "/tmp/shop",
                ...(nextColumns ? { columns: nextColumns } : {}),
                ...(sort !== null ? { sort } : {}),
              };
            });
          }}
        />
      );
    }

    render(<ControlledWorkspace />);

    // Sort by Alloy descending
    const alloyButton = within(screen.getByRole("table")).getByRole("button", { name: /^Alloy$/i });
    await user.click(alloyButton);
    await user.click(alloyButton);
    expect(onChangeSortSpy).toHaveBeenLastCalledWith({
      columnId: "field:alloy",
      direction: "desc",
    });

    // Hide Alloy via Columns popover -> orphaned sort clears to null (ID asc)
    await user.click(screen.getByRole("button", { name: /Columns/i }));
    const popover = screen.getByRole("dialog", { name: "Columns" });
    await user.click(within(popover).getByLabelText("Alloy column"));

    expect(onChangeSortSpy).toHaveBeenLastCalledWith(null);
    const idHeader = within(screen.getByRole("table"))
      .getByRole("button", { name: /^ID$/i })
      .closest("th");
    expect(idHeader?.getAttribute("aria-sort")).toBe("ascending");
    const rowsAfterHide = within(screen.getByRole("table"))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell")[0]?.textContent);
    expect(rowsAfterHide).toEqual(["AL-falcon-101", "AL-river-102"]);

    // Show non-default Notes column, sort by it, then Reset to default -> clears sort to null
    await user.click(within(popover).getByLabelText("Notes column"));
    await user.click(within(screen.getByRole("table")).getByRole("button", { name: /^Notes$/i }));
    expect(onChangeSortSpy).toHaveBeenLastCalledWith({
      columnId: "field:notes",
      direction: "asc",
    });

    await user.click(screen.getByRole("button", { name: /Columns/i }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Columns" })).getByRole("button", {
        name: "Reset to default",
      }),
    );

    expect(onChangeSortSpy).toHaveBeenLastCalledWith(null);
    expect(
      within(screen.getByRole("table"))
        .getByRole("button", { name: /^ID$/i })
        .closest("th")
        ?.getAttribute("aria-sort"),
    ).toBe("ascending");
  });

  it("distinguishes duplicate material IDs across libraries in all-libraries view via selectedMaterialKey", async () => {
    const user = userEvent.setup();
    const shopA = {
      ...sampleLibrary,
      paths: { root: "/tmp/shop-a", materials: "/tmp/shop-a/materials" },
      config: { ...sampleLibrary.config, name: "Shop A" },
    } as OpenLibraryResult;
    const shopB = {
      ...sampleLibrary,
      paths: { root: "/tmp/shop-b", materials: "/tmp/shop-b/materials" },
      config: { ...sampleLibrary.config, name: "Shop B" },
    } as OpenLibraryResult;

    const duplicateMaterials: IndexedMaterial[] = [
      {
        ...materials[0]!,
        id: "AL-shared-001",
        fields: { ...materials[0]!.fields, alloy: "6061" },
        libraryPath: "/tmp/shop-a",
        libraryName: "Shop A",
      },
      {
        ...materials[1]!,
        id: "AL-shared-001",
        fields: { ...materials[1]!.fields, alloy: "7075" },
        libraryPath: "/tmp/shop-b",
        libraryName: "Shop B",
      },
    ];

    render(
      <MaterialsWorkspace
        sessionLibraries={
          new Map([
            ["/tmp/shop-a", shopA],
            ["/tmp/shop-b", shopB],
          ])
        }
        activeLibraryPath="all"
        materials={duplicateMaterials}
        onRefreshLibrary={async () => undefined}
        filterMaterials={() => duplicateMaterials}
      />,
    );

    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(2);

    await user.click(within(screen.getByRole("table")).getByText("Shop B"));

    const updatedRows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    const shopARow = updatedRows.find((row) => within(row).queryByText("Shop A"));
    const shopBRow = updatedRows.find((row) => within(row).queryByText("Shop B"));
    expect(shopARow?.getAttribute("data-state")).toBeNull();
    expect(shopBRow?.getAttribute("data-state")).toBe("selected");
  });

  it("resizes a column via handle, marks Columns customized, and resets custom widths via Reset to default", async () => {
    const user = userEvent.setup();
    const onChangeColumnWidthsSpy = vi.fn();
    const onResetColumnsSpy = vi.fn();

    function ControlledWorkspace() {
      const [tableView, setTableView] = useState<MaterialTableViewV1 | undefined>(undefined);

      return (
        <MaterialsWorkspace
          sessionLibraries={new Map([["/tmp/shop", sampleLibrary]])}
          activeLibraryPath="/tmp/shop"
          materials={materials}
          onRefreshLibrary={async () => undefined}
          filterMaterials={() => materials}
          tableView={tableView}
          onChangeTableColumnWidths={(columnWidths: Record<string, number>) => {
            onChangeColumnWidthsSpy(columnWidths);
            setTableView((current) => {
              const hasWidths = Object.keys(columnWidths).length > 0;
              if (!hasWidths && !current?.columns && !current?.sort) {
                return undefined;
              }
              return {
                scopeKey: "/tmp/shop",
                ...(current?.columns ? { columns: current.columns } : {}),
                ...(hasWidths ? { columnWidths } : {}),
                ...(current?.sort !== undefined ? { sort: current.sort } : {}),
              };
            });
          }}
          onResetTableColumns={() => {
            onResetColumnsSpy();
            setTableView((current) =>
              current?.sort ? { scopeKey: "/tmp/shop", sort: current.sort } : undefined,
            );
          }}
        />
      );
    }

    render(<ControlledWorkspace />);

    const columnsButton = screen.getByRole("button", { name: /Columns/i });
    expect(columnsButton.getAttribute("data-customized")).toBe("false");

    const alloyTh = document.querySelector<HTMLTableCellElement>(
      'th[data-column-id="field:alloy"]',
    )!;
    vi.spyOn(alloyTh, "getBoundingClientRect").mockReturnValue({
      x: 100,
      y: 40,
      left: 100,
      top: 40,
      width: 120,
      height: 40,
      right: 220,
      bottom: 80,
      toJSON: () => ({}),
    });

    const alloyHandle = screen.getByRole("separator", { name: "Resize Alloy column" });
    fireEvent.pointerDown(alloyHandle, { pointerId: 1, button: 0, clientX: 220, clientY: 60 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 280, clientY: 60 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 280, clientY: 60 });

    expect(onChangeColumnWidthsSpy).toHaveBeenCalledTimes(1);
    expect(onChangeColumnWidthsSpy).toHaveBeenCalledWith({ "field:alloy": 180 });
    expect(alloyTh.style.width).toBe("180px");
    expect(columnsButton.getAttribute("data-customized")).toBe("true");
    expect(screen.getByTestId("columns-customized-indicator")).toBeTruthy();

    await user.click(columnsButton);
    const popover = screen.getByRole("dialog", { name: "Columns" });
    const resetButton = within(popover).getByRole("button", { name: "Reset to default" });
    expect((resetButton as HTMLButtonElement).disabled).toBe(false);

    await user.click(resetButton);

    expect(onResetColumnsSpy).toHaveBeenCalledTimes(1);
    expect(columnsButton.getAttribute("data-customized")).toBe("false");
    expect(screen.queryByTestId("columns-customized-indicator")).toBeNull();
    expect(alloyTh.style.width).toBe("");
  });
});
