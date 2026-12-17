import type { FieldSchemaV1, MaterialTableColumnV1 } from "@certtrace/types";
import { Badge, Button, cn, registerOverlayDismissLayer } from "@certtrace/ui";
import { ArrowDown, ArrowUp, Columns3, GripVertical, Lock } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  canMoveMaterialColumn,
  ensureIdColumnPinned,
  isPinnedMaterialColumn,
  type MaterialColumnOption,
  materialColumnIdentity,
  materialColumnOptions,
  moveMaterialColumn,
  reorderMaterialColumns,
  toggleMaterialColumn,
} from "../lib/material-columns";

const DRAG_SCALE = 1.045;
const FLIP_MS = 200;

interface DragSession {
  identity: string;
  pointerId: number | undefined;
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  left: number;
  top: number;
  reducedMotion: boolean;
}

interface ColumnOptionEntry {
  option: MaterialColumnOption;
  identity: string;
  shortLabel: string;
  pinned: boolean;
  disabledDefinition: boolean;
}

export interface MaterialColumnsListProps {
  schema: FieldSchemaV1;
  columns: MaterialTableColumnV1[];
  onChangeColumns: (next: MaterialTableColumnV1[]) => void;
  onAnnounce?: (message: string) => void;
  onDraggingChange?: (dragging: boolean) => void;
  className?: string;
}

export interface MaterialColumnsPopoverProps {
  schema: FieldSchemaV1;
  columns: MaterialTableColumnV1[];
  isCustomized: boolean;
  onChangeColumns: (next: MaterialTableColumnV1[]) => void;
  onResetColumns: () => void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function sameColumnOrder(
  a: readonly MaterialTableColumnV1[],
  b: readonly MaterialTableColumnV1[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every(
    (column, index) => materialColumnIdentity(column) === materialColumnIdentity(b[index]!),
  );
}

function isMatchingPointer(
  sessionPointerId: number | undefined,
  eventPointerId: number | undefined,
): boolean {
  if (sessionPointerId === undefined || eventPointerId === undefined) {
    return true;
  }
  return sessionPointerId === eventPointerId;
}

export function MaterialColumnsList({
  schema,
  columns,
  onChangeColumns,
  onAnnounce,
  onDraggingChange,
  className,
}: MaterialColumnsListProps) {
  const ghostRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const prevRectsRef = useRef(new Map<string, DOMRect>());
  const initialColumnsRef = useRef<MaterialTableColumnV1[] | null>(null);
  const dragColumnsRef = useRef<MaterialTableColumnV1[] | null>(null);
  const pendingFocusHandleRef = useRef<string | null>(null);
  const onChangeColumnsRef = useRef(onChangeColumns);
  const onAnnounceRef = useRef(onAnnounce);
  const onDraggingChangeRef = useRef(onDraggingChange);

  const [drag, setDrag] = useState<DragSession | null>(null);
  const [dragColumns, setDragColumns] = useState<MaterialTableColumnV1[] | null>(null);

  onChangeColumnsRef.current = onChangeColumns;
  onAnnounceRef.current = onAnnounce;
  onDraggingChangeRef.current = onDraggingChange;

  const { allEntries, optionByIdentity } = useMemo(() => {
    const fieldByKey = new Map(schema.fields.map((field) => [field.key, field]));
    const identifierByKey = new Map(schema.identifierKinds.map((kind) => [kind.key, kind]));
    const entries: ColumnOptionEntry[] = materialColumnOptions(schema).map((option) => {
      const identity = materialColumnIdentity(option.column);
      const disabledDefinition =
        option.column.kind === "field"
          ? Boolean(fieldByKey.get(option.column.key)?.disabled)
          : option.column.kind === "identifier"
            ? Boolean(identifierByKey.get(option.column.key)?.disabled)
            : false;

      return {
        option,
        identity,
        shortLabel: option.label.replace(" (compact)", ""),
        pinned: isPinnedMaterialColumn(option.column),
        disabledDefinition,
      };
    });

    return {
      allEntries: entries,
      optionByIdentity: new Map(entries.map((entry) => [entry.identity, entry])),
    };
  }, [schema]);

  const committedColumns = useMemo(() => {
    const pinned = ensureIdColumnPinned(columns);
    return pinned.filter((column) => optionByIdentity.has(materialColumnIdentity(column)));
  }, [columns, optionByIdentity]);

  const activeColumns = dragColumns ?? committedColumns;

  const visibleEntries = useMemo(
    () =>
      activeColumns
        .map((column) => optionByIdentity.get(materialColumnIdentity(column)))
        .filter((entry): entry is ColumnOptionEntry => entry !== undefined),
    [activeColumns, optionByIdentity],
  );

  const hiddenEntries = useMemo(() => {
    const visibleSet = new Set(visibleEntries.map((entry) => entry.identity));
    return allEntries.filter((entry) => !visibleSet.has(entry.identity));
  }, [allEntries, visibleEntries]);

  const draggedEntry = drag ? (optionByIdentity.get(drag.identity) ?? null) : null;
  const draggedShortLabelRef = useRef<string>("");
  draggedShortLabelRef.current = draggedEntry?.shortLabel ?? "";

  // Restore focus to the keyboard-reordered drag handle after DOM order updates.
  // biome-ignore lint/correctness/useExhaustiveDependencies: visibleEntries triggers focus restore
  useLayoutEffect(() => {
    const focusIdentity = pendingFocusHandleRef.current;
    if (!focusIdentity) {
      return;
    }
    pendingFocusHandleRef.current = null;
    rowRefs.current
      .get(focusIdentity)
      ?.querySelector<HTMLButtonElement>("[data-drag-handle]")
      ?.focus();
  }, [visibleEntries]);

  // FLIP animate sibling rows during drag unless reduced motion is requested.
  // biome-ignore lint/correctness/useExhaustiveDependencies: dragColumns triggers FLIP; effect reads DOM refs
  useLayoutEffect(() => {
    if (!drag || drag.reducedMotion) {
      prevRectsRef.current.clear();
      return;
    }

    const nextRects = new Map<string, DOMRect>();
    for (const [identity, element] of rowRefs.current) {
      if (!element.isConnected) {
        continue;
      }
      const next = element.getBoundingClientRect();
      nextRects.set(identity, next);
      const prev = prevRectsRef.current.get(identity);
      if (!prev || identity === drag.identity) {
        continue;
      }
      const dy = prev.top - next.top;
      if (Math.abs(dy) < 0.5) {
        continue;
      }
      element.style.transition = "none";
      element.style.transform = `translateY(${dy}px)`;
      void element.offsetHeight;
      element.style.transition = `transform ${FLIP_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
      element.style.transform = "translateY(0)";
    }
    prevRectsRef.current = nextRects;
  }, [dragColumns, drag]);

  useEffect(() => {
    if (!drag) {
      return;
    }
    const session = drag;

    function captureRects() {
      if (session.reducedMotion) {
        return;
      }
      const rects = new Map<string, DOMRect>();
      for (const [identity, element] of rowRefs.current) {
        if (element.isConnected) {
          rects.set(identity, element.getBoundingClientRect());
        }
      }
      prevRectsRef.current = rects;
    }

    function cleanupDrag() {
      document.body.style.removeProperty("user-select");
      document.body.style.removeProperty("cursor");
      for (const element of rowRefs.current.values()) {
        element.style.transition = "";
        element.style.transform = "";
      }
      dragColumnsRef.current = null;
      initialColumnsRef.current = null;
      setDragColumns(null);
      setDrag(null);
      onDraggingChangeRef.current?.(false);
    }

    function updateOrderForPointer(clientY: number) {
      const current = dragColumnsRef.current;
      if (!current) {
        return;
      }
      const fromIndex = current.findIndex(
        (column) => materialColumnIdentity(column) === session.identity,
      );
      if (fromIndex <= 0) {
        return;
      }

      // Check upward targets (indices 1..fromIndex-1; index 0 is pinned ID).
      for (let index = 1; index < fromIndex; index++) {
        const candidate = current[index];
        if (!candidate || isPinnedMaterialColumn(candidate)) {
          continue;
        }
        const candidateId = materialColumnIdentity(candidate);
        const element = rowRefs.current.get(candidateId);
        if (!element?.isConnected) {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (clientY < rect.top + rect.height / 2) {
          const next = reorderMaterialColumns(current, session.identity, candidateId, "before");
          if (!sameColumnOrder(current, next)) {
            captureRects();
            dragColumnsRef.current = next;
            setDragColumns(next);
          }
          return;
        }
      }

      // Check downward targets (indices fromIndex+1..end).
      let targetDownId: string | null = null;
      for (let index = fromIndex + 1; index < current.length; index++) {
        const candidate = current[index];
        if (!candidate || isPinnedMaterialColumn(candidate)) {
          continue;
        }
        const candidateId = materialColumnIdentity(candidate);
        const element = rowRefs.current.get(candidateId);
        if (!element?.isConnected) {
          continue;
        }
        const rect = element.getBoundingClientRect();
        if (clientY > rect.top + rect.height / 2) {
          targetDownId = candidateId;
        }
      }

      if (targetDownId) {
        const next = reorderMaterialColumns(current, session.identity, targetDownId, "after");
        if (!sameColumnOrder(current, next)) {
          captureRects();
          dragColumnsRef.current = next;
          setDragColumns(next);
        }
      }
    }

    function handlePointerMove(event: PointerEvent) {
      if (!isMatchingPointer(session.pointerId, event.pointerId)) {
        return;
      }
      const ghost = ghostRef.current;
      if (ghost) {
        ghost.style.left = `${event.clientX - session.offsetX}px`;
        ghost.style.top = `${event.clientY - session.offsetY}px`;
      }
      updateOrderForPointer(event.clientY);
    }

    function handlePointerUp(event: PointerEvent) {
      if (!isMatchingPointer(session.pointerId, event.pointerId)) {
        return;
      }
      const initial = initialColumnsRef.current;
      const finalOrder = dragColumnsRef.current;
      cleanupDrag();

      if (initial && finalOrder && !sameColumnOrder(initial, finalOrder)) {
        onChangeColumnsRef.current(finalOrder);
        const finalIndex = finalOrder.findIndex(
          (column) => materialColumnIdentity(column) === session.identity,
        );
        if (finalIndex >= 0 && draggedShortLabelRef.current) {
          onAnnounceRef.current?.(
            `Moved ${draggedShortLabelRef.current} to position ${finalIndex + 1}`,
          );
        }
      }
    }

    function handlePointerCancel(event: PointerEvent) {
      if (!isMatchingPointer(session.pointerId, event.pointerId)) {
        return;
      }
      cleanupDrag();
    }

    function handleWindowBlur() {
      cleanupDrag();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const label = draggedShortLabelRef.current;
      cleanupDrag();
      if (label) {
        onAnnounceRef.current?.(`Cancelled moving ${label}`);
      }
    }

    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.body.style.removeProperty("user-select");
      document.body.style.removeProperty("cursor");
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [drag]);

  function startDrag(identity: string, event: ReactPointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) {
      return;
    }
    const row = rowRefs.current.get(identity);
    if (!row) {
      return;
    }
    event.preventDefault();

    const reducedMotion = prefersReducedMotion();
    const rect = row.getBoundingClientRect();
    if (!reducedMotion) {
      const rects = new Map<string, DOMRect>();
      for (const [rowId, element] of rowRefs.current) {
        if (element.isConnected) {
          rects.set(rowId, element.getBoundingClientRect());
        }
      }
      prevRectsRef.current = rects;
    }

    const snapshot = [...committedColumns];
    initialColumnsRef.current = snapshot;
    dragColumnsRef.current = snapshot;
    setDragColumns(snapshot);
    onDraggingChange?.(true);
    setDrag({
      identity,
      pointerId: event.pointerId,
      width: rect.width,
      height: rect.height,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      left: rect.left,
      top: rect.top,
      reducedMotion,
    });

    if (!reducedMotion) {
      requestAnimationFrame(() => {
        const ghost = ghostRef.current;
        if (!ghost) {
          return;
        }
        ghost.style.transform = `scale(${DRAG_SCALE})`;
      });
    }
  }

  function moveByDelta(entry: ColumnOptionEntry, delta: -1 | 1) {
    if (!canMoveMaterialColumn(committedColumns, entry.identity, delta)) {
      return;
    }
    const next = moveMaterialColumn(committedColumns, entry.identity, delta);
    onChangeColumns(next);
    onAnnounce?.(`Moved ${entry.shortLabel} ${delta === -1 ? "up" : "down"}`);
  }

  function handleToggle(entry: ColumnOptionEntry, checked: boolean) {
    const next = toggleMaterialColumn(committedColumns, entry.option.column, checked);
    onChangeColumns(next);
    onAnnounce?.(`${checked ? "Shown" : "Hidden"} ${entry.shortLabel} column`);
  }

  return (
    <div className={cn("space-y-2", className)}>
      <div>
        <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
          Visible columns
        </div>
        <div className="space-y-1">
          {visibleEntries.map((entry) => {
            const isDragging = drag?.identity === entry.identity;

            if (entry.pinned) {
              return (
                <div
                  key={entry.identity}
                  ref={(element) => {
                    if (element) {
                      rowRefs.current.set(entry.identity, element);
                    } else {
                      rowRefs.current.delete(entry.identity);
                    }
                  }}
                  data-column-id={entry.identity}
                  data-visible="true"
                  data-pinned="true"
                  className="flex items-center gap-2 rounded-md bg-slate-50/70 px-1.5 py-1.5 text-sm dark:bg-slate-800/40"
                >
                  <span
                    className="flex h-6 w-5 shrink-0 items-center justify-center text-slate-400 dark:text-slate-500"
                    aria-hidden
                  >
                    <Lock className="h-3.5 w-3.5" />
                  </span>
                  <label className="flex min-w-0 flex-1 items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`${entry.shortLabel} column`}
                      checked
                      disabled
                      className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-slate-900 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-600"
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-slate-900 dark:text-slate-100">
                      {entry.option.label}
                    </span>
                  </label>
                  <Badge
                    variant="secondary"
                    className="shrink-0 px-1.5 py-0 text-[11px] font-normal text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    Pinned
                  </Badge>
                </div>
              );
            }

            const canMoveUp = canMoveMaterialColumn(activeColumns, entry.identity, -1);
            const canMoveDown = canMoveMaterialColumn(activeColumns, entry.identity, 1);

            return (
              <div
                key={entry.identity}
                ref={(element) => {
                  if (element) {
                    rowRefs.current.set(entry.identity, element);
                  } else {
                    rowRefs.current.delete(entry.identity);
                  }
                }}
                data-column-id={entry.identity}
                data-visible="true"
                className={cn(
                  "relative flex items-center gap-2 rounded-md px-1.5 py-1.5 text-sm will-change-transform",
                  !isDragging && "hover:bg-slate-50 dark:hover:bg-slate-800",
                  isDragging &&
                    "border border-dashed border-slate-300 bg-slate-100/80 dark:border-slate-600 dark:bg-slate-800/50",
                )}
                style={isDragging && drag ? { height: drag.height } : undefined}
              >
                {isDragging ? (
                  <span className="sr-only">{entry.option.label} (dragging)</span>
                ) : (
                  <>
                    <button
                      type="button"
                      draggable={false}
                      data-drag-handle=""
                      className="flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-slate-400 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 active:cursor-grabbing dark:hover:text-slate-200 dark:focus-visible:ring-slate-500"
                      aria-label={`Reorder ${entry.shortLabel}. Use arrow up and arrow down keys.`}
                      onPointerDown={(event) => startDrag(entry.identity, event)}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
                          return;
                        }
                        event.preventDefault();
                        const delta: -1 | 1 = event.key === "ArrowUp" ? -1 : 1;
                        if (canMoveMaterialColumn(committedColumns, entry.identity, delta)) {
                          pendingFocusHandleRef.current = entry.identity;
                          moveByDelta(entry, delta);
                        }
                      }}
                    >
                      <GripVertical className="h-4 w-4" aria-hidden />
                    </button>
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`${entry.shortLabel} column`}
                        checked
                        onChange={(event) => handleToggle(entry, event.target.checked)}
                        className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-slate-900 dark:border-slate-600"
                      />
                      <span className="min-w-0 flex-1 truncate text-slate-800 dark:text-slate-100">
                        {entry.option.label}
                      </span>
                    </label>
                    {entry.disabledDefinition ? (
                      <Badge
                        variant="outline"
                        className="shrink-0 px-1.5 py-0 text-[11px] font-normal text-slate-500 dark:border-slate-700 dark:text-slate-400"
                      >
                        Disabled
                      </Badge>
                    ) : null}
                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        aria-label={`Move ${entry.shortLabel} up`}
                        disabled={!canMoveUp}
                        onClick={() => moveByDelta(entry, -1)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:pointer-events-none disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100 dark:focus-visible:ring-slate-500"
                      >
                        <ArrowUp className="h-3.5 w-3.5" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${entry.shortLabel} down`}
                        disabled={!canMoveDown}
                        onClick={() => moveByDelta(entry, 1)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 disabled:pointer-events-none disabled:opacity-30 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-100 dark:focus-visible:ring-slate-500"
                      >
                        <ArrowDown className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {hiddenEntries.length > 0 ? (
        <div className="border-t border-slate-200 pt-2 dark:border-slate-700">
          <div className="px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Hidden columns
          </div>
          <div className="space-y-1">
            {hiddenEntries.map((entry) => (
              <div
                key={entry.identity}
                data-column-id={entry.identity}
                data-visible="false"
                className="flex items-center gap-2 rounded-md px-1.5 py-1.5 text-sm text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/70"
              >
                <span className="inline-flex w-5 shrink-0" aria-hidden />
                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    aria-label={`${entry.shortLabel} column`}
                    checked={false}
                    onChange={(event) => handleToggle(entry, event.target.checked)}
                    className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-slate-900 dark:border-slate-600"
                  />
                  <span className="min-w-0 flex-1 truncate">{entry.option.label}</span>
                </label>
                {entry.disabledDefinition ? (
                  <Badge
                    variant="outline"
                    className="shrink-0 px-1.5 py-0 text-[11px] font-normal text-slate-500 dark:border-slate-700 dark:text-slate-400"
                  >
                    Disabled
                  </Badge>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {drag && draggedEntry
        ? createPortal(
            <div
              ref={ghostRef}
              aria-hidden
              data-testid="material-column-drag-ghost"
              className="pointer-events-none fixed z-[200] flex items-center gap-2 rounded-md border border-sky-200 bg-white px-1.5 py-1.5 text-sm shadow-lg ring-1 ring-sky-100 dark:border-sky-800 dark:bg-slate-900 dark:ring-sky-900"
              style={{
                width: drag.width,
                height: drag.height,
                left: drag.left,
                top: drag.top,
                transform: "scale(1)",
                transformOrigin: "top left",
                transition: drag.reducedMotion
                  ? "none"
                  : "transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1)",
              }}
            >
              <span className="flex h-6 w-5 shrink-0 items-center justify-center text-slate-500">
                <GripVertical className="h-4 w-4" />
              </span>
              <input
                type="checkbox"
                checked
                readOnly
                tabIndex={-1}
                className="h-3.5 w-3.5 shrink-0 rounded border-slate-300 text-slate-900 dark:border-slate-600"
              />
              <span className="min-w-0 flex-1 truncate text-slate-900 dark:text-slate-100">
                {draggedEntry.option.label}
              </span>
              {draggedEntry.disabledDefinition ? (
                <Badge
                  variant="outline"
                  className="shrink-0 px-1.5 py-0 text-[11px] font-normal text-slate-500 dark:border-slate-700 dark:text-slate-400"
                >
                  Disabled
                </Badge>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

export function MaterialColumnsPopover({
  schema,
  columns,
  isCustomized,
  onChangeColumns,
  onResetColumns,
}: MaterialColumnsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const dismissedByPointerRef = useRef(false);
  const panelId = useId();
  const headingId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    return registerOverlayDismissLayer({
      shouldDismissOnPointerDown: (target) => {
        if (isDraggingRef.current) {
          return false;
        }
        const outside = !rootRef.current?.contains(target);
        if (outside) {
          dismissedByPointerRef.current = true;
        }
        return outside;
      },
      dismiss: () => {
        if (isDraggingRef.current) {
          dismissedByPointerRef.current = false;
          return;
        }
        const byPointer = dismissedByPointerRef.current;
        dismissedByPointerRef.current = false;
        setOpen(false);
        if (!byPointer) {
          rootRef.current?.querySelector<HTMLButtonElement>("[data-columns-trigger]")?.focus();
        }
      },
    });
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-flex shrink-0">
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-columns-trigger=""
        data-customized={isCustomized ? "true" : "false"}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        className="shrink-0 gap-1.5"
        onClick={() => setOpen((current) => !current)}
      >
        <Columns3 className="h-3.5 w-3.5" aria-hidden />
        <span>Columns</span>
        {isCustomized ? (
          <span
            data-testid="columns-customized-indicator"
            className="h-1.5 w-1.5 rounded-full bg-sky-600 dark:bg-sky-400"
            aria-hidden
          />
        ) : null}
      </Button>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-labelledby={headingId}
          className="absolute right-0 top-full z-50 mt-1.5 flex w-80 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-3 py-2.5 dark:border-slate-700">
            <div className="min-w-0">
              <h2
                id={headingId}
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Columns
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Saved on this computer</p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!isCustomized}
              onClick={() => {
                onResetColumns();
                setAnnouncement("Columns reset to default");
              }}
              className="h-7 shrink-0 px-2 text-xs text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100"
            >
              Reset to default
            </Button>
          </div>

          <div className="max-h-[min(28rem,calc(100vh-12rem))] overflow-y-auto p-2">
            <MaterialColumnsList
              schema={schema}
              columns={columns}
              onChangeColumns={onChangeColumns}
              onAnnounce={setAnnouncement}
              onDraggingChange={(dragging) => {
                isDraggingRef.current = dragging;
              }}
            />
          </div>
        </div>
      ) : null}

      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
