import type { OpenLibraryResult } from "@certtrace/library-engine";
import {
  createDefaultLibraryConfigV1,
  defaultFieldSchemaV1,
  type FieldSchemaV1,
} from "@certtrace/types";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateLibraryFieldSchema } from "../lib/library-client";
import { MaterialTableColumnsEditor } from "./MaterialTableColumnsEditor";

vi.mock("../lib/library-client", () => ({
  updateLibraryFieldSchema: vi.fn(),
}));

function makeLibrary(fieldSchema: FieldSchemaV1): OpenLibraryResult {
  return {
    paths: { root: "/tmp/shop", materials: "/tmp/shop/materials" },
    config: createDefaultLibraryConfigV1("Main Shop"),
    fieldSchema,
  } as OpenLibraryResult;
}

function stubRowRect(element: HTMLElement, top: number, height = 36) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: top,
    top,
    left: 0,
    right: 320,
    bottom: top + height,
    width: 320,
    height,
    toJSON: () => ({}),
  });
}

describe("MaterialTableColumnsEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("excludes deleted default fields when tableColumns is undefined and pins ID first", async () => {
    const user = userEvent.setup();
    const schemaWithoutTemper: FieldSchemaV1 = {
      ...defaultFieldSchemaV1,
      fields: defaultFieldSchemaV1.fields.filter((field) => field.key !== "temper"),
      tableColumns: undefined,
    };
    const library = makeLibrary(schemaWithoutTemper);
    vi.mocked(updateLibraryFieldSchema).mockResolvedValue(library);

    const { container } = render(
      <MaterialTableColumnsEditor
        library={library}
        onLibraryUpdated={() => undefined}
        onRefreshLibrary={async () => undefined}
      />,
    );

    const visibleRows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-visible="true"]'),
    );
    expect(visibleRows.map((row) => row.dataset.columnId)).toEqual([
      "id",
      "field:family",
      "field:alloy",
      "field:supplier",
      "field:storage_location",
      "attachments",
      "identifiers",
    ]);
    expect(screen.queryByLabelText("Temper column")).toBeNull();

    // Add Size and save — verify deleted "temper" is never persisted
    await user.click(screen.getByLabelText("Size column"));
    await user.click(screen.getByRole("button", { name: "Save columns" }));

    expect(updateLibraryFieldSchema).toHaveBeenCalledWith(
      library,
      expect.objectContaining({
        tableColumns: [
          { kind: "id" },
          { kind: "field", key: "family" },
          { kind: "field", key: "alloy" },
          { kind: "field", key: "supplier" },
          { kind: "field", key: "storage_location" },
          { kind: "attachments" },
          { kind: "identifiers" },
          { kind: "size" },
        ],
      }),
    );
  });

  it("pins ID first with disabled checkbox and no drag or move buttons", () => {
    const library = makeLibrary({
      ...defaultFieldSchemaV1,
      tableColumns: [
        { kind: "field", key: "alloy" },
        { kind: "field", key: "family" },
      ],
    });

    const { container } = render(
      <MaterialTableColumnsEditor
        library={library}
        onLibraryUpdated={() => undefined}
        onRefreshLibrary={async () => undefined}
      />,
    );

    const visibleRows = Array.from(
      container.querySelectorAll<HTMLElement>('[data-visible="true"]'),
    );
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

  it("reorders visible columns via buttons and persists exact order with ID first", async () => {
    const user = userEvent.setup();
    const onLibraryUpdated = vi.fn();
    const onRefreshLibrary = vi.fn(async () => undefined);
    const library = makeLibrary({
      ...defaultFieldSchemaV1,
      tableColumns: [
        { kind: "id" },
        { kind: "field", key: "family" },
        { kind: "field", key: "alloy" },
        { kind: "field", key: "temper" },
      ],
    });
    vi.mocked(updateLibraryFieldSchema).mockResolvedValue(library);

    render(
      <MaterialTableColumnsEditor
        library={library}
        onLibraryUpdated={onLibraryUpdated}
        onRefreshLibrary={onRefreshLibrary}
      />,
    );

    expect(
      (screen.getByRole("button", { name: "Move Material up" }) as HTMLButtonElement).disabled,
    ).toBe(true);

    await user.click(screen.getByRole("button", { name: "Move Temper up" }));
    await user.click(screen.getByRole("button", { name: "Move Temper up" }));
    await user.click(screen.getByRole("button", { name: "Save columns" }));

    expect(updateLibraryFieldSchema).toHaveBeenCalledWith(
      library,
      expect.objectContaining({
        tableColumns: [
          { kind: "id" },
          { kind: "field", key: "temper" },
          { kind: "field", key: "family" },
          { kind: "field", key: "alloy" },
        ],
      }),
    );
    expect(onLibraryUpdated).toHaveBeenCalledWith(library);
    expect(onRefreshLibrary).toHaveBeenCalledTimes(1);
  });

  it("reorders visible columns via Pointer Events drag and saves the new order", async () => {
    const user = userEvent.setup();
    const library = makeLibrary({
      ...defaultFieldSchemaV1,
      tableColumns: [
        { kind: "id" },
        { kind: "field", key: "family" },
        { kind: "field", key: "alloy" },
        { kind: "field", key: "temper" },
      ],
    });
    vi.mocked(updateLibraryFieldSchema).mockResolvedValue(library);

    const { container } = render(
      <MaterialTableColumnsEditor
        library={library}
        onLibraryUpdated={() => undefined}
        onRefreshLibrary={async () => undefined}
      />,
    );

    const rows = Array.from(container.querySelectorAll<HTMLElement>('[data-visible="true"]'));
    rows.forEach((row, index) => {
      stubRowRect(row, index * 36, 36);
    });

    const familyHandle = screen.getByRole("button", {
      name: "Reorder Material. Use arrow up and arrow down keys.",
    });

    fireEvent.pointerDown(familyHandle, { pointerId: 1, button: 0, clientX: 20, clientY: 50 });
    fireEvent.pointerMove(window, { pointerId: 1, clientX: 20, clientY: 135 });
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 20, clientY: 135 });

    await user.click(screen.getByRole("button", { name: "Save columns" }));

    expect(updateLibraryFieldSchema).toHaveBeenCalledWith(
      library,
      expect.objectContaining({
        tableColumns: [
          { kind: "id" },
          { kind: "field", key: "alloy" },
          { kind: "field", key: "temper" },
          { kind: "field", key: "family" },
        ],
      }),
    );
  });

  it("toggles columns, renders Disabled badges, and supports Reset to default", async () => {
    const user = userEvent.setup();
    const library = makeLibrary({
      ...defaultFieldSchemaV1,
      fields: defaultFieldSchemaV1.fields.map((field) =>
        field.key === "notes" ? { ...field, disabled: true } : field,
      ),
      tableColumns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
    });
    vi.mocked(updateLibraryFieldSchema).mockResolvedValue(library);

    const { container } = render(
      <MaterialTableColumnsEditor
        library={library}
        onLibraryUpdated={() => undefined}
        onRefreshLibrary={async () => undefined}
      />,
    );

    const notesRow = container.querySelector<HTMLElement>('[data-column-id="field:notes"]')!;
    expect(within(notesRow).getByText("Disabled")).toBeTruthy();

    await user.click(screen.getByLabelText("Notes column"));
    expect(
      container
        .querySelector<HTMLElement>('[data-column-id="field:notes"]')
        ?.getAttribute("data-visible"),
    ).toBe("true");

    // Reset to default restores shipped defaults for the schema
    await user.click(screen.getByRole("button", { name: "Reset to default" }));
    await user.click(screen.getByRole("button", { name: "Save columns" }));

    expect(updateLibraryFieldSchema).toHaveBeenCalledWith(
      library,
      expect.objectContaining({
        tableColumns: [
          { kind: "id" },
          { kind: "field", key: "family" },
          { kind: "field", key: "alloy" },
          { kind: "field", key: "temper" },
          { kind: "field", key: "supplier" },
          { kind: "field", key: "storage_location" },
          { kind: "attachments" },
          { kind: "identifiers" },
        ],
      }),
    );
  });
});
