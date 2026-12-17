import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileSystem } from "@certtrace/file-storage";
import { createNodeFileSystem } from "@certtrace/file-storage/node";
import { appSettingsV1Schema, createDefaultAppSettingsV1 } from "@certtrace/types";
import { describe, expect, it } from "vitest";
import {
  addRegisteredPrinter,
  assignLabelTemplatePrinter,
  deleteRegisteredPrinter,
  getMaterialTableView,
  readAppSettings,
  removeLibraryFromAppSettings,
  removeRecentLibrary,
  resetMaterialTableViewColumnsAndWidths,
  setMaterialTableViewColumns,
  setMaterialTableViewColumnWidths,
  setMaterialTableViewSort,
  touchRecentLibrary,
  updateRegisteredPrinter,
  writeAppSettings,
} from "../src/app-settings.js";

const WINDOWS_SETTINGS_READ_ERROR =
  "failed to open file at path: C:\\Users\\test\\AppData\\Roaming\\com.subtractmanufacturing.certtrace/settings.json with error: The system cannot find the file specified. (os error 2)";

describe("app settings", () => {
  it("rejects persisted Printer states that violate registry invariants", () => {
    const defaults = createDefaultAppSettingsV1();
    const printer = {
      id: "printer-a",
      name: "Rack labels",
      queueName: "Zebra ZD421",
    };

    expect(
      appSettingsV1Schema.safeParse({
        ...defaults,
        printers: [printer, { ...printer, id: "printer-b", name: " rack LABELS " }],
      }).success,
    ).toBe(false);
    expect(
      appSettingsV1Schema.safeParse({
        ...defaults,
        printers: [printer, { ...printer, id: "printer-b", name: "Other" }],
      }).success,
    ).toBe(false);
    expect(
      appSettingsV1Schema.safeParse({
        ...defaults,
        printers: [printer],
        labelTemplatePrinters: [
          {
            libraryPath: "/libraries/main",
            labelTemplateId: "starter-4x6",
            printerId: "printer-a",
          },
          {
            libraryPath: "/libraries/main",
            labelTemplateId: "starter-4x6",
            printerId: "printer-a",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      appSettingsV1Schema.safeParse({
        ...defaults,
        labelTemplatePrinters: [
          {
            libraryPath: "/libraries/main",
            labelTemplateId: "starter-4x6",
            printerId: "missing",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("returns defaults when settings file is missing", async () => {
    const fs = createNodeFileSystem();
    const settingsDir = await mkdtemp(join(tmpdir(), "certtrace-settings-"));

    try {
      const settings = await readAppSettings(fs, settingsDir);
      expect(settings).toEqual(createDefaultAppSettingsV1());
      expect(settings.includeArchivedMaterialsInSearch).toBe(false);
      expect(settings.defaultUnit).toBe("in");
      expect(settings.printers).toEqual([]);
      expect(settings.labelTemplatePrinters).toEqual([]);
      expect(settings.materialTableViews).toEqual([]);
    } finally {
      await rm(settingsDir, { recursive: true, force: true });
    }
  });

  it("defaults includeArchivedMaterialsInSearch to false for legacy settings files", async () => {
    const fs = createNodeFileSystem();
    const settingsDir = await mkdtemp(join(tmpdir(), "certtrace-settings-"));

    try {
      await writeAppSettings(fs, settingsDir, {
        version: 1,
        theme: "system",
        recentLibraries: [],
        checkForUpdates: true,
        defaultLibraryOnLaunch: null,
        includeArchivedMaterialsInSearch: false,
      });
      // Simulate a pre-setting file written without the new key.
      await fs.writeFile(
        `${settingsDir}/settings.json`,
        `${JSON.stringify(
          {
            version: 1,
            theme: "system",
            recentLibraries: [],
            checkForUpdates: true,
            defaultLibraryOnLaunch: null,
          },
          null,
          2,
        )}\n`,
      );

      const settings = await readAppSettings(fs, settingsDir);
      expect(settings.includeArchivedMaterialsInSearch).toBe(false);
    } finally {
      await rm(settingsDir, { recursive: true, force: true });
    }
  });

  it("defaults defaultUnit to inch for legacy settings files", async () => {
    const fs = createNodeFileSystem();
    const settingsDir = await mkdtemp(join(tmpdir(), "certtrace-settings-"));

    try {
      await fs.writeFile(
        `${settingsDir}/settings.json`,
        `${JSON.stringify(
          {
            version: 1,
            theme: "system",
            recentLibraries: [],
            checkForUpdates: true,
            defaultLibraryOnLaunch: null,
            includeArchivedMaterialsInSearch: false,
          },
          null,
          2,
        )}\n`,
      );

      const settings = await readAppSettings(fs, settingsDir);
      expect(settings.defaultUnit).toBe("in");
      expect(settings.printers).toEqual([]);
      expect(settings.labelTemplatePrinters).toEqual([]);
      expect(settings.materialTableViews).toEqual([]);
    } finally {
      await rm(settingsDir, { recursive: true, force: true });
    }
  });

  it("returns defaults when read throws a Windows Tauri missing-path string", async () => {
    const fs: FileSystem = {
      mkdir: async () => undefined,
      readFile: async () => {
        throw WINDOWS_SETTINGS_READ_ERROR;
      },
      writeFile: async () => undefined,
      readBinary: async () => new Uint8Array(),
      writeBinary: async () => undefined,
      remove: async () => undefined,
      copyFile: async () => undefined,
      readdir: async () => [],
    };

    await expect(
      readAppSettings(fs, "C:\\Users\\test\\AppData\\Roaming\\com.subtractmanufacturing.certtrace"),
    ).resolves.toEqual(createDefaultAppSettingsV1());
  });

  it("ensures the settings directory exists before reading settings", async () => {
    const calls: string[] = [];
    const defaults = createDefaultAppSettingsV1();
    const fs: FileSystem = {
      mkdir: async () => {
        calls.push("mkdir");
      },
      readFile: async () => {
        calls.push("readFile");
        return JSON.stringify(defaults);
      },
      writeFile: async () => undefined,
      readBinary: async () => new Uint8Array(),
      writeBinary: async () => undefined,
      remove: async () => undefined,
      copyFile: async () => undefined,
      readdir: async () => [],
    };

    await expect(readAppSettings(fs, "/tmp/certtrace-settings")).resolves.toEqual(defaults);
    expect(calls).toEqual(["mkdir", "readFile"]);
  });

  it("round-trips settings to disk", async () => {
    const fs = createNodeFileSystem();
    const settingsDir = await mkdtemp(join(tmpdir(), "certtrace-settings-"));

    try {
      const initial = touchRecentLibrary(createDefaultAppSettingsV1(), {
        path: "/tmp/Main Shop Materials",
        name: "Main Shop Materials",
      });

      await writeAppSettings(fs, settingsDir, initial);
      const loaded = await readAppSettings(fs, settingsDir);

      expect(loaded.recentLibraries).toHaveLength(1);
      expect(loaded.recentLibraries[0]?.name).toBe("Main Shop Materials");
    } finally {
      await rm(settingsDir, { recursive: true, force: true });
    }
  });

  it("moves touched libraries to the front and removes entries", () => {
    const first = touchRecentLibrary(createDefaultAppSettingsV1(), {
      path: "/a",
      name: "A",
    });
    const second = touchRecentLibrary(first, { path: "/b", name: "B" });
    const reopened = touchRecentLibrary(second, { path: "/a", name: "A" });
    const trimmed = removeRecentLibrary(reopened, "/a");

    expect(reopened.recentLibraries.map((entry) => entry.path)).toEqual(["/a", "/b"]);
    expect(trimmed.recentLibraries.map((entry) => entry.path)).toEqual(["/b"]);
  });

  it("clears defaultLibraryOnLaunch when removing that library", () => {
    const withLibraries = touchRecentLibrary(
      touchRecentLibrary(createDefaultAppSettingsV1(), { path: "/a", name: "A" }),
      { path: "/b", name: "B" },
    );
    const configured = { ...withLibraries, defaultLibraryOnLaunch: "/a" as const };

    const removed = removeLibraryFromAppSettings(configured, "/a");

    expect(removed.recentLibraries.map((entry) => entry.path)).toEqual(["/b"]);
    expect(removed.defaultLibraryOnLaunch).toBeNull();
  });

  it("keeps defaultLibraryOnLaunch when removing a different library", () => {
    const withLibraries = touchRecentLibrary(
      touchRecentLibrary(createDefaultAppSettingsV1(), { path: "/a", name: "A" }),
      { path: "/b", name: "B" },
    );
    const configured = { ...withLibraries, defaultLibraryOnLaunch: "/a" as const };

    const removed = removeLibraryFromAppSettings(configured, "/b");

    expect(removed.recentLibraries.map((entry) => entry.path)).toEqual(["/a"]);
    expect(removed.defaultLibraryOnLaunch).toBe("/a");
  });

  it("clears machine-local template assignments when removing a Library", () => {
    const registered = addRegisteredPrinter(createDefaultAppSettingsV1(), {
      id: "printer-office",
      name: "Rack labels",
      queueName: "Zebra ZD421",
    });
    const assigned = assignLabelTemplatePrinter(
      registered,
      "/libraries/main",
      "starter-4x6",
      "printer-office",
    );

    const removed = removeLibraryFromAppSettings(assigned, "/libraries/main");

    expect(removed.labelTemplatePrinters).toEqual([]);
  });

  it("registers a uniquely named unused OS queue", () => {
    const settings = createDefaultAppSettingsV1();

    const updated = addRegisteredPrinter(settings, {
      id: "printer-office",
      name: "Shipping labels",
      queueName: "Zebra ZD421",
    });

    expect(updated.printers).toEqual([
      {
        id: "printer-office",
        name: "Shipping labels",
        queueName: "Zebra ZD421",
      },
    ]);
    expect(() =>
      addRegisteredPrinter(updated, {
        id: "printer-duplicate-name",
        name: " shipping LABELS ",
        queueName: "Brother QL",
      }),
    ).toThrow(/name is already registered/i);
    expect(() =>
      addRegisteredPrinter(updated, {
        id: "printer-duplicate-queue",
        name: "Zebra",
        queueName: "zebra zd421",
      }),
    ).toThrow(/queue is already registered/i);
  });

  it("renames and retargets a Printer without changing template assignments", () => {
    const first = addRegisteredPrinter(createDefaultAppSettingsV1(), {
      id: "printer-office",
      name: "Shipping labels",
      queueName: "Zebra ZD421",
    });
    const assigned = assignLabelTemplatePrinter(
      first,
      "/libraries/main",
      "starter-4x6",
      "printer-office",
    );

    const updated = updateRegisteredPrinter(assigned, {
      id: "printer-office",
      name: "Rack labels",
      queueName: "Brother QL",
    });

    expect(updated.printers[0]).toEqual({
      id: "printer-office",
      name: "Rack labels",
      queueName: "Brother QL",
    });
    expect(updated.labelTemplatePrinters[0]?.printerId).toBe("printer-office");
  });

  it("stores one assignment per machine-local Library path and template", () => {
    const withPrinters = addRegisteredPrinter(
      addRegisteredPrinter(createDefaultAppSettingsV1(), {
        id: "printer-a",
        name: "A",
        queueName: "Queue A",
      }),
      { id: "printer-b", name: "B", queueName: "Queue B" },
    );
    const assignedA = assignLabelTemplatePrinter(
      withPrinters,
      "/libraries/main",
      "starter-4x6",
      "printer-a",
    );
    const assignedB = assignLabelTemplatePrinter(
      assignedA,
      "/libraries/main",
      "starter-4x6",
      "printer-b",
    );

    expect(assignedB.labelTemplatePrinters).toEqual([
      {
        libraryPath: "/libraries/main",
        labelTemplateId: "starter-4x6",
        printerId: "printer-b",
      },
    ]);
    expect(() =>
      assignLabelTemplatePrinter(assignedB, "/libraries/main", "starter-letter", "missing"),
    ).toThrow(/not registered/i);
  });

  it("deleting a Printer clears every template assignment that used it", () => {
    const registered = addRegisteredPrinter(createDefaultAppSettingsV1(), {
      id: "printer-office",
      name: "Shipping labels",
      queueName: "Zebra ZD421",
    });
    const first = assignLabelTemplatePrinter(
      registered,
      "/libraries/main",
      "starter-4x6",
      "printer-office",
    );
    const second = assignLabelTemplatePrinter(
      first,
      "/libraries/other",
      "starter-letter",
      "printer-office",
    );

    const deleted = deleteRegisteredPrinter(second, "printer-office");

    expect(deleted.printers).toEqual([]);
    expect(deleted.labelTemplatePrinters).toEqual([]);
  });

  it("reads, updates, and clears per-scope Materials table columns and sort", () => {
    const initial = createDefaultAppSettingsV1();
    expect(getMaterialTableView(initial, "/libraries/main")).toBeUndefined();

    const withColumns = setMaterialTableViewColumns(initial, "/libraries/main", [
      { kind: "id" },
      { kind: "field", key: "alloy" },
      { kind: "attachments" },
    ]);
    expect(getMaterialTableView(withColumns, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }, { kind: "attachments" }],
    });

    const withSort = setMaterialTableViewSort(withColumns, "/libraries/main", {
      columnId: "attachments",
      direction: "desc",
    });
    expect(getMaterialTableView(withSort, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }, { kind: "attachments" }],
      sort: { columnId: "attachments", direction: "desc" },
    });

    const withAllScope = setMaterialTableViewSort(withSort, "all", {
      columnId: "id",
      direction: "desc",
    });
    expect(withAllScope.materialTableViews).toHaveLength(2);

    // Clearing columns preserves sort on that scope.
    const clearedColumns = setMaterialTableViewColumns(withAllScope, "/libraries/main", undefined);
    expect(getMaterialTableView(clearedColumns, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      sort: { columnId: "attachments", direction: "desc" },
    });

    // Clearing sort when columns are already unset removes the scope entry entirely.
    const clearedBoth = setMaterialTableViewSort(clearedColumns, "/libraries/main", null);
    expect(getMaterialTableView(clearedBoth, "/libraries/main")).toBeUndefined();
    expect(clearedBoth.materialTableViews).toEqual([
      { scopeKey: "all", sort: { columnId: "id", direction: "desc" } },
    ]);

    // Clearing sort while columns are still set preserves columns.
    const clearedSortOnly = setMaterialTableViewSort(withSort, "/libraries/main", null);
    expect(getMaterialTableView(clearedSortOnly, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }, { kind: "attachments" }],
    });

    // Clearing columns after sort was already cleared removes the scope entry entirely.
    const removedAfterColumnsClear = setMaterialTableViewColumns(
      clearedSortOnly,
      "/libraries/main",
      undefined,
    );
    expect(removedAfterColumnsClear.materialTableViews).toEqual([]);
  });

  it("reads, updates, preserves, and clears per-scope Materials table columnWidths", () => {
    const initial = createDefaultAppSettingsV1();

    // Setting columnWidths alone creates the scope entry.
    const withWidthsOnly = setMaterialTableViewColumnWidths(initial, "/libraries/main", {
      id: 140,
      "field:alloy": 220,
    });
    expect(getMaterialTableView(withWidthsOnly, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columnWidths: { id: 140, "field:alloy": 220 },
    });

    // Adding columns and sort preserves existing columnWidths.
    const withColumns = setMaterialTableViewColumns(withWidthsOnly, "/libraries/main", [
      { kind: "id" },
      { kind: "field", key: "alloy" },
    ]);
    const withAll = setMaterialTableViewSort(withColumns, "/libraries/main", {
      columnId: "id",
      direction: "asc",
    });
    expect(getMaterialTableView(withAll, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
      sort: { columnId: "id", direction: "asc" },
      columnWidths: { id: 140, "field:alloy": 220 },
    });

    // Updating columnWidths preserves existing columns and sort.
    const updatedWidths = setMaterialTableViewColumnWidths(withAll, "/libraries/main", {
      id: 180,
      "field:alloy": 260,
    });
    expect(getMaterialTableView(updatedWidths, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
      sort: { columnId: "id", direction: "asc" },
      columnWidths: { id: 180, "field:alloy": 260 },
    });

    // Clearing columns and sort while columnWidths remain keeps the scope entry.
    const onlyWidthsRemaining = setMaterialTableViewSort(
      setMaterialTableViewColumns(updatedWidths, "/libraries/main", undefined),
      "/libraries/main",
      null,
    );
    expect(getMaterialTableView(onlyWidthsRemaining, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columnWidths: { id: 180, "field:alloy": 260 },
    });

    // Clearing columnWidths with {} normalizes to undefined and prunes the now-empty scope entry.
    const prunedWithEmptyObject = setMaterialTableViewColumnWidths(
      onlyWidthsRemaining,
      "/libraries/main",
      {},
    );
    expect(getMaterialTableView(prunedWithEmptyObject, "/libraries/main")).toBeUndefined();
    expect(prunedWithEmptyObject.materialTableViews).toEqual([]);

    // Clearing columnWidths with undefined preserves columns/sort and omits columnWidths.
    const clearedWidthsOnly = setMaterialTableViewColumnWidths(
      updatedWidths,
      "/libraries/main",
      undefined,
    );
    expect(getMaterialTableView(clearedWidthsOnly, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
      sort: { columnId: "id", direction: "asc" },
    });
    expect(
      "columnWidths" in (getMaterialTableView(clearedWidthsOnly, "/libraries/main") ?? {}),
    ).toBe(false);

    // Empty {} also omits columnWidths while preserving columns and sort.
    const clearedWidthsViaEmpty = setMaterialTableViewColumnWidths(
      updatedWidths,
      "/libraries/main",
      {},
    );
    expect(getMaterialTableView(clearedWidthsViaEmpty, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
      sort: { columnId: "id", direction: "asc" },
    });
    expect(
      "columnWidths" in (getMaterialTableView(clearedWidthsViaEmpty, "/libraries/main") ?? {}),
    ).toBe(false);

    // Supports the "all" scope independently.
    const withAllScope = setMaterialTableViewColumnWidths(updatedWidths, "all", { id: 120 });
    expect(getMaterialTableView(withAllScope, "all")).toEqual({
      scopeKey: "all",
      columnWidths: { id: 120 },
    });
    expect(getMaterialTableView(withAllScope, "/libraries/main")?.columnWidths).toEqual({
      id: 180,
      "field:alloy": 260,
    });
  });

  it("resets columns and widths while keeping sort, or prunes when sort is unset", () => {
    const withAll = setMaterialTableViewColumnWidths(
      setMaterialTableViewSort(
        setMaterialTableViewColumns(createDefaultAppSettingsV1(), "/libraries/main", [
          { kind: "id" },
          { kind: "size" },
        ]),
        "/libraries/main",
        { columnId: "size", direction: "desc" },
      ),
      "/libraries/main",
      { id: 150, size: 200 },
    );

    const resetPreservingSort = resetMaterialTableViewColumnsAndWidths(withAll, "/libraries/main");
    expect(getMaterialTableView(resetPreservingSort, "/libraries/main")).toEqual({
      scopeKey: "/libraries/main",
      sort: { columnId: "size", direction: "desc" },
    });

    const withoutSort = setMaterialTableViewSort(withAll, "/libraries/main", null);
    const resetPruningScope = resetMaterialTableViewColumnsAndWidths(
      withoutSort,
      "/libraries/main",
    );
    expect(getMaterialTableView(resetPruningScope, "/libraries/main")).toBeUndefined();
    expect(resetPruningScope.materialTableViews).toEqual([]);

    // No-op when resetting an absent scope.
    const initial = createDefaultAppSettingsV1();
    expect(resetMaterialTableViewColumnsAndWidths(initial, "/missing")).toBe(initial);
  });

  it("no-ops when clearing an absent Materials table scope and rejects invalid views", () => {
    const initial = createDefaultAppSettingsV1();
    expect(setMaterialTableViewColumns(initial, "/missing", undefined)).toBe(initial);
    expect(setMaterialTableViewSort(initial, "/missing", null)).toBe(initial);
    expect(setMaterialTableViewColumnWidths(initial, "/missing", undefined)).toBe(initial);
    expect(setMaterialTableViewColumnWidths(initial, "/missing", {})).toBe(initial);

    expect(() => setMaterialTableViewColumns(initial, "/libraries/main", [])).toThrow();
    expect(() =>
      setMaterialTableViewColumns(initial, "/libraries/main", [{ kind: "id" }, { kind: "id" }]),
    ).toThrow();
    expect(() =>
      setMaterialTableViewColumnWidths(initial, "/libraries/main", { id: 47 }),
    ).toThrow();
    expect(() =>
      setMaterialTableViewColumnWidths(initial, "/libraries/main", { id: 1201 }),
    ).toThrow();
    expect(() =>
      setMaterialTableViewColumnWidths(initial, "/libraries/main", { id: 120.5 }),
    ).toThrow();
  });

  it("prunes matching materialTableViews entries when removing a Library", () => {
    const base = touchRecentLibrary(
      touchRecentLibrary(createDefaultAppSettingsV1(), { path: "/libraries/main", name: "Main" }),
      { path: "/libraries/other", name: "Other" },
    );
    const configured = setMaterialTableViewColumnWidths(
      setMaterialTableViewColumnWidths(
        setMaterialTableViewSort(
          setMaterialTableViewSort(
            setMaterialTableViewColumns(base, "/libraries/main", [
              { kind: "id" },
              { kind: "size" },
            ]),
            "/libraries/other",
            { columnId: "field:family", direction: "asc" },
          ),
          "all",
          { columnId: "id", direction: "desc" },
        ),
        "/libraries/main",
        { id: 150, size: 220 },
      ),
      "/libraries/widths-only",
      { id: 180 },
    );

    const removedMain = removeLibraryFromAppSettings(configured, "/libraries/main");
    const removedWidthsOnly = removeLibraryFromAppSettings(removedMain, "/libraries/widths-only");

    expect(removedWidthsOnly.materialTableViews).toEqual([
      { scopeKey: "/libraries/other", sort: { columnId: "field:family", direction: "asc" } },
      { scopeKey: "all", sort: { columnId: "id", direction: "desc" } },
    ]);
  });

  it("round-trips materialTableViews through disk", async () => {
    const fs = createNodeFileSystem();
    const settingsDir = await mkdtemp(join(tmpdir(), "certtrace-settings-"));

    try {
      const configured = setMaterialTableViewColumnWidths(
        setMaterialTableViewSort(
          setMaterialTableViewColumns(createDefaultAppSettingsV1(), "/libraries/main", [
            { kind: "id" },
            { kind: "field", key: "family" },
            { kind: "attachments" },
          ]),
          "/libraries/main",
          { columnId: "field:family", direction: "desc" },
        ),
        "/libraries/main",
        { id: 130, "field:family": 240, attachments: 96 },
      );

      await writeAppSettings(fs, settingsDir, configured);
      const loaded = await readAppSettings(fs, settingsDir);

      expect(loaded.materialTableViews).toEqual(configured.materialTableViews);
    } finally {
      await rm(settingsDir, { recursive: true, force: true });
    }
  });
});
