import {
  defaultFieldSchemaV1,
  type FieldSchemaV1,
  type MaterialTableColumnV1,
} from "@certtrace/types";
import { clearOverlayDismissLayersForTests } from "@certtrace/ui";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MaterialColumnsPopover } from "./MaterialColumnsPopover";

function stubRowRect(element: HTMLElement, top: number, height = 36) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: top,
    top,
    left: 0,
    right: 280,
    bottom: top + height,
    width: 280,
    height,
    toJSON: () => ({}),
  });
}

function makeControlledPopover({
  schema = defaultFieldSchemaV1,
  initialColumns = [
    { kind: "id" },
    { kind: "field", key: "family" },
    { kind: "field", key: "alloy" },
    { kind: "field", key: "temper" },
    { kind: "attachments" },
  ] as MaterialTableColumnV1[],
  isCustomized = false,
  onChangeColumns = vi.fn(),
  onResetColumns = vi.fn(),
}: {
  schema?: FieldSchemaV1;
  initialColumns?: MaterialTableColumnV1[];
  isCustomized?: boolean;
  onChangeColumns?: (next: MaterialTableColumnV1[]) => void;
  onResetColumns?: () => void;
} = {}) {
  function Harness() {
    const [columns, setColumns] = useState<MaterialTableColumnV1[]>(initialColumns);
    return (
      <div>
        <button type="button">Outside target</button>
        <MaterialColumnsPopover
          schema={schema}
          columns={columns}
          isCustomized={isCustomized}
          onChangeColumns={(next) => {
            setColumns(next);
            onChangeColumns(next);
          }}
          onResetColumns={onResetColumns}
        />
      </div>
    );
  }

  return { Harness, onChangeColumns, onResetColumns };
}

describe("MaterialColumnsPopover", () => {
  afterEach(() => {
    clearOverlayDismissLayersForTests();
    vi.restoreAllMocks();
  });

  it("opens and closes via trigger, outside click, and Escape", async () => {
    const user = userEvent.setup();
    const { Harness } = makeControlledPopover();
    render(<Harness />);

    const trigger = screen.getByRole("button", { name: "Columns" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const dialog = screen.getByRole("dialog", { name: "Columns" });
    expect(within(dialog).getByText("Saved on this computer")).toBeTruthy();

    // Close on outside click
    await user.click(screen.getByRole("button", { name: "Outside target" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    // Reopen and close on Escape
    await user.click(trigger);
    expect(screen.getByRole("dialog", { name: "Columns" })).toBeTruthy();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("pins ID first with a disabled checkbox, Pinned badge, and no reorder controls", async () => {
    const user = userEvent.setup();
    const { Harness } = makeControlledPopover({
      // Deliberately pass columns without id first to verify ensureIdColumnPinned
      initialColumns: [
        { kind: "field", key: "alloy" },
        { kind: "field", key: "family" },
      ],
    });
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Columns" }));
    const dialog = screen.getByRole("dialog", { name: "Columns" });
    const visibleRows = Array.from(dialog.querySelectorAll<HTMLElement>('[data-visible="true"]'));

    expect(visibleRows.map((row) => row.dataset.columnId)).toEqual([
      "id",
      "field:alloy",
      "field:family",
    ]);

    const idRow = visibleRows[0]!;
    const idCheckbox = within(idRow).getByLabelText("ID column") as HTMLInputElement;
    expect(idCheckbox.checked).toBe(true);
    expect(idCheckbox.disabled).toBe(true);
    expect(within(idRow).getByText("Pinned")).toBeTruthy();
    expect(within(idRow).queryByRole("button", { name: /Move ID/i })).toBeNull();
    expect(within(idRow).queryByRole("button", { name: /Reorder ID/i })).toBeNull();
  });

  it("toggles column visibility between visible and hidden sections", async () => {
    const user = userEvent.setup();
    const onChangeColumns = vi.fn();
    const { Harness } = makeControlledPopover({ onChangeColumns });
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Columns" }));

    // Hide Alloy
    await user.click(screen.getByLabelText("Alloy column"));
    expect(onChangeColumns).toHaveBeenLastCalledWith([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "field", key: "temper" },
      { kind: "attachments" },
    ]);

    // Show Size (hidden initially -> appends to end)
    await user.click(screen.getByLabelText("Size column"));
    expect(onChangeColumns).toHaveBeenLastCalledWith([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "field", key: "temper" },
      { kind: "attachments" },
      { kind: "size" },
    ]);
  });

  it("reorders visible columns via Up/Down buttons and announces moves", async () => {
    const user = userEvent.setup();
    const onChangeColumns = vi.fn();
    const { Harness } = makeControlledPopover({ onChangeColumns });
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Columns" }));

    // First movable column right below ID cannot move up
    const moveFamilyUp = screen.getByRole("button", { name: "Move Material up" });
    expect((moveFamilyUp as HTMLButtonElement).disabled).toBe(true);

    // Last visible column cannot move down
    const moveAttachmentsDown = screen.getByRole("button", {
      name: "Move Attachment count down",
    });
    expect((moveAttachmentsDown as HTMLButtonElement).disabled).toBe(true);

    // Move Alloy up above Material (family)
    await user.click(screen.getByRole("button", { name: "Move Alloy up" }));
    expect(onChangeColumns).toHaveBeenLastCalledWith([
      { kind: "id" },
      { kind: "field", key: "alloy" },
      { kind: "field", key: "family" },
      { kind: "field", key: "temper" },
      { kind: "attachments" },
    ]);
    expect(screen.getByRole("status").textContent).toBe("Moved Alloy up");

    // Keyboard reorder via drag handle ArrowDown moves Alloy back down
    const alloyHandle = screen.getByRole("button", {
      name: "Reorder Alloy. Use arrow up and arrow down keys.",
    });
    alloyHandle.focus();
    await user.keyboard("{ArrowDown}");
    expect(onChangeColumns).toHaveBeenLastCalledWith([
      { kind: "id" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "field", key: "temper" },
      { kind: "attachments" },
    ]);
    expect(screen.getByRole("status").textContent).toBe("Moved Alloy down");
  });

  it("reorders columns via Pointer Events drag and never drops above pinned ID", async () => {
    const user = userEvent.setup();
    const onChangeColumns = vi.fn();
    const { Harness } = makeControlledPopover({ onChangeColumns });
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Columns" }));
    const dialog = screen.getByRole("dialog", { name: "Columns" });

    const rows = Array.from(dialog.querySelectorAll<HTMLElement>('[data-visible="true"]'));
    rows.forEach((row, index) => {
      stubRowRect(row, index * 36, 36);
    });

    const temperHandle = screen.getByRole("button", {
      name: "Reorder Temper. Use arrow up and arrow down keys.",
    });

    // Drag Temper way up above ID (clientY = 2) -> lands right after pinned ID (index 1)
    fireEvent.pointerDown(temperHandle, { pointerId: 1, button: 0, clientX: 20, clientY: 120 });
    expect(screen.getByTestId("material-column-drag-ghost")).toBeTruthy();

    fireEvent.pointerMove(window, { pointerId: 1, clientX: 20, clientY: 2 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 20, clientY: 2 });

    expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();
    expect(onChangeColumns).toHaveBeenCalledTimes(1);
    expect(onChangeColumns).toHaveBeenLastCalledWith([
      { kind: "id" },
      { kind: "field", key: "temper" },
      { kind: "field", key: "family" },
      { kind: "field", key: "alloy" },
      { kind: "attachments" },
    ]);
    expect(screen.getByRole("status").textContent).toBe("Moved Temper to position 2");
  });

  it("cancels active drag on Escape without closing the popover or committing changes", async () => {
    const user = userEvent.setup();
    const onChangeColumns = vi.fn();
    const { Harness } = makeControlledPopover({ onChangeColumns });
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Columns" }));
    const dialog = screen.getByRole("dialog", { name: "Columns" });
    const rows = Array.from(dialog.querySelectorAll<HTMLElement>('[data-visible="true"]'));
    rows.forEach((row, index) => {
      stubRowRect(row, index * 36, 36);
    });

    const temperHandle = screen.getByRole("button", {
      name: "Reorder Temper. Use arrow up and arrow down keys.",
    });

    fireEvent.pointerDown(temperHandle, { pointerId: 1, button: 0, clientX: 20, clientY: 120 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 20, clientY: 40 });
    expect(screen.getByTestId("material-column-drag-ghost")).toBeTruthy();

    // First Escape cancels drag only; popover stays open and order reverts
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("material-column-drag-ghost")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Columns" })).toBeTruthy();
    expect(onChangeColumns).not.toHaveBeenCalled();

    const restoredRows = Array.from(dialog.querySelectorAll<HTMLElement>('[data-visible="true"]'));
    expect(restoredRows.map((row) => row.dataset.columnId)).toEqual([
      "id",
      "field:family",
      "field:alloy",
      "field:temper",
      "attachments",
    ]);

    // Second Escape closes the popover
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reflects isCustomized on trigger indicator and Reset to default button", async () => {
    const user = userEvent.setup();
    const onResetColumns = vi.fn();

    const { rerender } = render(
      <MaterialColumnsPopover
        schema={defaultFieldSchemaV1}
        columns={[{ kind: "id" }, { kind: "field", key: "alloy" }]}
        isCustomized={false}
        onChangeColumns={() => undefined}
        onResetColumns={onResetColumns}
      />,
    );

    expect(screen.queryByTestId("columns-customized-indicator")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Columns" }));
    expect(
      (screen.getByRole("button", { name: "Reset to default" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    rerender(
      <MaterialColumnsPopover
        schema={defaultFieldSchemaV1}
        columns={[{ kind: "id" }, { kind: "field", key: "alloy" }]}
        isCustomized={true}
        onChangeColumns={() => undefined}
        onResetColumns={onResetColumns}
      />,
    );

    expect(screen.getByTestId("columns-customized-indicator")).toBeTruthy();
    const resetButton = screen.getByRole("button", {
      name: "Reset to default",
    }) as HTMLButtonElement;
    expect(resetButton.disabled).toBe(false);

    await user.click(resetButton);
    expect(onResetColumns).toHaveBeenCalledTimes(1);
  });

  it("shows a Disabled badge for disabled fields and identifier kinds", async () => {
    const user = userEvent.setup();
    const schemaWithDisabled: FieldSchemaV1 = {
      ...defaultFieldSchemaV1,
      fields: defaultFieldSchemaV1.fields.map((field) =>
        field.key === "alloy" ? { ...field, disabled: true } : field,
      ),
      identifierKinds: defaultFieldSchemaV1.identifierKinds.map((kind) =>
        kind.key === "lot_number" ? { ...kind, disabled: true } : kind,
      ),
    };

    const { Harness } = makeControlledPopover({
      schema: schemaWithDisabled,
      initialColumns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
    });
    render(<Harness />);

    await user.click(screen.getByRole("button", { name: "Columns" }));
    const dialog = screen.getByRole("dialog", { name: "Columns" });

    const alloyRow = dialog.querySelector<HTMLElement>('[data-column-id="field:alloy"]')!;
    expect(within(alloyRow).getByText("Disabled")).toBeTruthy();

    const lotRow = dialog.querySelector<HTMLElement>('[data-column-id="identifier:lot_number"]')!;
    expect(within(lotRow).getByText("Disabled")).toBeTruthy();

    const familyRow = dialog.querySelector<HTMLElement>('[data-column-id="field:family"]')!;
    expect(within(familyRow).queryByText("Disabled")).toBeNull();
  });
});
