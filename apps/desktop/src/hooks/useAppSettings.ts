import type { AppSettingsTheme, AppSettingsV1 } from "@certtrace/types";
import type { Theme } from "@certtrace/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadAppSettings, saveAppSettings } from "../lib/app-settings-client";

function resolveTheme(theme: AppSettingsTheme, prefersDark: boolean): Theme {
  if (theme === "system") {
    return prefersDark ? "dark" : "light";
  }
  return theme;
}

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettingsV1 | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [prefersDark, setPrefersDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const settingsRef = useRef<AppSettingsV1 | null>(null);
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mutationVersionRef = useRef(0);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await writeQueueRef.current;
      const versionBeforeLoad = mutationVersionRef.current;
      const loaded = await loadAppSettings();
      if (mutationVersionRef.current === versionBeforeLoad) {
        settingsRef.current = loaded;
        setSettings(loaded);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = (event: MediaQueryListEvent) => setPrefersDark(event.matches);
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, []);

  const resolvedTheme = useMemo(
    () => resolveTheme(settings?.theme ?? "system", prefersDark),
    [settings?.theme, prefersDark],
  );

  const applySettings = useCallback((next: AppSettingsV1) => {
    mutationVersionRef.current += 1;
    settingsRef.current = next;
    setSettings(next);
  }, []);

  const mutateSettings = useCallback(async (updater: (current: AppSettingsV1) => AppSettingsV1) => {
    const current = settingsRef.current;
    if (!current) {
      return;
    }
    const next = updater(current);
    if (next === current) {
      return;
    }
    mutationVersionRef.current += 1;
    settingsRef.current = next;
    setSettings(next);

    const writePromise = writeQueueRef.current.then(async () => {
      try {
        await saveAppSettings(next);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        throw err;
      }
    });
    writeQueueRef.current = writePromise.catch(() => undefined);
    await writePromise;
  }, []);

  const updateSettings = useCallback(
    async (partial: Partial<AppSettingsV1>) => {
      await mutateSettings((current) => ({ ...current, ...partial }));
    },
    [mutateSettings],
  );

  const setTheme = useCallback(
    async (theme: AppSettingsTheme) => {
      await updateSettings({ theme });
    },
    [updateSettings],
  );

  return {
    settings,
    loading,
    error,
    resolvedTheme,
    refresh,
    applySettings,
    mutateSettings,
    updateSettings,
    setTheme,
  };
}
