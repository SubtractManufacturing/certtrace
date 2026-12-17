import {
  getMaterialTableView,
  setMaterialTableViewColumns,
  setMaterialTableViewColumnWidths,
  setMaterialTableViewSort,
} from "@certtrace/core";
import type { OpenLibraryResult } from "@certtrace/library-engine";
import { createDefaultAppSettingsV1, defaultFieldSchemaV1 } from "@certtrace/types";
import { describe, expect, it } from "vitest";
import { reconcileSettingsAfterLibraryUpdate } from "./App";

function makeLibrary(
  root: string,
  tableColumns?: OpenLibraryResult["fieldSchema"]["tableColumns"],
): OpenLibraryResult {
  return {
    paths: { root, materials: `${root}/materials` },
    config: { name: "Main Shop" },
    fieldSchema: {
      ...defaultFieldSchemaV1,
      ...(tableColumns !== undefined ? { tableColumns } : {}),
    },
  } as OpenLibraryResult;
}

describe("reconcileSettingsAfterLibraryUpdate", () => {
  it("clears the library's machine-local columns override while preserving sort and columnWidths when tableColumns changes", () => {
    const previous = makeLibrary("/tmp/shop", [{ kind: "id" }, { kind: "field", key: "family" }]);
    const updated = makeLibrary("/tmp/shop", [{ kind: "id" }, { kind: "field", key: "alloy" }]);

    let settings = createDefaultAppSettingsV1();
    settings = setMaterialTableViewColumns(settings, "/tmp/shop", [
      { kind: "id" },
      { kind: "field", key: "supplier" },
    ]);
    settings = setMaterialTableViewColumnWidths(settings, "/tmp/shop", {
      id: 140,
      "field:alloy": 220,
    });
    settings = setMaterialTableViewSort(settings, "/tmp/shop", {
      columnId: "field:alloy",
      direction: "desc",
    });
    settings = setMaterialTableViewColumns(settings, "all", [
      { kind: "id" },
      { kind: "field", key: "temper" },
    ]);

    const next = reconcileSettingsAfterLibraryUpdate(settings, previous, updated);

    expect(getMaterialTableView(next, "/tmp/shop")).toEqual({
      scopeKey: "/tmp/shop",
      columnWidths: { id: 140, "field:alloy": 220 },
      sort: { columnId: "field:alloy", direction: "desc" },
    });
    expect(getMaterialTableView(next, "all")).toEqual({
      scopeKey: "all",
      columns: [{ kind: "id" }, { kind: "field", key: "temper" }],
    });
  });

  it("preserves the machine-local columns override when tableColumns did not change", () => {
    const tableColumns = [{ kind: "id" as const }, { kind: "field" as const, key: "family" }];
    const previous = makeLibrary("/tmp/shop", tableColumns);
    const updated = {
      ...makeLibrary("/tmp/shop", [...tableColumns]),
      config: { ...previous.config, name: "Renamed Shop" },
    } as OpenLibraryResult;

    const settings = setMaterialTableViewColumns(createDefaultAppSettingsV1(), "/tmp/shop", [
      { kind: "id" },
      { kind: "field", key: "supplier" },
    ]);

    const next = reconcileSettingsAfterLibraryUpdate(settings, previous, updated);

    expect(next).toBe(settings);
    expect(getMaterialTableView(next, "/tmp/shop")?.columns).toEqual([
      { kind: "id" },
      { kind: "field", key: "supplier" },
    ]);
  });
});
