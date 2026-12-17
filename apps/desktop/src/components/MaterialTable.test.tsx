import {
  defaultFieldSchemaV1,
  type FieldSchemaV1,
  type MaterialTableColumnV1,
  materialTableColumnIdentity,
} from "@certtrace/types";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { IndexedMaterial } from "../hooks/useSearchIndex";
import { buildDisplayedMaterialColumns } from "../lib/material-columns";
import type { MaterialTableSort } from "../lib/material-sort";
import {
  MAX_COLUMN_WIDTH,
  MaterialTable,
  MIN_ATTACHMENTS_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  materialSelectionKey,
} from "./MaterialTable";

function makeMaterial(
  overrides: Partial<IndexedMaterial> & Pick<IndexedMaterial, "id">,
): IndexedMaterial {
  return {
    version: 4,
    fields: {},
    identifiers: {},
    archived: false,
    createdAt: "2026-05-28T12:00:00.000Z",
    updatedAt: "2026-05-28T12:00:00.000Z",
    libraryPath: "/tmp/shop",
    libraryName: "Main Shop",
    ...overrides,
  };
}

function getRowIds(): string[] {
  const rows = Array.from(document.querySelectorAll<HTMLTableRowElement>("tbody tr"));
  return rows.map((row) => {
    const firstCell = row.querySelector("td");
    return firstCell?.textContent?.replace(/Archived$/, "").trim() ?? "";
  });
}

function stubHeaderRects(headerSpecs: Array<{ columnId: string; left: number; width?: number }>) {
  for (const spec of headerSpecs) {
    const th = document.querySelector<HTMLTableCellElement>(
      `th[data-column-id="${spec.columnId}"]`,
    );
    expect(th).toBeTruthy();
    const width = spec.width ?? 100;
    const rect: DOMRect = {
      x: spec.left,
      y: 40,
      left: spec.left,
      top: 40,
      width,
      height: 40,
      right: spec.left + width,
      bottom: 80,
      toJSON: () => ({}),
    };
    vi.spyOn(th!, "getBoundingClientRect").mockReturnValue(rect);
  }
}

describe("MaterialTable", () => {
  const schema: FieldSchemaV1 = defaultFieldSchemaV1;

  describe("click-to-sort, tri-state cycle, and accessibility", () => {
    const materials: IndexedMaterial[] = [
      makeMaterial({
        id: "MAT-10",
        fields: { family: "aluminum", alloy: "7075", supplier: "mcmaster" },
      }),
      makeMaterial({
        id: "MAT-2",
        fields: { family: "aluminum", alloy: "6061" },
      }),
      makeMaterial({
        id: "MAT-1",
        fields: { family: "steel", alloy: "1018", supplier: "online_metals" },
      }),
    ];

    it("cycles non-ID columns asc -> desc -> default id asc with aria-sort and live announcements", async () => {
      const user = userEvent.setup();
      const onSortChange = vi.fn();

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
          onSortChange={onSortChange}
        />,
      );

      // Default sort is natural ID ascending; only ID th carries aria-sort.
      expect(getRowIds()).toEqual(["MAT-1", "MAT-2", "MAT-10"]);
      const idTh = document.querySelector<HTMLTableCellElement>('th[data-column-id="id"]')!;
      const alloyTh = document.querySelector<HTMLTableCellElement>(
        'th[data-column-id="field:alloy"]',
      )!;
      expect(idTh.getAttribute("aria-sort")).toBe("ascending");
      expect(alloyTh.getAttribute("aria-sort")).toBeNull();

      const alloyButton = screen.getByRole("button", { name: "Alloy" });
      const liveRegion = screen.getByRole("status");
      expect(liveRegion.getAttribute("aria-live")).toBe("polite");
      expect(liveRegion.getAttribute("aria-atomic")).toBe("true");

      // Click 1: Alloy ascending
      await user.click(alloyButton);
      expect(onSortChange).toHaveBeenLastCalledWith({ columnId: "field:alloy", direction: "asc" });
      expect(getRowIds()).toEqual(["MAT-1", "MAT-2", "MAT-10"]);
      expect(alloyTh.getAttribute("aria-sort")).toBe("ascending");
      expect(idTh.getAttribute("aria-sort")).toBeNull();
      expect(liveRegion.textContent).toBe("Sorted by Alloy, ascending");

      // Click 2: Alloy descending
      await user.click(alloyButton);
      expect(onSortChange).toHaveBeenLastCalledWith({ columnId: "field:alloy", direction: "desc" });
      expect(getRowIds()).toEqual(["MAT-10", "MAT-2", "MAT-1"]);
      expect(alloyTh.getAttribute("aria-sort")).toBe("descending");
      expect(idTh.getAttribute("aria-sort")).toBeNull();
      expect(liveRegion.textContent).toBe("Sorted by Alloy, descending");

      // Click 3: Reset back to default (id asc)
      await user.click(alloyButton);
      expect(onSortChange).toHaveBeenLastCalledWith(null);
      expect(getRowIds()).toEqual(["MAT-1", "MAT-2", "MAT-10"]);
      expect(idTh.getAttribute("aria-sort")).toBe("ascending");
      expect(alloyTh.getAttribute("aria-sort")).toBeNull();
      expect(liveRegion.textContent).toBe("Sorted by ID, ascending");
    });

    it("cycles ID column id asc -> id desc -> id asc with zero dead clicks", async () => {
      const user = userEvent.setup();
      const onSortChange = vi.fn();

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
          onSortChange={onSortChange}
        />,
      );

      const idTh = document.querySelector<HTMLTableCellElement>('th[data-column-id="id"]')!;
      const idButton = screen.getByRole("button", { name: "ID" });
      const liveRegion = screen.getByRole("status");

      expect(getRowIds()).toEqual(["MAT-1", "MAT-2", "MAT-10"]);
      expect(idTh.getAttribute("aria-sort")).toBe("ascending");

      await user.click(idButton);
      expect(onSortChange).toHaveBeenLastCalledWith({ columnId: "id", direction: "desc" });
      expect(getRowIds()).toEqual(["MAT-10", "MAT-2", "MAT-1"]);
      expect(idTh.getAttribute("aria-sort")).toBe("descending");
      expect(liveRegion.textContent).toBe("Sorted by ID, descending");

      await user.click(idButton);
      expect(onSortChange).toHaveBeenLastCalledWith(null);
      expect(getRowIds()).toEqual(["MAT-1", "MAT-2", "MAT-10"]);
      expect(idTh.getAttribute("aria-sort")).toBe("ascending");
      expect(liveRegion.textContent).toBe("Sorted by ID, ascending");
    });

    it("keeps blank values last in both ascending and descending sorts", async () => {
      const user = userEvent.setup();

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
        />,
      );

      const supplierButton = screen.getByRole("button", { name: "Supplier" });

      // MAT-10 -> McMaster, MAT-1 -> Online Metals, MAT-2 -> blank
      await user.click(supplierButton);
      expect(getRowIds()).toEqual(["MAT-10", "MAT-1", "MAT-2"]);

      await user.click(supplierButton);
      expect(getRowIds()).toEqual(["MAT-1", "MAT-10", "MAT-2"]);
    });

    it("sorts Attachments numerically and exposes an accessible button label", async () => {
      const user = userEvent.setup();
      const attachmentCounts = new Map<string, number>([
        ["/tmp/shop:MAT-1", 10],
        ["/tmp/shop:MAT-2", 2],
        // MAT-10 has 0 (omitted)
      ]);

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          resolveSchema={() => schema}
          attachmentCounts={attachmentCounts}
          onSelect={vi.fn()}
        />,
      );

      const attachmentsButton = screen.getByRole("button", { name: "Attachments" });
      expect(attachmentsButton.getAttribute("title")).toBe("Attachments");
      const attachmentsTh = document.querySelector<HTMLTableCellElement>(
        'th[data-column-id="attachments"]',
      )!;

      // Ascending: 0 (MAT-10), 2 (MAT-2), 10 (MAT-1)
      await user.click(attachmentsButton);
      expect(getRowIds()).toEqual(["MAT-10", "MAT-2", "MAT-1"]);
      expect(attachmentsTh.getAttribute("aria-sort")).toBe("ascending");

      // Descending: 10 (MAT-1), 2 (MAT-2), 0 (MAT-10)
      await user.click(attachmentsButton);
      expect(getRowIds()).toEqual(["MAT-1", "MAT-2", "MAT-10"]);
      expect(attachmentsTh.getAttribute("aria-sort")).toBe("descending");
    });

    it("supports controlled sort prop and reconciles orphaned sort columns", () => {
      const sort: MaterialTableSort = { columnId: "field:nonexistent", direction: "desc" };
      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          sort={sort}
          onSortChange={vi.fn()}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
        />,
      );

      // Reconciled back to default id asc when sorted column is absent.
      expect(getRowIds()).toEqual(["MAT-1", "MAT-2", "MAT-10"]);
      const idTh = document.querySelector<HTMLTableCellElement>('th[data-column-id="id"]')!;
      expect(idTh.getAttribute("aria-sort")).toBe("ascending");
    });
  });

  describe("pointer drag-to-reorder", () => {
    const customColumns: MaterialTableColumnV1[] = [
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "field", key: "supplier" },
      { kind: "attachments" },
    ];
    const materials: IndexedMaterial[] = [
      makeMaterial({ id: "MAT-2", fields: { family: "steel", alloy: "1018" } }),
      makeMaterial({ id: "MAT-1", fields: { family: "aluminum", alloy: "6061" } }),
    ];

    it("sorts instead of dragging when pointer moves less than 6px", () => {
      const onReorderColumns = vi.fn();
      const onSortChange = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          columns={columns}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
          onReorderColumns={onReorderColumns}
          onSortChange={onSortChange}
        />,
      );

      stubHeaderRects([
        { columnId: "id", left: 0 },
        { columnId: "field:family", left: 100 },
        { columnId: "field:alloy", left: 200 },
        { columnId: "field:supplier", left: 300 },
        { columnId: "attachments", left: 400 },
      ]);

      const alloyButton = screen.getByRole("button", { name: "Alloy" });
      fireEvent.pointerDown(alloyButton, { pointerId: 1, button: 0, clientX: 250, clientY: 60 });
      fireEvent.pointerMove(window, { pointerId: 1, clientX: 254, clientY: 62 }); // ~4.47px < 6px

      expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();
      expect(screen.queryByTestId("material-column-drop-indicator")).toBeNull();

      fireEvent.pointerUp(window, { pointerId: 1, clientX: 254, clientY: 62 });
      fireEvent.click(alloyButton);

      expect(onReorderColumns).not.toHaveBeenCalled();
      expect(onSortChange).toHaveBeenCalledWith({ columnId: "field:alloy", direction: "asc" });
    });

    it("drags, reorders, suppresses post-drag synthetic click, and allows subsequent clicks", () => {
      vi.useFakeTimers();
      try {
        const onReorderColumns = vi.fn();
        const onSortChange = vi.fn();
        const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

        render(
          <MaterialTable
            materials={materials}
            schema={schema}
            columns={columns}
            resolveSchema={() => schema}
            attachmentCounts={new Map()}
            onSelect={vi.fn()}
            onReorderColumns={onReorderColumns}
            onSortChange={onSortChange}
          />,
        );

        stubHeaderRects([
          { columnId: "id", left: 0 },
          { columnId: "field:family", left: 100 },
          { columnId: "field:alloy", left: 200 },
          { columnId: "field:supplier", left: 300 },
          { columnId: "attachments", left: 400 },
        ]);

        const supplierButton = screen.getByRole("button", { name: "Supplier" });
        const supplierTh = document.querySelector<HTMLTableCellElement>(
          'th[data-column-id="field:supplier"]',
        )!;

        // Drag Supplier from x=350 to left half of Family (x=120) -> inserts right after ID (index 1).
        fireEvent.pointerDown(supplierButton, {
          pointerId: 7,
          button: 0,
          clientX: 350,
          clientY: 60,
        });
        fireEvent.pointerMove(window, { pointerId: 7, clientX: 120, clientY: 60 });

        expect(supplierTh.className).toContain("opacity-40");
        expect(screen.getByTestId("material-column-drag-ghost")).toBeTruthy();
        expect(screen.getByTestId("material-column-drop-indicator")).toBeTruthy();

        fireEvent.pointerUp(window, { pointerId: 7, clientX: 120, clientY: 60 });
        // Post-pointerup synthetic click must be swallowed so sort does NOT trigger.
        fireEvent.click(supplierButton);

        expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();
        expect(screen.queryByTestId("material-column-drop-indicator")).toBeNull();
        expect(onSortChange).not.toHaveBeenCalled();
        expect(onReorderColumns).toHaveBeenCalledTimes(1);
        expect(onReorderColumns.mock.calls[0]![0].map(materialTableColumnIdentity)).toEqual([
          "id",
          "field:supplier",
          "field:family",
          "field:alloy",
          "attachments",
        ]);
        expect(screen.getByRole("status").textContent).toBe("Moved Supplier to column 2");

        // Subsequent stationary click sorts normally.
        act(() => {
          vi.runAllTimers();
        });
        fireEvent.click(supplierButton);
        expect(onSortChange).toHaveBeenCalledWith({
          columnId: "field:supplier",
          direction: "asc",
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("cancels an active drag on Escape without reordering and suppresses click on later release", () => {
      vi.useFakeTimers();
      try {
        const onReorderColumns = vi.fn();
        const onSortChange = vi.fn();
        const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

        render(
          <MaterialTable
            materials={materials}
            schema={schema}
            columns={columns}
            resolveSchema={() => schema}
            attachmentCounts={new Map()}
            onSelect={vi.fn()}
            onReorderColumns={onReorderColumns}
            onSortChange={onSortChange}
          />,
        );

        stubHeaderRects([
          { columnId: "id", left: 0 },
          { columnId: "field:family", left: 100 },
          { columnId: "field:alloy", left: 200 },
          { columnId: "field:supplier", left: 300 },
          { columnId: "attachments", left: 400 },
        ]);

        const alloyButton = screen.getByRole("button", { name: "Alloy" });
        fireEvent.pointerDown(alloyButton, { pointerId: 2, button: 0, clientX: 250, clientY: 60 });
        fireEvent.pointerMove(window, { pointerId: 2, clientX: 120, clientY: 60 });
        expect(screen.getByTestId("material-column-drag-ghost")).toBeTruthy();

        fireEvent.keyDown(window, { key: "Escape" });
        expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();
        expect(screen.queryByTestId("material-column-drop-indicator")).toBeNull();

        // Time elapses while the user is still holding the mouse button down after pressing Escape.
        act(() => {
          vi.runAllTimers();
        });

        // Releasing the pointer over the header button must still suppress the synthetic click.
        fireEvent.pointerUp(window, { pointerId: 2, clientX: 250, clientY: 60 });
        fireEvent.click(alloyButton);
        expect(onReorderColumns).not.toHaveBeenCalled();
        expect(onSortChange).not.toHaveBeenCalled();

        // Subsequent normal click sorts again.
        act(() => {
          vi.runAllTimers();
        });
        fireEvent.click(alloyButton);
        expect(onSortChange).toHaveBeenCalledWith({
          columnId: "field:alloy",
          direction: "asc",
        });
      } finally {
        vi.useRealTimers();
      }
    });

    it("refuses to drag ID or synthetic Library and never inserts a dropped column before ID", () => {
      const onReorderColumns = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, {
        overrideColumns: customColumns,
        showLibraryColumn: true,
      });

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          columns={columns}
          showLibraryColumn
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
          onReorderColumns={onReorderColumns}
        />,
      );

      stubHeaderRects([
        { columnId: "id", left: 0 },
        { columnId: "field:family", left: 100 },
        { columnId: "field:alloy", left: 200 },
        { columnId: "field:supplier", left: 300 },
        { columnId: "attachments", left: 400 },
        { columnId: "library", left: 500 },
      ]);

      // Attempting to drag ID does nothing.
      const idButton = screen.getByRole("button", { name: "ID" });
      fireEvent.pointerDown(idButton, { pointerId: 3, button: 0, clientX: 50, clientY: 60 });
      fireEvent.pointerMove(window, { pointerId: 3, clientX: 350, clientY: 60 });
      expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();
      fireEvent.pointerUp(window, { pointerId: 3, clientX: 350, clientY: 60 });
      expect(onReorderColumns).not.toHaveBeenCalled();

      // Attempting to drag Library does nothing.
      const libraryButton = screen.getByRole("button", { name: "Library" });
      fireEvent.pointerDown(libraryButton, { pointerId: 4, button: 0, clientX: 550, clientY: 60 });
      fireEvent.pointerMove(window, { pointerId: 4, clientX: 150, clientY: 60 });
      expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();
      fireEvent.pointerUp(window, { pointerId: 4, clientX: 150, clientY: 60 });
      expect(onReorderColumns).not.toHaveBeenCalled();

      // Dropping Attachments over ID (x=10, far left of ID) clamps after ID (index 1).
      const attachmentsButton = screen.getByRole("button", { name: "Attachments" });
      fireEvent.pointerDown(attachmentsButton, {
        pointerId: 5,
        button: 0,
        clientX: 450,
        clientY: 60,
      });
      fireEvent.pointerMove(window, { pointerId: 5, clientX: 10, clientY: 60 });
      expect(screen.getByTestId("material-column-drag-ghost")).toBeTruthy();
      fireEvent.pointerUp(window, { pointerId: 5, clientX: 10, clientY: 60 });

      expect(onReorderColumns).toHaveBeenCalledTimes(1);
      expect(onReorderColumns.mock.calls[0]![0].map(materialTableColumnIdentity)).toEqual([
        "id",
        "attachments",
        "field:family",
        "field:alloy",
        "field:supplier",
      ]);
    });
  });

  describe("keyboard column reordering", () => {
    it("reorders focused draggable headers with Alt+ArrowLeft / Alt+ArrowRight, keeps ID pinned, and preserves focus", () => {
      const initialColumns: MaterialTableColumnV1[] = [
        { kind: "id" },
        { kind: "field", key: "family" },
        { kind: "field", key: "alloy" },
        { kind: "field", key: "supplier" },
      ];
      const materials = [makeMaterial({ id: "MAT-1", fields: { family: "aluminum" } })];

      function ControlledTable() {
        const [persisted, setPersisted] = useState<MaterialTableColumnV1[]>(initialColumns);
        const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: persisted });
        return (
          <MaterialTable
            materials={materials}
            schema={schema}
            columns={columns}
            resolveSchema={() => schema}
            attachmentCounts={new Map()}
            onSelect={vi.fn()}
            onReorderColumns={setPersisted}
          />
        );
      }

      render(<ControlledTable />);

      const getColumnOrder = () =>
        Array.from(document.querySelectorAll<HTMLTableCellElement>("thead th")).map(
          (th) => th.dataset.columnId,
        );

      expect(getColumnOrder()).toEqual(["id", "field:family", "field:alloy", "field:supplier"]);

      // Move Supplier left -> column 3
      const supplierButton = screen.getByRole("button", { name: "Supplier" });
      supplierButton.focus();
      fireEvent.keyDown(supplierButton, { key: "ArrowLeft", altKey: true });

      expect(getColumnOrder()).toEqual(["id", "field:family", "field:supplier", "field:alloy"]);
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Supplier" }));
      expect(screen.getByRole("status").textContent).toBe("Moved Supplier to column 3");

      // Move Supplier right -> back to column 4
      fireEvent.keyDown(screen.getByRole("button", { name: "Supplier" }), {
        key: "ArrowRight",
        altKey: true,
      });
      expect(getColumnOrder()).toEqual(["id", "field:family", "field:alloy", "field:supplier"]);
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Supplier" }));

      // Family cannot cross pinned ID with Alt+ArrowLeft
      const familyButton = screen.getByRole("button", { name: "Material" });
      familyButton.focus();
      fireEvent.keyDown(familyButton, { key: "ArrowLeft", altKey: true });
      expect(getColumnOrder()).toEqual(["id", "field:family", "field:alloy", "field:supplier"]);

      // ID itself cannot move with Alt+ArrowRight
      const idButton = screen.getByRole("button", { name: "ID" });
      idButton.focus();
      fireEvent.keyDown(idButton, { key: "ArrowRight", altKey: true });
      expect(getColumnOrder()).toEqual(["id", "field:family", "field:alloy", "field:supplier"]);
    });
  });

  describe("selection highlighting across libraries", () => {
    it("uses selectedMaterialKey to distinguish duplicate IDs in different libraries", () => {
      const libAMaterial = makeMaterial({
        id: "MAT-1",
        libraryPath: "/libs/alpha",
        libraryName: "Alpha",
      });
      const libBMaterial = makeMaterial({
        id: "MAT-1",
        libraryPath: "/libs/beta",
        libraryName: "Beta",
      });

      render(
        <MaterialTable
          materials={[libAMaterial, libBMaterial]}
          schema={schema}
          showLibraryColumn
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          selectedMaterialId="MAT-1"
          selectedMaterialKey={materialSelectionKey(libBMaterial)}
          onSelect={vi.fn()}
        />,
      );

      const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
      expect(rows).toHaveLength(2);
      expect(rows[0]!.getAttribute("data-state")).toBeNull();
      expect(rows[1]!.getAttribute("data-state")).toBe("selected");
      expect(rows[0]!.classList.contains("bg-slate-50")).toBe(false);
      expect(rows[1]!.classList.contains("bg-slate-50")).toBe(true);
    });
  });

  describe("column width resizing", () => {
    const customColumns: MaterialTableColumnV1[] = [
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "attachments" },
    ];
    const materials: IndexedMaterial[] = [
      makeMaterial({
        id: "MAT-1",
        archived: true,
        fields: { family: "aluminum", alloy: "6061" },
      }),
      makeMaterial({
        id: "MAT-2",
        fields: { family: "steel", alloy: "1018" },
      }),
    ];

    it("updates width live while dragging, commits integer width once on pointerup, and never triggers sort or reorder", () => {
      const onColumnWidthsChange = vi.fn();
      const onReorderColumns = vi.fn();
      const onSortChange = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          columns={columns}
          resolveSchema={() => schema}
          attachmentCounts={new Map([["/tmp/shop:MAT-1", 3]])}
          onSelect={vi.fn()}
          onColumnWidthsChange={onColumnWidthsChange}
          onReorderColumns={onReorderColumns}
          onSortChange={onSortChange}
        />,
      );

      stubHeaderRects([
        { columnId: "id", left: 0, width: 110 },
        { columnId: "field:family", left: 110, width: 120 },
        { columnId: "field:alloy", left: 230, width: 140 },
        { columnId: "attachments", left: 370, width: 70 },
      ]);

      const alloyTh = document.querySelector<HTMLTableCellElement>(
        'th[data-column-id="field:alloy"]',
      )!;
      const alloyCol = document.querySelectorAll<HTMLTableColElement>("colgroup col")[2]!;
      const firstRowAlloyTd = document.querySelectorAll<HTMLTableCellElement>("tbody tr td")[2]!;
      const alloyHandle = screen.getByRole("separator", { name: "Resize Alloy column" });

      expect(alloyHandle.getAttribute("data-column-resize-handle")).toBe("true");
      expect(alloyHandle.getAttribute("aria-orientation")).toBe("vertical");
      expect(alloyHandle.getAttribute("aria-valuemin")).toBe(String(MIN_COLUMN_WIDTH));
      expect(alloyHandle.getAttribute("aria-valuemax")).toBe(String(MAX_COLUMN_WIDTH));

      fireEvent.pointerDown(alloyHandle, {
        pointerId: 11,
        button: 0,
        clientX: 370,
        clientY: 60,
      });

      expect(document.body.style.cursor).toBe("col-resize");
      expect(document.body.style.userSelect).toBe("none");
      expect(alloyHandle.getAttribute("data-resizing")).toBe("true");

      // Intermediate move updates live width without committing yet.
      fireEvent.pointerMove(window, { pointerId: 11, clientX: 410.4, clientY: 60 });
      expect(alloyTh.style.width).toBe("180px");
      expect(alloyTh.style.minWidth).toBe("180px");
      expect(alloyTh.style.maxWidth).toBe("180px");
      expect(alloyCol.style.width).toBe("180px");
      expect(firstRowAlloyTd.style.width).toBe("180px");
      expect(onColumnWidthsChange).not.toHaveBeenCalled();

      // Another move with fractional delta rounds cleanly.
      fireEvent.pointerMove(window, { pointerId: 11, clientX: 430.6, clientY: 60 });
      expect(alloyTh.style.width).toBe("201px");
      expect(onColumnWidthsChange).not.toHaveBeenCalled();

      // Drag-reorder ghost must never appear.
      expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();

      // Commit once on pointerup.
      fireEvent.pointerUp(window, { pointerId: 11, clientX: 430.6, clientY: 60 });
      fireEvent.click(alloyHandle);

      expect(document.body.style.cursor).toBe("");
      expect(document.body.style.userSelect).toBe("");
      expect(alloyHandle.getAttribute("data-resizing")).toBeNull();
      expect(onColumnWidthsChange).toHaveBeenCalledTimes(1);
      expect(onColumnWidthsChange).toHaveBeenCalledWith({ "field:alloy": 201 });
      expect(onReorderColumns).not.toHaveBeenCalled();
      expect(onSortChange).not.toHaveBeenCalled();
      expect(alloyTh.style.width).toBe("201px");
      expect(alloyHandle.getAttribute("aria-valuenow")).toBe("201");
    });

    it("cancels an active resize on Escape and reverts without committing", () => {
      const onColumnWidthsChange = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          columns={columns}
          columnWidths={{ "field:alloy": 160 }}
          onColumnWidthsChange={onColumnWidthsChange}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
        />,
      );

      const alloyTh = document.querySelector<HTMLTableCellElement>(
        'th[data-column-id="field:alloy"]',
      )!;
      const alloyHandle = screen.getByRole("separator", { name: "Resize Alloy column" });

      expect(alloyTh.style.width).toBe("160px");

      fireEvent.pointerDown(alloyHandle, {
        pointerId: 12,
        button: 0,
        clientX: 300,
        clientY: 60,
      });
      fireEvent.pointerMove(window, { pointerId: 12, clientX: 380, clientY: 60 });
      expect(alloyTh.style.width).toBe("240px");

      fireEvent.keyDown(window, { key: "Escape" });

      expect(alloyTh.style.width).toBe("160px");
      expect(document.body.style.cursor).toBe("");
      expect(document.body.style.userSelect).toBe("");
      expect(alloyHandle.getAttribute("data-resizing")).toBeNull();

      // Releasing the pointer afterward must not commit.
      fireEvent.pointerUp(window, { pointerId: 12, clientX: 380, clientY: 60 });
      expect(onColumnWidthsChange).not.toHaveBeenCalled();
    });

    it("reverts an active resize on pointercancel and window blur without committing", () => {
      const onColumnWidthsChange = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          columns={columns}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onColumnWidthsChange={onColumnWidthsChange}
          onSelect={vi.fn()}
        />,
      );

      stubHeaderRects([
        { columnId: "id", left: 0, width: 100 },
        { columnId: "field:family", left: 100, width: 120 },
        { columnId: "field:alloy", left: 220, width: 120 },
        { columnId: "attachments", left: 340, width: 70 },
      ]);

      const familyTh = document.querySelector<HTMLTableCellElement>(
        'th[data-column-id="field:family"]',
      )!;
      const familyHandle = screen.getByRole("separator", { name: "Resize Material column" });

      fireEvent.pointerDown(familyHandle, { pointerId: 21, button: 0, clientX: 220, clientY: 60 });
      fireEvent.pointerMove(window, { pointerId: 21, clientX: 270, clientY: 60 });
      expect(familyTh.style.width).toBe("170px");

      fireEvent.pointerCancel(window, { pointerId: 21 });
      expect(familyTh.style.width).toBe("");
      expect(onColumnWidthsChange).not.toHaveBeenCalled();

      fireEvent.pointerDown(familyHandle, { pointerId: 22, button: 0, clientX: 220, clientY: 60 });
      fireEvent.pointerMove(window, { pointerId: 22, clientX: 280, clientY: 60 });
      expect(familyTh.style.width).toBe("180px");

      fireEvent.blur(window);
      expect(familyTh.style.width).toBe("");
      expect(onColumnWidthsChange).not.toHaveBeenCalled();
    });

    it("resets a column width to default on double-click, preserving other widths and announcing", () => {
      const onColumnWidthsChange = vi.fn();
      const onSortChange = vi.fn();
      const onReorderColumns = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          columns={columns}
          columnWidths={{ id: 150, "field:alloy": 220 }}
          onColumnWidthsChange={onColumnWidthsChange}
          onSortChange={onSortChange}
          onReorderColumns={onReorderColumns}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onSelect={vi.fn()}
        />,
      );

      const alloyHandle = screen.getByRole("separator", { name: "Resize Alloy column" });
      fireEvent.doubleClick(alloyHandle);

      expect(onColumnWidthsChange).toHaveBeenCalledTimes(1);
      expect(onColumnWidthsChange).toHaveBeenCalledWith({ id: 150 });
      expect(onSortChange).not.toHaveBeenCalled();
      expect(onReorderColumns).not.toHaveBeenCalled();
      expect(screen.getByRole("status").textContent).toBe("Reset Alloy column width to default");
    });

    it("supports keyboard ArrowRight, Shift+ArrowRight, ArrowLeft, and Home/Backspace/Delete with live announcements", () => {
      const onColumnWidthsChange = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

      function ControlledWidthTable() {
        const [widths, setWidths] = useState<Record<string, number>>({});
        return (
          <MaterialTable
            materials={materials}
            schema={schema}
            columns={columns}
            columnWidths={widths}
            onColumnWidthsChange={(next) => {
              onColumnWidthsChange(next);
              setWidths(next);
            }}
            resolveSchema={() => schema}
            attachmentCounts={new Map()}
            onSelect={vi.fn()}
          />
        );
      }

      render(<ControlledWidthTable />);

      stubHeaderRects([
        { columnId: "id", left: 0, width: 100 },
        { columnId: "field:family", left: 100, width: 120 },
        { columnId: "field:alloy", left: 220, width: 120 },
        { columnId: "attachments", left: 340, width: 70 },
      ]);

      const alloyHandle = screen.getByRole("separator", { name: "Resize Alloy column" });
      const liveRegion = screen.getByRole("status");

      // ArrowRight: 120 + 16 = 136
      fireEvent.keyDown(alloyHandle, { key: "ArrowRight" });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({ "field:alloy": 136 });
      expect(alloyHandle.getAttribute("aria-valuenow")).toBe("136");
      expect(liveRegion.textContent).toBe("Alloy column width set to 136 pixels");

      // Shift+ArrowRight: 136 + 40 = 176
      fireEvent.keyDown(alloyHandle, { key: "ArrowRight", shiftKey: true });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({ "field:alloy": 176 });
      expect(alloyHandle.getAttribute("aria-valuenow")).toBe("176");
      expect(liveRegion.textContent).toBe("Alloy column width set to 176 pixels");

      // ArrowLeft: 176 - 16 = 160
      fireEvent.keyDown(alloyHandle, { key: "ArrowLeft" });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({ "field:alloy": 160 });
      expect(alloyHandle.getAttribute("aria-valuenow")).toBe("160");
      expect(liveRegion.textContent).toBe("Alloy column width set to 160 pixels");

      // Shift+ArrowLeft: 160 - 40 = 120
      fireEvent.keyDown(alloyHandle, { key: "ArrowLeft", shiftKey: true });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({ "field:alloy": 120 });
      expect(alloyHandle.getAttribute("aria-valuenow")).toBe("120");

      // Home resets width to default (omits key)
      fireEvent.keyDown(alloyHandle, { key: "Home" });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({});
      expect(alloyHandle.getAttribute("aria-valuenow")).toBeNull();
      expect(liveRegion.textContent).toBe("Reset Alloy column width to default");

      // Backspace and Delete also reset width to default
      fireEvent.keyDown(alloyHandle, { key: "ArrowRight" });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({ "field:alloy": 136 });
      fireEvent.keyDown(alloyHandle, { key: "Backspace" });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({});

      fireEvent.keyDown(alloyHandle, { key: "ArrowRight" });
      fireEvent.keyDown(alloyHandle, { key: "Delete" });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({});
    });

    it("clamps column widths to MIN_ATTACHMENTS_COLUMN_WIDTH (56px), MIN_COLUMN_WIDTH (80px), and MAX_COLUMN_WIDTH (800px)", () => {
      const onColumnWidthsChange = vi.fn();
      const columns = buildDisplayedMaterialColumns(schema, { overrideColumns: customColumns });

      render(
        <MaterialTable
          materials={materials}
          schema={schema}
          columns={columns}
          resolveSchema={() => schema}
          attachmentCounts={new Map()}
          onColumnWidthsChange={onColumnWidthsChange}
          onSelect={vi.fn()}
        />,
      );

      stubHeaderRects([
        { columnId: "id", left: 0, width: 120 },
        { columnId: "field:family", left: 120, width: 120 },
        { columnId: "field:alloy", left: 240, width: 120 },
        { columnId: "attachments", left: 360, width: 90 },
      ]);

      // Attachments clamps to 56px minimum.
      const attachmentsHandle = screen.getByRole("separator", {
        name: "Resize Attachments column",
      });
      expect(attachmentsHandle.getAttribute("aria-valuemin")).toBe(
        String(MIN_ATTACHMENTS_COLUMN_WIDTH),
      );
      fireEvent.pointerDown(attachmentsHandle, {
        pointerId: 31,
        button: 0,
        clientX: 450,
        clientY: 60,
      });
      fireEvent.pointerMove(window, { pointerId: 31, clientX: 300, clientY: 60 });
      fireEvent.pointerUp(window, { pointerId: 31, clientX: 300, clientY: 60 });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({
        attachments: MIN_ATTACHMENTS_COLUMN_WIDTH,
      });

      // Standard column (including pinned ID) clamps to 80px minimum.
      const idHandle = screen.getByRole("separator", { name: "Resize ID column" });
      fireEvent.pointerDown(idHandle, { pointerId: 32, button: 0, clientX: 120, clientY: 60 });
      fireEvent.pointerMove(window, { pointerId: 32, clientX: 0, clientY: 60 });
      fireEvent.pointerUp(window, { pointerId: 32, clientX: 0, clientY: 60 });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({
        attachments: MIN_ATTACHMENTS_COLUMN_WIDTH,
        id: MIN_COLUMN_WIDTH,
      });

      // Clamps to 800px maximum.
      const alloyHandle = screen.getByRole("separator", { name: "Resize Alloy column" });
      fireEvent.pointerDown(alloyHandle, { pointerId: 33, button: 0, clientX: 360, clientY: 60 });
      fireEvent.pointerMove(window, { pointerId: 33, clientX: 1600, clientY: 60 });
      fireEvent.pointerUp(window, { pointerId: 33, clientX: 1600, clientY: 60 });
      expect(onColumnWidthsChange).toHaveBeenLastCalledWith({
        attachments: MIN_ATTACHMENTS_COLUMN_WIDTH,
        id: MIN_COLUMN_WIDTH,
        "field:alloy": MAX_COLUMN_WIDTH,
      });
    });
  });
});
