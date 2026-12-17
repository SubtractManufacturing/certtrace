import { materialTableColumnIdentity } from "@certtrace/types";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  isPinnedMaterialColumn,
  type MaterialColumn,
  type MaterialColumnDropPlacement,
  reorderMaterialColumns,
  resolvedMaterialColumnIdentity,
  toPersistedMaterialColumns,
} from "../lib/material-columns";

const DRAG_ACTIVATION_THRESHOLD_PX = 6;
const EDGE_SCROLL_ZONE_PX = 40;
const MAX_EDGE_SCROLL_STEP_PX = 14;

export interface ColumnDropIndicator {
  left: number;
  top: number;
  height: number;
}

export interface ActiveColumnDrag {
  columnId: string;
  label: string;
  columnKind: MaterialColumn["kind"];
  ghostLeft: number;
  ghostTop: number;
  width: number;
  height: number;
  reducedMotion: boolean;
}

interface ColumnDropTarget {
  targetId: string;
  placement: MaterialColumnDropPlacement;
  indicator: ColumnDropIndicator;
}

interface DragSession {
  column: MaterialColumn;
  columnId: string;
  pointerId: number;
  startX: number;
  startY: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  latestX: number;
  latestY: number;
  active: boolean;
  reducedMotion: boolean;
  dropTarget: ColumnDropTarget | null;
}

export interface UseColumnDragReorderOptions {
  columns: readonly MaterialColumn[];
  enabled: boolean;
  scrollContainerRef: RefObject<HTMLElement | null>;
  onCommitReorder: (
    nextColumns: MaterialColumn[],
    movedColumn: MaterialColumn,
    newIndex: number,
  ) => void;
}

export interface UseColumnDragReorderResult {
  activeDrag: ActiveColumnDrag | null;
  dropIndicator: ColumnDropIndicator | null;
  ghostRef: RefObject<HTMLDivElement | null>;
  isColumnDraggable: (column: MaterialColumn) => boolean;
  registerHeaderRef: (columnId: string, element: HTMLTableCellElement | null) => void;
  handleHeaderPointerDown: (column: MaterialColumn, event: ReactPointerEvent<HTMLElement>) => void;
  handleHeaderClickCapture: (event: ReactMouseEvent<HTMLElement>) => void;
}

export function persistedColumnOrderChanged(
  before: readonly MaterialColumn[],
  after: readonly MaterialColumn[],
): boolean {
  const beforeIds = toPersistedMaterialColumns(before).map(materialTableColumnIdentity);
  const afterIds = toPersistedMaterialColumns(after).map(materialTableColumnIdentity);
  if (beforeIds.length !== afterIds.length) {
    return true;
  }
  return beforeIds.some((id, index) => id !== afterIds[index]);
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function findHorizontalScrollContainer(
  headerEl: HTMLElement | null,
  fallback: HTMLElement | null,
): HTMLElement | null {
  let node = headerEl?.parentElement ?? null;
  while (node && node !== document.body) {
    if (node.scrollWidth > node.clientWidth + 1) {
      return node;
    }
    if (node === fallback) {
      break;
    }
    node = node.parentElement;
  }
  const tableParent = fallback?.querySelector("table")?.parentElement;
  if (tableParent instanceof HTMLElement && tableParent.scrollWidth > tableParent.clientWidth + 1) {
    return tableParent;
  }
  return fallback;
}

function computeEdgeScrollStep(container: HTMLElement, clientX: number): number {
  const maxScrollLeft = container.scrollWidth - container.clientWidth;
  if (maxScrollLeft <= 0) {
    return 0;
  }
  const rect = container.getBoundingClientRect();
  if (rect.width <= 0) {
    return 0;
  }

  const leftDistance = clientX - rect.left;
  if (leftDistance < EDGE_SCROLL_ZONE_PX && container.scrollLeft > 0) {
    const ratio = Math.min(
      1,
      Math.max(0, (EDGE_SCROLL_ZONE_PX - leftDistance) / EDGE_SCROLL_ZONE_PX),
    );
    return -Math.max(1, Math.round(ratio * MAX_EDGE_SCROLL_STEP_PX));
  }

  const rightDistance = rect.right - clientX;
  if (rightDistance < EDGE_SCROLL_ZONE_PX && container.scrollLeft < maxScrollLeft) {
    const ratio = Math.min(
      1,
      Math.max(0, (EDGE_SCROLL_ZONE_PX - rightDistance) / EDGE_SCROLL_ZONE_PX),
    );
    return Math.max(1, Math.round(ratio * MAX_EDGE_SCROLL_STEP_PX));
  }

  return 0;
}

function indicatorsEqual(a: ColumnDropIndicator | null, b: ColumnDropIndicator | null): boolean {
  if (a === b) {
    return true;
  }
  if (!a || !b) {
    return false;
  }
  return a.left === b.left && a.top === b.top && a.height === b.height;
}

export function useColumnDragReorder({
  columns,
  enabled,
  scrollContainerRef,
  onCommitReorder,
}: UseColumnDragReorderOptions): UseColumnDragReorderResult {
  const [activeDrag, setActiveDrag] = useState<ActiveColumnDrag | null>(null);
  const [dropIndicator, setDropIndicator] = useState<ColumnDropIndicator | null>(null);

  const headerRefs = useRef<Map<string, HTMLTableCellElement>>(new Map());
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<DragSession | null>(null);
  const suppressNextClickRef = useRef(false);
  const suppressResetTimerRef = useRef<number | null>(null);
  const cleanupEscapeSuppressListenersRef = useRef<(() => void) | null>(null);
  const autoScrollFrameRef = useRef<number | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const onCommitReorderRef = useRef(onCommitReorder);
  onCommitReorderRef.current = onCommitReorder;

  const isColumnDraggable = useCallback(
    (column: MaterialColumn): boolean =>
      enabled && !isPinnedMaterialColumn(column) && column.kind !== "library",
    [enabled],
  );

  const registerHeaderRef = useCallback(
    (columnId: string, element: HTMLTableCellElement | null) => {
      if (element) {
        headerRefs.current.set(columnId, element);
      } else {
        headerRefs.current.delete(columnId);
      }
    },
    [],
  );

  const cancelPendingSuppressReset = useCallback(() => {
    if (suppressResetTimerRef.current !== null) {
      window.clearTimeout(suppressResetTimerRef.current);
      suppressResetTimerRef.current = null;
    }
  }, []);

  const cleanupEscapeSuppressListeners = useCallback(() => {
    cleanupEscapeSuppressListenersRef.current?.();
    cleanupEscapeSuppressListenersRef.current = null;
  }, []);

  const scheduleSuppressReset = useCallback(() => {
    cancelPendingSuppressReset();
    suppressResetTimerRef.current = window.setTimeout(() => {
      suppressNextClickRef.current = false;
      suppressResetTimerRef.current = null;
    }, 0);
  }, [cancelPendingSuppressReset]);

  const stopAutoScroll = useCallback(() => {
    if (autoScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(autoScrollFrameRef.current);
      autoScrollFrameRef.current = null;
    }
  }, []);

  const computeDropTarget = useCallback(
    (clientX: number): ColumnDropTarget | null => {
      const currentColumns = columnsRef.current;
      const nonPinned = currentColumns.filter((column) => !isPinnedMaterialColumn(column));
      if (nonPinned.length === 0) {
        return null;
      }

      const measured: Array<{ columnId: string; rect: DOMRect }> = [];
      for (const column of nonPinned) {
        const columnId = resolvedMaterialColumnIdentity(column);
        const element = headerRefs.current.get(columnId);
        if (!element?.isConnected) {
          continue;
        }
        measured.push({ columnId, rect: element.getBoundingClientRect() });
      }

      if (measured.length === 0) {
        return null;
      }

      let targetId = measured[measured.length - 1]!.columnId;
      let placement: MaterialColumnDropPlacement = "after";
      let left = measured[measured.length - 1]!.rect.right;
      let top = measured[measured.length - 1]!.rect.top;
      let height = measured[measured.length - 1]!.rect.height;

      for (const entry of measured) {
        const midpoint = entry.rect.left + entry.rect.width / 2;
        if (clientX < midpoint) {
          targetId = entry.columnId;
          placement = "before";
          left = entry.rect.left;
          top = entry.rect.top;
          height = entry.rect.height;
          break;
        }
      }

      const scrollContainer = findHorizontalScrollContainer(
        headerRefs.current.get(targetId) ?? null,
        scrollContainerRef.current,
      );
      if (scrollContainer) {
        const containerRect = scrollContainer.getBoundingClientRect();
        if (containerRect.width > 0) {
          left = Math.min(containerRect.right - 1, Math.max(containerRect.left + 1, left));
        }
      }

      return {
        targetId,
        placement,
        indicator: { left, top, height },
      };
    },
    [scrollContainerRef],
  );

  const updateDropTarget = useCallback(
    (session: DragSession, clientX: number) => {
      const target = computeDropTarget(clientX);
      session.dropTarget = target;
      const nextIndicator = target?.indicator ?? null;
      setDropIndicator((current) =>
        indicatorsEqual(current, nextIndicator) ? current : nextIndicator,
      );
    },
    [computeDropTarget],
  );

  const maybeStartAutoScroll = useCallback(() => {
    if (autoScrollFrameRef.current !== null) {
      return;
    }

    const tick = () => {
      autoScrollFrameRef.current = null;
      const session = sessionRef.current;
      if (!session?.active) {
        return;
      }
      const sourceHeader = headerRefs.current.get(session.columnId) ?? null;
      const container = findHorizontalScrollContainer(sourceHeader, scrollContainerRef.current);
      if (!container) {
        return;
      }
      const step = computeEdgeScrollStep(container, session.latestX);
      if (step === 0) {
        return;
      }
      const before = container.scrollLeft;
      container.scrollLeft = before + step;
      if (container.scrollLeft !== before) {
        updateDropTarget(session, session.latestX);
      }
      if (computeEdgeScrollStep(container, session.latestX) !== 0) {
        autoScrollFrameRef.current = window.requestAnimationFrame(tick);
      }
    };

    const session = sessionRef.current;
    if (!session?.active) {
      return;
    }
    const sourceHeader = headerRefs.current.get(session.columnId) ?? null;
    const container = findHorizontalScrollContainer(sourceHeader, scrollContainerRef.current);
    if (!container) {
      return;
    }
    if (computeEdgeScrollStep(container, session.latestX) !== 0) {
      autoScrollFrameRef.current = window.requestAnimationFrame(tick);
    }
  }, [scrollContainerRef, updateDropTarget]);

  const teardownSession = useCallback(
    (suppressClick: boolean) => {
      stopAutoScroll();
      cleanupListenersRef.current?.();
      cleanupListenersRef.current = null;
      const hadActiveDrag = sessionRef.current?.active ?? false;
      sessionRef.current = null;
      if (hadActiveDrag) {
        document.body.style.removeProperty("user-select");
        document.body.style.removeProperty("cursor");
      }
      if (suppressClick) {
        suppressNextClickRef.current = true;
        scheduleSuppressReset();
      }
      setActiveDrag(null);
      setDropIndicator(null);
    },
    [scheduleSuppressReset, stopAutoScroll],
  );

  useEffect(() => {
    return () => {
      teardownSession(false);
      cleanupEscapeSuppressListeners();
      cancelPendingSuppressReset();
    };
  }, [cancelPendingSuppressReset, cleanupEscapeSuppressListeners, teardownSession]);

  const handleHeaderPointerDown = useCallback(
    (column: MaterialColumn, event: ReactPointerEvent<HTMLElement>) => {
      const targetElement =
        event.target instanceof Element
          ? event.target
          : event.target instanceof Node
            ? event.target.parentElement
            : null;
      if (targetElement?.closest("[data-column-resize-handle]")) {
        return;
      }
      if (!isColumnDraggable(column) || event.button !== 0) {
        return;
      }

      if (sessionRef.current) {
        teardownSession(false);
      }
      cleanupEscapeSuppressListeners();
      cancelPendingSuppressReset();
      suppressNextClickRef.current = false;

      const columnId = resolvedMaterialColumnIdentity(column);
      const headerEl = headerRefs.current.get(columnId) ?? event.currentTarget;
      const rect = headerEl.getBoundingClientRect();

      const session: DragSession = {
        column,
        columnId,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        width: rect.width,
        height: rect.height,
        latestX: event.clientX,
        latestY: event.clientY,
        active: false,
        reducedMotion: prefersReducedMotion(),
        dropTarget: null,
      };
      sessionRef.current = session;

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const current = sessionRef.current;
        if (!current || moveEvent.pointerId !== current.pointerId) {
          return;
        }
        current.latestX = moveEvent.clientX;
        current.latestY = moveEvent.clientY;

        if (!current.active) {
          const distance = Math.hypot(
            moveEvent.clientX - current.startX,
            moveEvent.clientY - current.startY,
          );
          if (distance < DRAG_ACTIVATION_THRESHOLD_PX) {
            return;
          }
          current.active = true;
          suppressNextClickRef.current = true;
          cancelPendingSuppressReset();
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";

          const ghostLeft = moveEvent.clientX - current.offsetX;
          const ghostTop = moveEvent.clientY - current.offsetY;
          setActiveDrag({
            columnId: current.columnId,
            label: current.column.label,
            columnKind: current.column.kind,
            ghostLeft,
            ghostTop,
            width: current.width,
            height: current.height,
            reducedMotion: current.reducedMotion,
          });
          updateDropTarget(current, moveEvent.clientX);
          maybeStartAutoScroll();
          return;
        }

        const ghostLeft = moveEvent.clientX - current.offsetX;
        const ghostTop = moveEvent.clientY - current.offsetY;
        const ghost = ghostRef.current;
        if (ghost) {
          ghost.style.left = `${ghostLeft}px`;
          ghost.style.top = `${ghostTop}px`;
        } else {
          setActiveDrag({
            columnId: current.columnId,
            label: current.column.label,
            columnKind: current.column.kind,
            ghostLeft,
            ghostTop,
            width: current.width,
            height: current.height,
            reducedMotion: current.reducedMotion,
          });
        }

        updateDropTarget(current, moveEvent.clientX);
        maybeStartAutoScroll();
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        const current = sessionRef.current;
        if (!current || upEvent.pointerId !== current.pointerId) {
          return;
        }
        const wasActive = current.active;
        const finalTarget = wasActive
          ? (computeDropTarget(upEvent.clientX) ?? current.dropTarget)
          : null;
        const movedColumn = current.column;
        const movedColumnId = current.columnId;

        teardownSession(wasActive);

        if (!wasActive || !finalTarget) {
          return;
        }

        const currentColumns = columnsRef.current;
        const nextColumns = reorderMaterialColumns(
          currentColumns,
          movedColumnId,
          finalTarget.targetId,
          finalTarget.placement,
        );
        if (!persistedColumnOrderChanged(currentColumns, nextColumns)) {
          return;
        }

        const newIndex = nextColumns.findIndex(
          (entry) => resolvedMaterialColumnIdentity(entry) === movedColumnId,
        );
        onCommitReorderRef.current(nextColumns, movedColumn, newIndex);
      };

      const handlePointerCancel = (cancelEvent: PointerEvent) => {
        const current = sessionRef.current;
        if (!current || cancelEvent.pointerId !== current.pointerId) {
          return;
        }
        teardownSession(current.active);
      };

      const handleWindowBlur = () => {
        const current = sessionRef.current;
        if (!current) {
          return;
        }
        teardownSession(current.active);
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        const current = sessionRef.current;
        if (!current || keyEvent.key !== "Escape") {
          return;
        }
        const wasActive = current.active;
        const cancelledPointerId = current.pointerId;
        if (wasActive) {
          keyEvent.preventDefault();
        }
        teardownSession(false);

        if (wasActive) {
          suppressNextClickRef.current = true;
          cancelPendingSuppressReset();
          cleanupEscapeSuppressListeners();

          const finishEscapeSuppression = (endEvent?: Event) => {
            if (
              endEvent &&
              "pointerId" in endEvent &&
              typeof (endEvent as PointerEvent).pointerId === "number" &&
              (endEvent as PointerEvent).pointerId !== cancelledPointerId
            ) {
              return;
            }
            cleanupEscapeSuppressListeners();
            scheduleSuppressReset();
          };

          window.addEventListener("pointerup", finishEscapeSuppression);
          window.addEventListener("pointercancel", finishEscapeSuppression);
          window.addEventListener("blur", finishEscapeSuppression);
          cleanupEscapeSuppressListenersRef.current = () => {
            window.removeEventListener("pointerup", finishEscapeSuppression);
            window.removeEventListener("pointercancel", finishEscapeSuppression);
            window.removeEventListener("blur", finishEscapeSuppression);
          };
        }
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
      window.addEventListener("pointercancel", handlePointerCancel);
      window.addEventListener("blur", handleWindowBlur);
      window.addEventListener("keydown", handleKeyDown);

      cleanupListenersRef.current = () => {
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
        window.removeEventListener("pointercancel", handlePointerCancel);
        window.removeEventListener("blur", handleWindowBlur);
        window.removeEventListener("keydown", handleKeyDown);
      };
    },
    [
      cancelPendingSuppressReset,
      cleanupEscapeSuppressListeners,
      computeDropTarget,
      isColumnDraggable,
      maybeStartAutoScroll,
      scheduleSuppressReset,
      teardownSession,
      updateDropTarget,
    ],
  );

  const handleHeaderClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLElement>) => {
      if (!suppressNextClickRef.current) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      suppressNextClickRef.current = false;
      cleanupEscapeSuppressListeners();
      cancelPendingSuppressReset();
    },
    [cancelPendingSuppressReset, cleanupEscapeSuppressListeners],
  );

  return {
    activeDrag,
    dropIndicator,
    ghostRef,
    isColumnDraggable,
    registerHeaderRef,
    handleHeaderPointerDown,
    handleHeaderClickCapture,
  };
}
