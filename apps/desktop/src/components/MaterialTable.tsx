import type { FieldSchemaV1, MaterialTableColumnV1 } from "@certtrace/types";
import { formatMaterialSize, materialTableColumnIdentity } from "@certtrace/types";
import {
  Badge,
  cn,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@certtrace/ui";
import { ArrowDown, ArrowUp, ArrowUpDown, GripVertical, Paperclip } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useColumnDragReorder } from "../hooks/useColumnDragReorder";
import {
  getMinColumnWidth,
  MAX_COLUMN_WIDTH,
  MIN_ATTACHMENTS_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  useColumnResize,
} from "../hooks/useColumnResize";
import type { IndexedMaterial } from "../hooks/useSearchIndex";
import {
  buildDisplayedMaterialColumns,
  type MaterialColumn,
  moveMaterialColumn,
  resolvedMaterialColumnIdentity,
  toPersistedMaterialColumns,
} from "../lib/material-columns";
import { formatFieldValue, formatIdentifiersCue } from "../lib/material-display";
import {
  effectiveMaterialSort,
  type MaterialSortDirection,
  type MaterialTableSort,
  nextMaterialSort,
  reconcileMaterialSort,
  sortMaterials,
} from "../lib/material-sort";

export { MAX_COLUMN_WIDTH, MIN_ATTACHMENTS_COLUMN_WIDTH, MIN_COLUMN_WIDTH };

export interface MaterialTableProps {
  materials: IndexedMaterial[];
  schema: FieldSchemaV1;
  columns?: MaterialColumn[];
  columnWidths?: Readonly<Record<string, number>>;
  onColumnWidthsChange?: (next: Record<string, number>) => void;
  sort?: MaterialTableSort;
  onSortChange?: (next: MaterialTableSort) => void;
  onReorderColumns?: (nextPersistedColumns: MaterialTableColumnV1[]) => void;
  /** Prefer per-library schema for cell formatting when viewing All libraries. */
  resolveSchema?: (libraryPath: string) => FieldSchemaV1;
  attachmentCounts: ReadonlyMap<string, number>;
  selectedMaterialId?: string | null;
  /** Composite key `${libraryPath}\0${id}` for unambiguous selection across libraries. */
  selectedMaterialKey?: string | null;
  onSelect?: (material: IndexedMaterial) => void;
  /** Backwards-compatible alias for `onSelect`. */
  onSelectMaterial?: (material: IndexedMaterial) => void;
  showLibraryColumn?: boolean;
}

function columnWidthStyle(width: number | undefined): CSSProperties | undefined {
  if (width === undefined) {
    return undefined;
  }
  const px = `${width}px`;
  return { width: px, minWidth: px, maxWidth: px };
}

export function materialSelectionKey(
  material: Pick<IndexedMaterial, "libraryPath" | "id">,
): string {
  return `${material.libraryPath}\0${material.id}`;
}

function persistedIdsChanged(
  before: readonly MaterialTableColumnV1[],
  after: readonly MaterialTableColumnV1[],
): boolean {
  if (before.length !== after.length) {
    return true;
  }
  return before.some(
    (column, index) =>
      materialTableColumnIdentity(column) !== materialTableColumnIdentity(after[index]!),
  );
}

export function MaterialTable({
  materials,
  schema,
  columns,
  columnWidths,
  onColumnWidthsChange,
  sort,
  onSortChange,
  onReorderColumns,
  resolveSchema,
  attachmentCounts,
  selectedMaterialId,
  selectedMaterialKey,
  onSelect,
  onSelectMaterial,
  showLibraryColumn = false,
}: MaterialTableProps) {
  const displayedColumns = useMemo(
    () => columns ?? buildDisplayedMaterialColumns(schema, { showLibraryColumn }),
    [columns, schema, showLibraryColumn],
  );

  const [internalSort, setInternalSort] = useState<MaterialTableSort>(null);
  const [internalColumnWidths, setInternalColumnWidths] = useState<Record<string, number>>({});
  const [announcement, setAnnouncement] = useState("");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const headerButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const pendingFocusColumnIdRef = useRef<string | null>(null);

  const isSortControlled = sort !== undefined;
  const rawSort = isSortControlled ? sort : internalSort;

  const isColumnWidthsControlled = columnWidths !== undefined;
  const effectiveSavedColumnWidths = isColumnWidthsControlled ? columnWidths : internalColumnWidths;

  const handleCommitColumnWidths = useCallback(
    (next: Record<string, number>) => {
      if (!isColumnWidthsControlled) {
        setInternalColumnWidths(next);
      }
      onColumnWidthsChange?.(next);
    },
    [isColumnWidthsControlled, onColumnWidthsChange],
  );

  const reconciledSort = useMemo(
    () => reconcileMaterialSort(rawSort, displayedColumns),
    [displayedColumns, rawSort],
  );
  const activeSort = useMemo(() => effectiveMaterialSort(reconciledSort), [reconciledSort]);

  const effectiveResolveSchema = useMemo(
    () => resolveSchema ?? (() => schema),
    [resolveSchema, schema],
  );

  const sortedMaterials = useMemo(
    () =>
      sortMaterials(
        materials,
        displayedColumns,
        reconciledSort,
        effectiveResolveSchema,
        attachmentCounts,
      ),
    [attachmentCounts, displayedColumns, effectiveResolveSchema, materials, reconciledSort],
  );

  const handleCommitDragReorder = useCallback(
    (nextColumns: MaterialColumn[], movedColumn: MaterialColumn, newIndex: number) => {
      if (!onReorderColumns) {
        return;
      }
      onReorderColumns(toPersistedMaterialColumns(nextColumns));
      if (newIndex >= 0) {
        setAnnouncement(`Moved ${movedColumn.label} to column ${newIndex + 1}`);
      }
    },
    [onReorderColumns],
  );

  const {
    activeDrag,
    dropIndicator,
    ghostRef,
    isColumnDraggable,
    registerHeaderRef,
    handleHeaderPointerDown,
    handleHeaderClickCapture,
  } = useColumnDragReorder({
    columns: displayedColumns,
    enabled: Boolean(onReorderColumns),
    scrollContainerRef,
    onCommitReorder: handleCommitDragReorder,
  });

  const {
    activeResize,
    getEffectiveColumnWidth,
    registerHeaderRef: registerResizeHeaderRef,
    handleResizePointerDown,
    handleResizeDoubleClick,
    handleResizeKeyDown,
  } = useColumnResize({
    columnWidths: effectiveSavedColumnWidths,
    onCommitColumnWidths: handleCommitColumnWidths,
    onAnnounce: setAnnouncement,
  });

  // Restore focus to a keyboard-reordered column button if DOM re-insertion blurred it.
  useLayoutEffect(() => {
    const columnId = pendingFocusColumnIdRef.current;
    if (!columnId) {
      return;
    }
    pendingFocusColumnIdRef.current = null;
    const button = headerButtonRefs.current.get(columnId);
    if (button && document.activeElement !== button) {
      button.focus();
    }
  });

  function handleSortClick(column: MaterialColumn) {
    const columnId = resolvedMaterialColumnIdentity(column);
    const next = nextMaterialSort(reconciledSort, columnId);
    if (!isSortControlled) {
      setInternalSort(next);
    }
    onSortChange?.(next);

    const nextEffective = effectiveMaterialSort(next);
    const targetColumn = displayedColumns.find(
      (entry) => resolvedMaterialColumnIdentity(entry) === nextEffective.columnId,
    );
    const label =
      targetColumn?.label ?? (nextEffective.columnId === "id" ? "ID" : nextEffective.columnId);
    const directionLabel = nextEffective.direction === "asc" ? "ascending" : "descending";
    setAnnouncement(`Sorted by ${label}, ${directionLabel}`);
  }

  function handleHeaderKeyDown(
    column: MaterialColumn,
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) {
    if (!onReorderColumns || !isColumnDraggable(column)) {
      return;
    }
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) {
      return;
    }
    event.preventDefault();
    const delta: -1 | 1 = event.key === "ArrowLeft" ? -1 : 1;
    const columnId = resolvedMaterialColumnIdentity(column);
    const currentPersisted = toPersistedMaterialColumns(displayedColumns);
    const nextPersisted = moveMaterialColumn(currentPersisted, columnId, delta);
    if (!persistedIdsChanged(currentPersisted, nextPersisted)) {
      return;
    }

    pendingFocusColumnIdRef.current = columnId;
    onReorderColumns(nextPersisted);

    const nextDisplayed = buildDisplayedMaterialColumns(schema, {
      overrideColumns: nextPersisted,
      showLibraryColumn,
    });
    const displayedIndex = nextDisplayed.findIndex(
      (entry) => resolvedMaterialColumnIdentity(entry) === columnId,
    );
    const persistedIndex = nextPersisted.findIndex(
      (entry) => materialTableColumnIdentity(entry) === columnId,
    );
    const targetPosition = (displayedIndex >= 0 ? displayedIndex : persistedIndex) + 1;
    setAnnouncement(`Moved ${column.label} to column ${targetPosition}`);
  }

  const handleSelectRow = onSelect ?? onSelectMaterial;

  return (
    <div
      ref={scrollContainerRef}
      className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
      <Table className="table-auto">
        <colgroup>
          {displayedColumns.map((column) => {
            const columnId = resolvedMaterialColumnIdentity(column);
            const width = getEffectiveColumnWidth(column);
            return <col key={columnId} style={columnWidthStyle(width)} />;
          })}
        </colgroup>
        <TableHeader onClickCapture={handleHeaderClickCapture}>
          <TableRow>
            {displayedColumns.map((column) => {
              const columnId = resolvedMaterialColumnIdentity(column);
              const isSorted = activeSort.columnId === columnId;
              const draggable = isColumnDraggable(column);
              const isDraggingSource = activeDrag?.columnId === columnId;
              const width = getEffectiveColumnWidth(column);
              const minWidth = getMinColumnWidth(column);
              const isResizing = activeResize?.columnId === columnId;

              return (
                <SortableHead
                  key={columnId}
                  column={column}
                  columnId={columnId}
                  active={isSorted}
                  direction={activeSort.direction}
                  draggable={draggable}
                  isDraggingSource={isDraggingSource}
                  width={width}
                  minWidth={minWidth}
                  isResizing={isResizing}
                  onSortClick={() => handleSortClick(column)}
                  onPointerDown={
                    draggable ? (event) => handleHeaderPointerDown(column, event) : undefined
                  }
                  onKeyDown={draggable ? (event) => handleHeaderKeyDown(column, event) : undefined}
                  onResizePointerDown={(event) => handleResizePointerDown(column, event)}
                  onResizeDoubleClick={(event) => handleResizeDoubleClick(column, event)}
                  onResizeKeyDown={(event) => handleResizeKeyDown(column, event)}
                  registerButtonRef={(button) => {
                    if (button) {
                      headerButtonRefs.current.set(columnId, button);
                      const th = button.closest("th");
                      registerHeaderRef(columnId, th);
                      registerResizeHeaderRef(columnId, th);
                    } else {
                      headerButtonRefs.current.delete(columnId);
                      registerHeaderRef(columnId, null);
                      registerResizeHeaderRef(columnId, null);
                    }
                  }}
                />
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortedMaterials.map((material) => {
            const attachmentKey = `${material.libraryPath}:${material.id}`;
            const rowSelectionKey = materialSelectionKey(material);
            const attachmentCount = attachmentCounts.get(attachmentKey) ?? 0;
            const materialSchema = effectiveResolveSchema(material.libraryPath);
            const isSelected =
              selectedMaterialKey !== undefined
                ? selectedMaterialKey === rowSelectionKey
                : selectedMaterialId != null && selectedMaterialId === material.id;

            return (
              <TableRow
                key={rowSelectionKey}
                data-state={isSelected ? "selected" : undefined}
                className={cn(
                  "cursor-pointer",
                  material.archived && "text-slate-500 dark:text-slate-400",
                  isSelected && "bg-slate-50 dark:bg-slate-800/60",
                )}
                onClick={() => handleSelectRow?.(material)}
              >
                {displayedColumns.map((column) => {
                  const columnId = resolvedMaterialColumnIdentity(column);
                  const width = getEffectiveColumnWidth(column);
                  return (
                    <TableCell
                      key={columnId}
                      style={columnWidthStyle(width)}
                      className={cn(
                        column.kind === "id" && "font-medium",
                        column.kind === "attachments" && "px-3",
                        width !== undefined && "overflow-hidden text-ellipsis whitespace-nowrap",
                      )}
                    >
                      {renderCell(column, material, materialSchema, attachmentCount)}
                    </TableCell>
                  );
                })}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {activeDrag
        ? createPortal(
            <div
              ref={ghostRef}
              aria-hidden="true"
              data-testid="material-column-drag-ghost"
              className={cn(
                "pointer-events-none fixed z-[200] inline-flex items-center gap-1.5 rounded-md border border-sky-200 bg-white/95 px-3 text-sm font-medium text-slate-900 shadow-lg ring-1 ring-sky-100 dark:border-sky-800 dark:bg-slate-900/95 dark:text-slate-100 dark:ring-sky-900",
                !activeDrag.reducedMotion && "transition-shadow duration-150",
              )}
              style={{
                left: activeDrag.ghostLeft,
                top: activeDrag.ghostTop,
                minWidth: activeDrag.width,
                height: activeDrag.height,
              }}
            >
              <GripVertical className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              {activeDrag.columnKind === "attachments" ? (
                <>
                  <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{activeDrag.label}</span>
                </>
              ) : (
                <span>{activeDrag.label}</span>
              )}
            </div>,
            document.body,
          )
        : null}

      {activeDrag && dropIndicator
        ? createPortal(
            <div
              aria-hidden="true"
              data-testid="material-column-drop-indicator"
              className="pointer-events-none fixed z-[200] rounded-full bg-sky-500 shadow-[0_0_0_1px_rgba(14,165,233,0.35)] dark:bg-sky-400"
              style={{
                left: dropIndicator.left - 1,
                top: dropIndicator.top,
                width: 2,
                height: dropIndicator.height,
              }}
            />,
            document.body,
          )
        : null}
    </div>
  );
}

function renderCell(
  column: MaterialColumn,
  material: IndexedMaterial,
  schema: FieldSchemaV1,
  attachmentCount: number,
) {
  switch (column.kind) {
    case "id":
      return (
        <span className="flex min-w-0 max-w-full items-center gap-2">
          <span className="min-w-0 truncate">{material.id}</span>
          {material.archived ? (
            <Badge variant="secondary" className="shrink-0">
              Archived
            </Badge>
          ) : null}
        </span>
      );
    case "library":
      return material.libraryName;
    case "field": {
      const display = formatFieldValue(schema, column.key, material.fields[column.key]);
      return display || "—";
    }
    case "identifier":
      return material.identifiers[column.key] || "—";
    case "identifiers": {
      const cue = formatIdentifiersCue(schema, material.identifiers);
      return cue || "—";
    }
    case "size": {
      const display = formatMaterialSize(schema, material);
      return display || "—";
    }
    case "attachments":
      return attachmentCount > 0 ? (
        <span className="inline-flex max-w-full items-center gap-1 overflow-hidden text-slate-500">
          <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{attachmentCount}</span>
        </span>
      ) : null;
  }
}

interface SortableHeadProps {
  column: MaterialColumn;
  columnId: string;
  active: boolean;
  direction: MaterialSortDirection;
  draggable: boolean;
  isDraggingSource: boolean;
  width: number | undefined;
  minWidth: number;
  isResizing: boolean;
  onSortClick: () => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onResizePointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
  onResizeKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  registerButtonRef: (element: HTMLButtonElement | null) => void;
}

function SortableHead({
  column,
  columnId,
  active,
  direction,
  draggable,
  isDraggingSource,
  width,
  minWidth,
  isResizing,
  onSortClick,
  onPointerDown,
  onKeyDown,
  onResizePointerDown,
  onResizeDoubleClick,
  onResizeKeyDown,
  registerButtonRef,
}: SortableHeadProps) {
  const Icon = active ? (direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  const isAttachments = column.kind === "attachments";

  return (
    <TableHead
      data-column-id={columnId}
      aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : undefined}
      draggable={false}
      style={columnWidthStyle(width)}
      className={cn(
        "group relative whitespace-nowrap",
        width !== undefined && "overflow-hidden",
        isAttachments && "px-3",
        draggable && "cursor-grab select-none touch-none",
        isDraggingSource && "opacity-40",
      )}
      onPointerDown={onPointerDown}
    >
      <button
        ref={registerButtonRef}
        type="button"
        draggable={false}
        title={isAttachments ? "Attachments" : undefined}
        className={cn(
          "inline-flex max-w-full min-w-0 items-center gap-1.5 font-medium hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2 dark:hover:text-slate-100",
          draggable && "cursor-grab select-none touch-none",
          active && "text-slate-900 dark:text-slate-100",
        )}
        onClick={onSortClick}
        onKeyDown={onKeyDown}
      >
        {draggable ? (
          <GripVertical
            className="h-3.5 w-3.5 shrink-0 text-slate-400 opacity-0 transition-opacity group-hover:opacity-60 group-focus-within:opacity-60 motion-reduce:transition-none dark:text-slate-500"
            aria-hidden="true"
          />
        ) : null}
        {isAttachments ? (
          <>
            <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">Attachments</span>
          </>
        ) : (
          <span className="truncate">{column.label}</span>
        )}
        <Icon
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-colors motion-reduce:transition-none",
            active
              ? "text-slate-900 dark:text-slate-100"
              : "text-slate-400/50 group-hover:text-slate-600 dark:text-slate-500/50 dark:group-hover:text-slate-300",
          )}
          aria-hidden="true"
        />
      </button>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Resize ${column.label} column`}
        aria-valuemin={minWidth}
        aria-valuemax={MAX_COLUMN_WIDTH}
        aria-valuenow={width}
        tabIndex={0}
        draggable={false}
        data-column-resize-handle="true"
        data-resizing={isResizing ? "true" : undefined}
        className="group/resize absolute inset-y-0 right-0 z-10 flex w-2 cursor-col-resize select-none touch-none items-center justify-end pr-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-inset"
        onPointerDown={onResizePointerDown}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={onResizeDoubleClick}
        onKeyDown={onResizeKeyDown}
      >
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none h-5 w-0.5 rounded-full transition-colors motion-reduce:transition-none",
            isResizing
              ? "bg-sky-500 dark:bg-sky-400"
              : "bg-transparent group-hover:bg-slate-300/80 group-hover/resize:bg-sky-500 group-focus-visible/resize:bg-sky-500 dark:group-hover:bg-slate-700/80 dark:group-hover/resize:bg-sky-400 dark:group-focus-visible/resize:bg-sky-400",
          )}
        />
      </div>
    </TableHead>
  );
}
