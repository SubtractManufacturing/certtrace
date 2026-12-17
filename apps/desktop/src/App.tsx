import {
  getMaterialTableView,
  resetMaterialTableViewColumnsAndWidths,
  setMaterialTableViewColumns,
  setMaterialTableViewColumnWidths,
  setMaterialTableViewSort,
} from "@certtrace/core";
import type { OpenLibraryResult } from "@certtrace/library-engine";
import type {
  AppSettingsV1,
  DefaultLibraryOnLaunch,
  MaterialTableColumnV1,
} from "@certtrace/types";
import { ThemeProvider } from "@certtrace/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdvancedLibrarySettingsView } from "./components/AdvancedLibrarySettingsView";
import { AppShell, type AppView } from "./components/AppShell";
import { CreateLibraryWizard } from "./components/CreateLibraryWizard";
import { ErrorBanner } from "./components/ErrorBanner";
import { JobsWorkspace } from "./components/JobsWorkspace";
import { LibraryArchiveProgressDialog } from "./components/LibraryArchiveProgressDialog";
import { LibrarySettingsView } from "./components/LibrarySettingsView";
import { MaterialsWorkspace } from "./components/MaterialsWorkspace";
import { RestoreLibraryWizard } from "./components/RestoreLibraryWizard";
import { SettingsView } from "./components/SettingsView";
import { UpdateAvailableDialog } from "./components/UpdateAvailableBanner";
import { WelcomeView } from "./components/WelcomeView";
import { PrinterSettingsProvider } from "./contexts/PrinterSettingsContext";
import { useAppSettings } from "./hooks/useAppSettings";
import { type ActiveLibraryPath, useLibrarySession } from "./hooks/useLibrarySession";
import { useSearchIndex } from "./hooks/useSearchIndex";
import { useUpdateCheck } from "./hooks/useUpdateCheck";
import { forgetRecentLibrary } from "./lib/app-settings-client";
import {
  cancelLibraryArchive,
  type LibraryArchiveProgress,
  onLibraryArchiveProgress,
} from "./lib/library-archive-client";
import {
  backupLibraryAtPath,
  deleteLibraryFolder,
  pickLibraryBackupSavePath,
  pickParentFolder,
  restoreLibraryFromBackup,
} from "./lib/library-client";
import { onLibraryFsChanged, syncLibraryWatch } from "./lib/library-watch";
import type { MaterialTableSort } from "./lib/material-sort";

export function reconcileSettingsAfterLibraryUpdate(
  settings: AppSettingsV1,
  previousLibrary: OpenLibraryResult | undefined,
  updatedLibrary: OpenLibraryResult,
): AppSettingsV1 {
  const tableColumnsChanged =
    previousLibrary !== undefined &&
    JSON.stringify(previousLibrary.fieldSchema.tableColumns ?? null) !==
      JSON.stringify(updatedLibrary.fieldSchema.tableColumns ?? null);
  if (!tableColumnsChanged) {
    return settings;
  }
  return setMaterialTableViewColumns(settings, updatedLibrary.paths.root, undefined);
}

async function bootstrapLibraries(
  defaultLibraryOnLaunch: DefaultLibraryOnLaunch,
  recentLibraries: { path: string }[],
  openLibrary: (path: string) => Promise<unknown>,
  setActiveLibraryPath: (path: string | "all" | null) => void,
) {
  if (defaultLibraryOnLaunch === "all") {
    const paths = recentLibraries.map((entry) => entry.path);
    if (paths.length === 0) {
      return;
    }
    for (const path of paths) {
      await openLibrary(path);
    }
    if (paths.length > 1) {
      setActiveLibraryPath("all");
    }
    return;
  }

  const targetPath = defaultLibraryOnLaunch ?? recentLibraries[0]?.path;

  if (!targetPath) {
    return;
  }

  await openLibrary(targetPath);
}

function App() {
  const {
    settings,
    resolvedTheme,
    loading: settingsLoading,
    error: settingsError,
    setTheme,
    mutateSettings,
    updateSettings,
    applySettings,
    refresh: refreshSettings,
  } = useAppSettings();
  const session = useLibrarySession();
  const [activeView, setActiveView] = useState<AppView>("materials");
  const [showCreateWizard, setShowCreateWizard] = useState(false);
  const [showRestoreWizard, setShowRestoreWizard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [removingLibrary, setRemovingLibrary] = useState(false);
  const [expandLabelTemplates, setExpandLabelTemplates] = useState(false);
  const [archiveRunning, setArchiveRunning] = useState(false);
  const [archiveProgress, setArchiveProgress] = useState<LibraryArchiveProgress | null>(null);
  const [archiveCancelling, setArchiveCancelling] = useState(false);
  const bootstrapAttempted = useRef(false);

  const updateCheck = useUpdateCheck({
    enabled: Boolean(settings?.checkForUpdates),
    autoCheck: Boolean(settings?.checkForUpdates),
  });

  const recentLibraries = settings?.recentLibraries ?? [];

  const librariesForSettings = useMemo(() => {
    const byPath = new Map(recentLibraries.map((entry) => [entry.path, entry]));
    for (const [path, library] of session.sessionLibraries) {
      if (!byPath.has(path)) {
        byPath.set(path, {
          path,
          name: library.config.name,
          lastOpenedAt: new Date().toISOString(),
        });
      }
    }
    return [...byPath.values()];
  }, [recentLibraries, session.sessionLibraries]);

  const {
    indexedMaterials,
    filterMaterials,
    loading: materialsLoading,
    error: materialsError,
    refreshLibraryMaterials,
  } = useSearchIndex({
    sessionLibraries: session.sessionLibraries,
    activeLibraryPath: session.activeLibraryPath,
    recentLibraries,
    includeArchivedMaterialsInSearch: settings?.includeArchivedMaterialsInSearch ?? false,
  });

  const libraryPickerOptions = useMemo(
    () => librariesForSettings.map((entry) => ({ path: entry.path, name: entry.name })),
    [librariesForSettings],
  );

  useEffect(() => {
    if (settingsLoading || bootstrapAttempted.current) {
      return;
    }

    bootstrapAttempted.current = true;

    void (async () => {
      try {
        await bootstrapLibraries(
          settings?.defaultLibraryOnLaunch ?? null,
          recentLibraries,
          session.openLibrary,
          session.setActiveLibraryPath,
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBootstrapping(false);
      }
    })();
  }, [settingsLoading, settings?.defaultLibraryOnLaunch, recentLibraries, session]);

  useEffect(() => {
    if (activeView === "settings") {
      void refreshSettings();
    }
  }, [activeView, refreshSettings]);

  useEffect(() => {
    if (!session.hasSession || session.activeLibraryPath) {
      return;
    }
    session.setActiveLibraryPath(
      session.sessionLibraries.size > 1 ? "all" : ([...session.sessionLibraries.keys()][0] ?? null),
    );
  }, [
    session.hasSession,
    session.activeLibraryPath,
    session.sessionLibraries,
    session.setActiveLibraryPath,
  ]);

  useEffect(() => {
    const roots = [...session.sessionLibraries.keys()];
    if (roots.length === 0) {
      return;
    }

    void syncLibraryWatch(roots);

    let unlisten: (() => void) | undefined;
    let mounted = true;

    void (async () => {
      const dispose = await onLibraryFsChanged((event) => {
        const root = event.root;
        if (session.sessionLibraries.has(root)) {
          void refreshLibraryMaterials(root);
          void session.refreshLibrary(root);
        }
      });
      if (mounted) {
        unlisten = dispose;
      } else {
        dispose();
      }
    })();

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, [refreshLibraryMaterials, session.refreshLibrary, session.sessionLibraries]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let mounted = true;

    void (async () => {
      const dispose = await onLibraryArchiveProgress((progress) => {
        if (mounted) {
          setArchiveProgress(progress);
        }
      });
      if (mounted) {
        unlisten = dispose;
      } else {
        dispose();
      }
    })();

    return () => {
      mounted = false;
      unlisten?.();
    };
  }, []);

  async function handleOpenLibrary(path: string) {
    setBusy(true);
    setError(null);
    try {
      await session.openLibrary(path);
      await refreshSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddLibraryFromSettings() {
    setError(null);
    try {
      const root = await pickParentFolder("Open CertTrace library folder");
      if (!root) {
        return;
      }
      await handleOpenLibrary(root);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleLibraryChange(path: ActiveLibraryPath) {
    if (path === "all") {
      session.setActiveLibraryPath("all");
      return;
    }
    if (!path) {
      return;
    }

    setError(null);
    try {
      if (!session.sessionLibraries.has(path)) {
        await session.openLibrary(path);
      } else {
        session.setActiveLibraryPath(path);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleRemoveLibrary(path: string, deleteFolder: boolean) {
    setRemovingLibrary(true);
    setError(null);
    try {
      if (deleteFolder) {
        await deleteLibraryFolder(path);
      }
      const nextSettings = await forgetRecentLibrary(path);
      applySettings(nextSettings);
      const sessionPathsToRemove = [...session.sessionLibraries.entries()]
        .filter(([sessionPath, library]) => sessionPath === path || library.paths.root === path)
        .map(([sessionPath]) => sessionPath);
      for (const sessionPath of sessionPathsToRemove) {
        session.removeLibraryFromSession(sessionPath);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setRemovingLibrary(false);
    }
  }

  async function handleCreateLibrary(
    parentDir: string,
    options: Parameters<typeof session.createLibrary>[1],
  ) {
    setBusy(true);
    setError(null);
    try {
      await session.createLibrary(parentDir, options);
      await refreshSettings();
      setActiveView("materials");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenLibrarySettings(
    path: string,
    options?: { expandLabelTemplates?: boolean },
  ) {
    setError(null);
    try {
      if (!session.sessionLibraries.has(path)) {
        await session.openLibrary(path);
      }
      session.setActiveLibraryPath(path);
      setExpandLabelTemplates(Boolean(options?.expandLabelTemplates));
      setActiveView("library-settings");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleBackupLibrary(path: string) {
    if (archiveRunning) {
      return;
    }
    setError(null);
    try {
      const dest = await pickLibraryBackupSavePath(path);
      if (!dest) {
        return;
      }
      setArchiveRunning(true);
      setArchiveProgress({ current: 0, total: 0, relativePath: "" });
      await backupLibraryAtPath(path, dest);
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setArchiveRunning(false);
      setArchiveProgress(null);
      setArchiveCancelling(false);
    }
  }

  async function handleRestoreLibrary(zipPath: string, parentDir: string) {
    if (archiveRunning) {
      return;
    }
    setError(null);
    setArchiveRunning(true);
    setArchiveProgress({ current: 0, total: 0, relativePath: "" });
    try {
      const library = await restoreLibraryFromBackup(zipPath, parentDir);
      await session.openLibrary(library.paths.root);
      await refreshSettings();
      setActiveView("materials");
    } catch (err) {
      console.error(err);
      setError(err instanceof Error ? err.message : String(err));
      throw err;
    } finally {
      setArchiveRunning(false);
      setArchiveProgress(null);
      setArchiveCancelling(false);
    }
  }

  async function handleCancelArchive() {
    setArchiveCancelling(true);
    try {
      await cancelLibraryArchive();
    } catch (err) {
      console.error(err);
    }
  }

  const activeTableScopeKey = session.activeLibraryPath;
  const activeMaterialTableView =
    settings && activeTableScopeKey
      ? getMaterialTableView(settings, activeTableScopeKey)
      : undefined;

  function handleChangeTableColumns(columns: MaterialTableColumnV1[]) {
    if (!activeTableScopeKey) {
      return;
    }
    void mutateSettings((current) =>
      setMaterialTableViewColumns(current, activeTableScopeKey, columns),
    ).catch(() => undefined);
  }

  function handleChangeTableColumnWidths(columnWidths: Record<string, number>) {
    if (!activeTableScopeKey) {
      return;
    }
    void mutateSettings((current) =>
      setMaterialTableViewColumnWidths(
        current,
        activeTableScopeKey,
        Object.keys(columnWidths).length > 0 ? columnWidths : undefined,
      ),
    ).catch(() => undefined);
  }

  function handleResetTableColumns() {
    if (!activeTableScopeKey) {
      return;
    }
    void mutateSettings((current) =>
      resetMaterialTableViewColumnsAndWidths(current, activeTableScopeKey),
    ).catch(() => undefined);
  }

  function handleChangeTableSort(sort: MaterialTableSort) {
    if (!activeTableScopeKey) {
      return;
    }
    void mutateSettings((current) =>
      setMaterialTableViewSort(current, activeTableScopeKey, sort),
    ).catch(() => undefined);
  }

  function handleLibraryUpdated(updatedLibrary: OpenLibraryResult) {
    const previousLibrary = session.sessionLibraries.get(updatedLibrary.paths.root);
    session.updateLibraryInSession(updatedLibrary);

    void mutateSettings((current) =>
      reconcileSettingsAfterLibraryUpdate(current, previousLibrary, updatedLibrary),
    ).catch(() => undefined);
  }

  if (settingsLoading || bootstrapping) {
    return (
      <ThemeProvider theme={resolvedTheme}>
        <main className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600 dark:bg-slate-950 dark:text-slate-400">
          Loading library…
        </main>
      </ThemeProvider>
    );
  }

  if (!session.hasSession) {
    return (
      <ThemeProvider theme={resolvedTheme} onThemeChange={(theme) => void setTheme(theme)}>
        <WelcomeView
          busy={busy || archiveRunning}
          onOpenLibrary={handleOpenLibrary}
          onStartCreateLibrary={() => setShowCreateWizard(true)}
          onStartRestoreLibrary={() => setShowRestoreWizard(true)}
        />
        <CreateLibraryWizard
          open={showCreateWizard}
          busy={busy}
          onClose={() => setShowCreateWizard(false)}
          onCreate={async (parentDir, options) => {
            await handleCreateLibrary(parentDir, options);
            setShowCreateWizard(false);
          }}
        />
        <RestoreLibraryWizard
          open={showRestoreWizard}
          busy={archiveRunning}
          onClose={() => setShowRestoreWizard(false)}
          onRestore={handleRestoreLibrary}
        />
        <LibraryArchiveProgressDialog
          open={archiveRunning}
          progress={archiveProgress}
          cancelling={archiveCancelling}
          onCancel={() => void handleCancelArchive()}
        />
        {error || settingsError ? (
          <div className="fixed bottom-4 left-4 right-4 mx-auto max-w-lg">
            <ErrorBanner message={error ?? settingsError ?? ""} />
          </div>
        ) : null}
      </ThemeProvider>
    );
  }

  const activeLibrary =
    session.activeLibraryPath && session.activeLibraryPath !== "all"
      ? session.sessionLibraries.get(session.activeLibraryPath)
      : undefined;

  const settingsLibraryForMenu =
    activeLibrary ??
    (libraryPickerOptions.length === 1
      ? session.sessionLibraries.get(libraryPickerOptions[0]!.path)
      : undefined);

  return (
    <ThemeProvider theme={resolvedTheme}>
      {settings ? (
        <PrinterSettingsProvider settings={settings} onSettingsChange={updateSettings}>
          <AppShell
            activeView={activeView}
            onViewChange={(view) => {
              if (view !== "library-settings") {
                setExpandLabelTemplates(false);
              }
              setActiveView(view);
            }}
            libraries={libraryPickerOptions}
            activeLibraryPath={session.activeLibraryPath}
            onLibraryChange={(path) => void handleLibraryChange(path)}
            onOpenLibrarySettings={() => {
              const path =
                session.activeLibraryPath && session.activeLibraryPath !== "all"
                  ? session.activeLibraryPath
                  : libraryPickerOptions[0]?.path;
              if (path) {
                void handleOpenLibrarySettings(path);
              }
            }}
          >
            {activeView === "materials" ? (
              <MaterialsWorkspace
                sessionLibraries={session.sessionLibraries}
                activeLibraryPath={session.activeLibraryPath}
                materials={indexedMaterials}
                loading={materialsLoading}
                error={materialsError ?? error ?? settingsError}
                onRefreshLibrary={refreshLibraryMaterials}
                filterMaterials={filterMaterials}
                onEnsureLibrary={(path) => session.openLibrary(path)}
                onEditLabelTemplates={(path) => {
                  void handleOpenLibrarySettings(path, { expandLabelTemplates: true });
                }}
                onManagePrinters={() => setActiveView("settings")}
                installDefaultUnit={settings?.defaultUnit ?? "in"}
                tableView={activeMaterialTableView}
                onChangeTableColumns={handleChangeTableColumns}
                onChangeTableColumnWidths={handleChangeTableColumnWidths}
                onResetTableColumns={handleResetTableColumns}
                onChangeTableSort={handleChangeTableSort}
              />
            ) : null}

            {activeView === "jobs" ? (
              <JobsWorkspace
                sessionLibraries={session.sessionLibraries}
                activeLibraryPath={session.activeLibraryPath}
                error={error}
              />
            ) : null}

            {activeView === "settings" && settings ? (
              <SettingsView
                theme={settings.theme}
                resolvedTheme={resolvedTheme}
                checkForUpdates={settings.checkForUpdates}
                includeArchivedMaterialsInSearch={settings.includeArchivedMaterialsInSearch}
                defaultUnit={settings.defaultUnit}
                defaultLibraryOnLaunch={settings.defaultLibraryOnLaunch}
                recentLibraries={librariesForSettings}
                checkingForUpdates={updateCheck.checking}
                installingUpdate={updateCheck.installing}
                updateAvailable={Boolean(updateCheck.updateInfo)}
                canInstallInApp={updateCheck.canInstallInApp}
                updateError={updateCheck.error}
                hasCheckedForUpdates={updateCheck.hasChecked}
                removingLibrary={removingLibrary}
                onThemeChange={(theme) => void setTheme(theme)}
                onCheckForUpdatesChange={(value) => void updateSettings({ checkForUpdates: value })}
                onIncludeArchivedMaterialsInSearchChange={(value) =>
                  void updateSettings({ includeArchivedMaterialsInSearch: value })
                }
                onDefaultUnitChange={(value) => void updateSettings({ defaultUnit: value })}
                onDefaultLibraryChange={(value) =>
                  void updateSettings({ defaultLibraryOnLaunch: value })
                }
                onAddLibrary={() => void handleAddLibraryFromSettings()}
                onCreateLibrary={() => setShowCreateWizard(true)}
                onRestoreLibrary={() => setShowRestoreWizard(true)}
                onBackupLibrary={(path) => void handleBackupLibrary(path)}
                onRemoveLibrary={(path, deleteFolder) => handleRemoveLibrary(path, deleteFolder)}
                onOpenLibrarySettings={(path) => void handleOpenLibrarySettings(path)}
                onCheckForUpdatesNow={() => void updateCheck.checkNow()}
                onInstallUpdate={() => void updateCheck.installNow()}
              />
            ) : null}

            {activeView === "library-settings" && settingsLibraryForMenu ? (
              <LibrarySettingsView
                library={settingsLibraryForMenu}
                installDefaultUnit={settings?.defaultUnit ?? "in"}
                expandLabelTemplates={expandLabelTemplates}
                onOpenAdvancedSettings={() => setActiveView("library-advanced-settings")}
                onLibraryUpdated={handleLibraryUpdated}
                onRefreshLibrary={() => refreshLibraryMaterials(settingsLibraryForMenu.paths.root)}
                onBackupLibrary={() => void handleBackupLibrary(settingsLibraryForMenu.paths.root)}
              />
            ) : null}

            {activeView === "library-advanced-settings" && settingsLibraryForMenu ? (
              <AdvancedLibrarySettingsView
                library={settingsLibraryForMenu}
                onLibraryUpdated={handleLibraryUpdated}
              />
            ) : null}
          </AppShell>

          <CreateLibraryWizard
            open={showCreateWizard}
            busy={busy}
            onClose={() => setShowCreateWizard(false)}
            onCreate={async (parentDir, options) => {
              await handleCreateLibrary(parentDir, options);
              setShowCreateWizard(false);
            }}
          />
          <RestoreLibraryWizard
            open={showRestoreWizard}
            busy={archiveRunning}
            onClose={() => setShowRestoreWizard(false)}
            onRestore={handleRestoreLibrary}
          />
          <LibraryArchiveProgressDialog
            open={archiveRunning}
            progress={archiveProgress}
            cancelling={archiveCancelling}
            onCancel={() => void handleCancelArchive()}
          />

          {updateCheck.updateInfo && updateCheck.canInstallInApp && !updateCheck.dismissed ? (
            <UpdateAvailableDialog
              updateInfo={updateCheck.updateInfo}
              installing={updateCheck.installing}
              installState={updateCheck.installState}
              installError={updateCheck.error}
              onDismiss={updateCheck.dismiss}
              onInstall={() => void updateCheck.installNow()}
            />
          ) : null}
        </PrinterSettingsProvider>
      ) : null}
    </ThemeProvider>
  );
}

export default App;
