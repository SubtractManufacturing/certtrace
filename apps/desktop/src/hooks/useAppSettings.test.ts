import {
  getMaterialTableView,
  setMaterialTableViewColumns,
  setMaterialTableViewSort,
} from "@certtrace/core";
import { type AppSettingsV1, createDefaultAppSettingsV1 } from "@certtrace/types";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadAppSettings, saveAppSettings } from "../lib/app-settings-client";
import { useAppSettings } from "./useAppSettings";

vi.mock("../lib/app-settings-client", () => ({
  loadAppSettings: vi.fn(),
  saveAppSettings: vi.fn(),
}));

function createDeferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAppSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
  });

  it("applies optimistic updates immediately and serializes rapid concurrent writes without dropping updates", async () => {
    const initial = createDefaultAppSettingsV1();
    vi.mocked(loadAppSettings).mockResolvedValue(initial);

    const firstWrite = createDeferred();
    const secondWrite = createDeferred();
    const savedSnapshots: AppSettingsV1[] = [];
    let callCount = 0;

    vi.mocked(saveAppSettings).mockImplementation(async (next) => {
      savedSnapshots.push(next);
      callCount += 1;
      if (callCount === 1) {
        await firstWrite.promise;
      } else {
        await secondWrite.promise;
      }
    });

    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = result.current.mutateSettings((current) =>
        setMaterialTableViewColumns(current, "/tmp/shop", [
          { kind: "id" },
          { kind: "field", key: "alloy" },
        ]),
      );
      p2 = result.current.mutateSettings((current) =>
        setMaterialTableViewSort(current, "/tmp/shop", {
          columnId: "field:alloy",
          direction: "desc",
        }),
      );
    });

    // React state immediately reflects BOTH updates before either disk write resolves
    const optimisticView = getMaterialTableView(result.current.settings!, "/tmp/shop");
    expect(optimisticView).toEqual({
      scopeKey: "/tmp/shop",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
      sort: { columnId: "field:alloy", direction: "desc" },
    });

    // Second disk write must not start until first finishes
    await waitFor(() => expect(saveAppSettings).toHaveBeenCalledTimes(1));

    firstWrite.resolve();
    await act(async () => {
      await p1;
    });

    await waitFor(() => expect(saveAppSettings).toHaveBeenCalledTimes(2));
    expect(getMaterialTableView(savedSnapshots[1]!, "/tmp/shop")).toEqual({
      scopeKey: "/tmp/shop",
      columns: [{ kind: "id" }, { kind: "field", key: "alloy" }],
      sort: { columnId: "field:alloy", direction: "desc" },
    });

    secondWrite.resolve();
    await act(async () => {
      await p2;
    });
  });

  it("waits for pending writes before refresh reads from disk", async () => {
    const initial = createDefaultAppSettingsV1();
    let diskState = initial;
    const pendingWrite = createDeferred();

    vi.mocked(loadAppSettings).mockImplementation(async () => diskState);
    vi.mocked(saveAppSettings).mockImplementation(async (next) => {
      await pendingWrite.promise;
      diskState = next;
    });

    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let writePromise!: Promise<void>;
    let refreshPromise!: Promise<void>;
    act(() => {
      writePromise = result.current.mutateSettings((current) =>
        setMaterialTableViewSort(current, "all", { columnId: "library", direction: "asc" }),
      );
      refreshPromise = result.current.refresh();
    });

    // loadAppSettings was only called once (on mount), waiting for pendingWrite before second read
    expect(loadAppSettings).toHaveBeenCalledTimes(1);

    pendingWrite.resolve();
    await act(async () => {
      await Promise.all([writePromise, refreshPromise]);
    });

    expect(loadAppSettings).toHaveBeenCalledTimes(2);
    expect(getMaterialTableView(result.current.settings!, "all")).toEqual({
      scopeKey: "all",
      sort: { columnId: "library", direction: "asc" },
    });
  });

  it("recovers cleanly after a rejected saveAppSettings write and clears error on the next write", async () => {
    const initial = createDefaultAppSettingsV1();
    vi.mocked(loadAppSettings).mockResolvedValue(initial);
    vi.mocked(saveAppSettings)
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce(undefined);

    const { result } = renderHook(() => useAppSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await expect(
        result.current.mutateSettings((current) =>
          setMaterialTableViewSort(current, "/tmp/shop", {
            columnId: "field:alloy",
            direction: "asc",
          }),
        ),
      ).rejects.toThrow("disk full");
    });

    expect(result.current.error).toBe("disk full");

    await act(async () => {
      await result.current.mutateSettings((current) =>
        setMaterialTableViewColumns(current, "/tmp/shop", [
          { kind: "id" },
          { kind: "field", key: "supplier" },
        ]),
      );
    });

    expect(saveAppSettings).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBeNull();
    expect(getMaterialTableView(result.current.settings!, "/tmp/shop")).toEqual({
      scopeKey: "/tmp/shop",
      columns: [{ kind: "id" }, { kind: "field", key: "supplier" }],
      sort: { columnId: "field:alloy", direction: "asc" },
    });
  });
});
