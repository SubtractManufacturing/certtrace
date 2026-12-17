import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { type MaterialColumn, resolvedMaterialColumnIdentity } from "../lib/material-columns";

export const MIN_COLUMN_WIDTH = 80;
export const MIN_ATTACHMENTS_COLUMN_WIDTH = 56;
export const MAX_COLUMN_WIDTH = 800;

export const KEYBOARD_RESIZE_STEP = 16;
export const KEYBOARD_RESIZE_SHIFT_STEP = 40;

export interface ActiveColumnResize {
  columnId: string;
  width: number;
}

interface ResizeSession {
  column: MaterialColumn;
  columnId: string;
  pointerId: number;
  startX: number;
  startWidth: number;
  minWidth: number;
  currentWidth: number;
  didMove: boolean;
}

export interface UseColumnResizeOptions {
  columnWidths: Readonly<Record<string, number>>;
  onCommitColumnWidths: (next: Record<string, number>) => void;
  onAnnounce?: (message: string) => void;
}

export interface UseColumnResizeResult {
  activeResize: ActiveColumnResize | null;
  getEffectiveColumnWidth: (column: MaterialColumn) => number | undefined;
  registerHeaderRef: (columnId: string, element: HTMLTableCellElement | null) => void;
  handleResizePointerDown: (column: MaterialColumn, event: ReactPointerEvent<HTMLElement>) => void;
  handleResizeDoubleClick: (column: MaterialColumn, event: ReactMouseEvent<HTMLElement>) => void;
  handleResizeKeyDown: (column: MaterialColumn, event: ReactKeyboardEvent<HTMLElement>) => void;
}

export function getMinColumnWidth(column: Pick<MaterialColumn, "kind">): number {
  return column.kind === "attachments" ? MIN_ATTACHMENTS_COLUMN_WIDTH : MIN_COLUMN_WIDTH;
}

export function clampColumnWidth(
  width: number,
  minWidth: number,
  maxWidth = MAX_COLUMN_WIDTH,
): number {
  return Math.round(Math.min(maxWidth, Math.max(minWidth, width)));
}

export function useColumnResize({
  columnWidths,
  onCommitColumnWidths,
  onAnnounce,
}: UseColumnResizeOptions): UseColumnResizeResult {
  const [activeResize, setActiveResize] = useState<ActiveColumnResize | null>(null);

  const headerRefs = useRef<Map<string, HTMLTableCellElement>>(new Map());
  const sessionRef = useRef<ResizeSession | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  const columnWidthsRef = useRef(columnWidths);
  columnWidthsRef.current = columnWidths;
  const onCommitColumnWidthsRef = useRef(onCommitColumnWidths);
  onCommitColumnWidthsRef.current = onCommitColumnWidths;
  const onAnnounceRef = useRef(onAnnounce);
  onAnnounceRef.current = onAnnounce;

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

  const measureColumnWidth = useCallback(
    (column: MaterialColumn, headerElement?: HTMLTableCellElement | null): number => {
      const columnId = resolvedMaterialColumnIdentity(column);
      const minWidth = getMinColumnWidth(column);
      const saved = columnWidthsRef.current[columnId];
      if (typeof saved === "number" && Number.isFinite(saved) && saved > 0) {
        return clampColumnWidth(saved, minWidth);
      }
      const th = headerElement ?? headerRefs.current.get(columnId) ?? null;
      const measured = th?.getBoundingClientRect().width ?? 0;
      if (Number.isFinite(measured) && measured > 0) {
        return measured;
      }
      return minWidth;
    },
    [],
  );

  const teardownSession = useCallback(() => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
    if (sessionRef.current) {
      sessionRef.current = null;
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    }
    setActiveResize(null);
  }, []);

  useEffect(() => {
    return () => {
      teardownSession();
    };
  }, [teardownSession]);

  const resetColumnWidth = useCallback((column: MaterialColumn) => {
    const columnId = resolvedMaterialColumnIdentity(column);
    const currentWidths = columnWidthsRef.current;
    if (Object.hasOwn(currentWidths, columnId)) {
      const nextWidths: Record<string, number> = {};
      for (const [key, value] of Object.entries(currentWidths)) {
        if (key !== columnId) {
          nextWidths[key] = value;
        }
      }
      onCommitColumnWidthsRef.current(nextWidths);
    }
    onAnnounceRef.current?.(`Reset ${column.label} column width to default`);
  }, []);

  const handleResizePointerDown = useCallback(
    (column: MaterialColumn, event: ReactPointerEvent<HTMLElement>) => {
      event.stopPropagation();
      if (event.button !== 0) {
        return;
      }

      if (sessionRef.current) {
        teardownSession();
      }

      const columnId = resolvedMaterialColumnIdentity(column);
      const minWidth = getMinColumnWidth(column);
      const headerEl = headerRefs.current.get(columnId) ?? event.currentTarget.closest("th");
      const startWidth = measureColumnWidth(column, headerEl);
      const initialWidth = clampColumnWidth(startWidth, minWidth);

      const session: ResizeSession = {
        column,
        columnId,
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth,
        minWidth,
        currentWidth: initialWidth,
        didMove: false,
      };
      sessionRef.current = session;

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      setActiveResize({ columnId, width: initialWidth });

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const current = sessionRef.current;
        if (!current || moveEvent.pointerId !== current.pointerId) {
          return;
        }
        const dx = moveEvent.clientX - current.startX;
        if (dx !== 0) {
          current.didMove = true;
        }
        const nextWidth = clampColumnWidth(current.startWidth + dx, current.minWidth);
        if (nextWidth !== current.currentWidth) {
          current.currentWidth = nextWidth;
          setActiveResize({ columnId: current.columnId, width: nextWidth });
        }
      };

      const handlePointerUp = (upEvent: PointerEvent) => {
        const current = sessionRef.current;
        if (!current || upEvent.pointerId !== current.pointerId) {
          return;
        }
        const { didMove, currentWidth, column: resizedColumn, columnId: resizedColumnId } = current;
        teardownSession();

        if (!didMove) {
          return;
        }
        const currentWidths = columnWidthsRef.current;
        if (currentWidths[resizedColumnId] === currentWidth) {
          return;
        }
        onCommitColumnWidthsRef.current({
          ...currentWidths,
          [resizedColumnId]: currentWidth,
        });
        onAnnounceRef.current?.(
          `${resizedColumn.label} column width set to ${currentWidth} pixels`,
        );
      };

      const handlePointerCancel = (cancelEvent: PointerEvent) => {
        const current = sessionRef.current;
        if (!current || cancelEvent.pointerId !== current.pointerId) {
          return;
        }
        teardownSession();
      };

      const handleWindowBlur = () => {
        if (!sessionRef.current) {
          return;
        }
        teardownSession();
      };

      const handleKeyDown = (keyEvent: KeyboardEvent) => {
        if (!sessionRef.current || keyEvent.key !== "Escape") {
          return;
        }
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        teardownSession();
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
    [measureColumnWidth, teardownSession],
  );

  const handleResizeDoubleClick = useCallback(
    (column: MaterialColumn, event: ReactMouseEvent<HTMLElement>) => {
      event.stopPropagation();
      teardownSession();
      resetColumnWidth(column);
    },
    [resetColumnWidth, teardownSession],
  );

  const handleResizeKeyDown = useCallback(
    (column: MaterialColumn, event: ReactKeyboardEvent<HTMLElement>) => {
      if (event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }

      if (event.key === "Home" || event.key === "Backspace" || event.key === "Delete") {
        event.preventDefault();
        event.stopPropagation();
        resetColumnWidth(column);
        return;
      }

      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      const columnId = resolvedMaterialColumnIdentity(column);
      const minWidth = getMinColumnWidth(column);
      const headerEl = headerRefs.current.get(columnId) ?? event.currentTarget.closest("th");
      const currentWidth = measureColumnWidth(column, headerEl);
      const step = event.shiftKey ? KEYBOARD_RESIZE_SHIFT_STEP : KEYBOARD_RESIZE_STEP;
      const delta = event.key === "ArrowRight" ? step : -step;
      const nextWidth = clampColumnWidth(currentWidth + delta, minWidth);

      const currentWidths = columnWidthsRef.current;
      if (currentWidths[columnId] !== nextWidth) {
        onCommitColumnWidthsRef.current({
          ...currentWidths,
          [columnId]: nextWidth,
        });
      }
      onAnnounceRef.current?.(`${column.label} column width set to ${nextWidth} pixels`);
    },
    [measureColumnWidth, resetColumnWidth],
  );

  const getEffectiveColumnWidth = useCallback(
    (column: MaterialColumn): number | undefined => {
      const columnId = resolvedMaterialColumnIdentity(column);
      if (activeResize?.columnId === columnId) {
        return activeResize.width;
      }
      const saved = columnWidths[columnId];
      if (typeof saved === "number" && Number.isFinite(saved) && saved > 0) {
        return clampColumnWidth(saved, getMinColumnWidth(column));
      }
      return undefined;
    },
    [activeResize, columnWidths],
  );

  return {
    activeResize,
    getEffectiveColumnWidth,
    registerHeaderRef,
    handleResizePointerDown,
    handleResizeDoubleClick,
    handleResizeKeyDown,
  };
}
