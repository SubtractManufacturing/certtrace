import {
  type CreateMaterialInput,
  filterMaterialsByArchiveState,
  filterMaterialsBySchema,
  type MaterialFilterValues,
  type OpenLibraryResult,
} from "@certtrace/library-engine";
import {
  defaultFieldSchemaV1,
  type MaterialMetadataV1,
  type MaterialTableColumnV1,
  type MaterialTableViewV1,
  resolveSizeUnit,
  type SizeUnit,
} from "@certtrace/types";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  SearchInput,
} from "@certtrace/ui";
import { ListFilter, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ActiveLibraryPath } from "../hooks/useLibrarySession";
import type { IndexedMaterial } from "../hooks/useSearchIndex";
import {
  addLibraryFieldOption,
  addMaterial,
  fetchMaterialAttachments,
  openLibraryAtPath,
} from "../lib/library-client";
import {
  buildDisplayedMaterialColumns,
  ensureIdColumnPinned,
  toPersistedMaterialColumns,
} from "../lib/material-columns";
import { type MaterialTableSort, reconcileMaterialSort } from "../lib/material-sort";
import { ErrorBanner } from "./ErrorBanner";
import { LabelPreviewDialog } from "./LabelPreviewDialog";
import { MaterialColumnsPopover } from "./MaterialColumnsPopover";
import { MaterialDetailPanel } from "./MaterialDetailPanel";
import { MaterialFiltersFlyout } from "./MaterialFiltersFlyout";
import { emptyMaterialFilters } from "./MaterialFiltersPanel";
import {
  type MaterialFormValues,
  MaterialSchemaForm,
  validateMaterialValues,
} from "./MaterialSchemaForm";
import { MaterialTable, materialSelectionKey } from "./MaterialTable";

interface MaterialsWorkspaceProps {
  sessionLibraries: Map<string, OpenLibraryResult>;
  activeLibraryPath: ActiveLibraryPath;
  materials: IndexedMaterial[];
  loading?: boolean;
  error?: string | null;
  onRefreshLibrary: (path: string) => Promise<void>;
  filterMaterials: (query: string) => IndexedMaterial[];
  onEnsureLibrary?: (path: string) => Promise<OpenLibraryResult | undefined>;
  onEditLabelTemplates?: (libraryPath: string) => void;
  onManagePrinters?: () => void;
  installDefaultUnit?: SizeUnit;
  tableView?: MaterialTableViewV1;
  onChangeTableColumns?: (columns: MaterialTableColumnV1[]) => void;
  onChangeTableColumnWidths?: (columnWidths: Record<string, number>) => void;
  onResetTableColumns?: () => void;
  onChangeTableSort?: (sort: MaterialTableSort) => void;
}

const emptyFormValues: MaterialFormValues = { fields: {}, identifiers: {} };
const EMPTY_COLUMN_WIDTHS: Readonly<Record<string, number>> = {};

export function MaterialsWorkspace({
  sessionLibraries,
  activeLibraryPath,
  materials,
  loading = false,
  error = null,
  onRefreshLibrary,
  filterMaterials,
  onEnsureLibrary,
  onEditLabelTemplates,
  onManagePrinters,
  installDefaultUnit = "in",
  tableView,
  onChangeTableColumns,
  onChangeTableColumnWidths,
  onResetTableColumns,
  onChangeTableSort,
}: MaterialsWorkspaceProps) {
  const [query, setQuery] = useState("");
  const [selectedMaterial, setSelectedMaterial] = useState<IndexedMaterial | null>(null);
  const [panelLibrary, setPanelLibrary] = useState<OpenLibraryResult | null>(null);
  const [attachmentCounts, setAttachmentCounts] = useState<Map<string, number>>(new Map());
  const [addOpen, setAddOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [formValues, setFormValues] = useState<MaterialFormValues>(emptyFormValues);
  const [labelPreviewMaterial, setLabelPreviewMaterial] = useState<MaterialMetadataV1 | null>(null);
  const [schemaFilters, setSchemaFilters] = useState<MaterialFilterValues>(emptyMaterialFilters);
  const [draftFilters, setDraftFilters] = useState<MaterialFilterValues>(emptyMaterialFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [draftShowArchived, setDraftShowArchived] = useState(false);
  const [localTableView, setLocalTableView] = useState<{
    scopeKey: ActiveLibraryPath;
    columns?: MaterialTableColumnV1[];
    columnWidths?: Record<string, number>;
    sort: MaterialTableSort;
  }>({ scopeKey: activeLibraryPath, sort: null });
  const prevTableViewRef = useRef<MaterialTableViewV1 | undefined>(tableView);
  const searchInputId = "materials-search-input";

  const showLibraryColumn = activeLibraryPath === "all";

  const activeSingleLibrary =
    activeLibraryPath && activeLibraryPath !== "all"
      ? (sessionLibraries.get(activeLibraryPath) ?? null)
      : null;
  const resolvedDefaultUnit = activeSingleLibrary
    ? resolveSizeUnit(activeSingleLibrary.config.defaultUnit, installDefaultUnit)
    : installDefaultUnit;

  const searchedMaterials = useMemo(() => filterMaterials(query), [filterMaterials, query]);
  const filteredMaterials = useMemo(() => {
    // Text search already applies Settings → include archived; don't hide those hits
    // behind the default Active browse filter. Archived checkbox applies when browsing.
    const byArchive = query.trim()
      ? searchedMaterials
      : filterMaterialsByArchiveState(searchedMaterials, showArchived ? "archived" : "active");
    return activeSingleLibrary
      ? filterMaterialsBySchema(byArchive, activeSingleLibrary.fieldSchema, schemaFilters)
      : byArchive;
  }, [activeSingleLibrary, query, schemaFilters, searchedMaterials, showArchived]);

  const listSchema = activeSingleLibrary?.fieldSchema ?? defaultFieldSchemaV1;

  const activeColumnsOverride =
    tableView !== undefined
      ? tableView.columns
      : localTableView.scopeKey === activeLibraryPath
        ? localTableView.columns
        : undefined;

  const activeColumnWidths =
    tableView !== undefined
      ? tableView.columnWidths
      : localTableView.scopeKey === activeLibraryPath
        ? localTableView.columnWidths
        : undefined;

  const effectiveColumnWidths = activeColumnWidths ?? EMPTY_COLUMN_WIDTHS;

  const activeSort: MaterialTableSort =
    tableView !== undefined
      ? (tableView.sort ?? null)
      : localTableView.scopeKey === activeLibraryPath
        ? localTableView.sort
        : null;

  const displayedColumns = useMemo(
    () =>
      buildDisplayedMaterialColumns(listSchema, {
        overrideColumns: activeColumnsOverride,
        showLibraryColumn,
      }),
    [activeColumnsOverride, listSchema, showLibraryColumn],
  );

  const persistedColumns = useMemo(
    () => toPersistedMaterialColumns(displayedColumns),
    [displayedColumns],
  );

  const isColumnsCustomized =
    Boolean(activeColumnsOverride) || Object.keys(effectiveColumnWidths).length > 0;

  const reconciledSort = useMemo(
    () => reconcileMaterialSort(activeSort, displayedColumns),
    [activeSort, displayedColumns],
  );

  useEffect(() => {
    if (tableView === undefined && prevTableViewRef.current !== undefined) {
      setLocalTableView({ scopeKey: activeLibraryPath, sort: null });
    }
    prevTableViewRef.current = tableView;
  }, [activeLibraryPath, tableView]);

  const searchPlaceholder =
    activeLibraryPath === "all"
      ? "Search all libraries…"
      : `Search ${sessionLibraries.get(activeLibraryPath ?? "")?.config.name ?? "library"}…`;

  const activeLibrary = panelLibrary;

  useEffect(() => {
    if (!selectedMaterial) {
      setPanelLibrary(null);
      return;
    }

    const inSession = sessionLibraries.get(selectedMaterial.libraryPath);
    if (inSession) {
      setPanelLibrary(inSession);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const library = onEnsureLibrary
          ? await onEnsureLibrary(selectedMaterial.libraryPath)
          : await openLibraryAtPath(selectedMaterial.libraryPath);
        if (!cancelled && library) {
          setPanelLibrary(library);
        }
      } catch (err) {
        if (!cancelled) {
          setLocalError(err instanceof Error ? err.message : String(err));
          setSelectedMaterial(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [onEnsureLibrary, selectedMaterial, sessionLibraries]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: changing library scope must clear its filters
  useEffect(() => {
    setSchemaFilters(emptyMaterialFilters);
    setShowArchived(false);
    setDraftShowArchived(false);
  }, [activeLibraryPath]);

  const libraryMaterials = useMemo(
    () =>
      activeLibraryPath && activeLibraryPath !== "all"
        ? materials.filter((entry) => entry.libraryPath === activeLibraryPath)
        : [],
    [activeLibraryPath, materials],
  );

  const loadAttachmentCounts = useCallback(async () => {
    const counts = new Map<string, number>();
    await Promise.all(
      materials.map(async (entry) => {
        const library = sessionLibraries.get(entry.libraryPath);
        if (!library) {
          return;
        }
        const attachments = await fetchMaterialAttachments(library, entry.id);
        counts.set(`${entry.libraryPath}:${entry.id}`, attachments.length);
      }),
    );
    setAttachmentCounts(counts);
  }, [materials, sessionLibraries]);

  useEffect(() => {
    void loadAttachmentCounts();
  }, [loadAttachmentCounts]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isTyping =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.isContentEditable;

      if (
        (event.key === "/" && !isTyping) ||
        ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")
      ) {
        event.preventDefault();
        document.getElementById(searchInputId)?.focus();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function resetAddForm() {
    setFormValues(emptyFormValues);
  }

  async function handleAddMaterial(options?: { openLabelPreview?: boolean }) {
    if (!activeLibraryPath || activeLibraryPath === "all") {
      setLocalError("Select a single library before adding materials.");
      return;
    }
    const library = sessionLibraries.get(activeLibraryPath);
    if (!library) {
      return;
    }

    const validationErrors = validateMaterialValues(
      library.fieldSchema,
      formValues.fields,
      formValues.identifiers,
    );
    if (validationErrors.length > 0) {
      setLocalError(validationErrors.join(". "));
      return;
    }

    setSubmitting(true);
    setLocalError(null);
    try {
      const input: CreateMaterialInput = {
        fields: formValues.fields,
        identifiers: formValues.identifiers,
        sizeUnit: formValues.sizeUnit,
      };
      const created = await addMaterial(library, input);
      await onRefreshLibrary(activeLibraryPath);
      setAddOpen(false);
      resetAddForm();
      if (options?.openLabelPreview) {
        setLabelPreviewMaterial(created);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  function handleChangeColumns(nextColumns: MaterialTableColumnV1[]) {
    const normalized = ensureIdColumnPinned(nextColumns);
    const nextDisplayed = buildDisplayedMaterialColumns(listSchema, {
      overrideColumns: normalized,
      showLibraryColumn,
    });
    const sortOrphaned =
      activeSort !== null && reconcileMaterialSort(activeSort, nextDisplayed) === null;

    setLocalTableView((current) => ({
      scopeKey: activeLibraryPath,
      columns: normalized,
      columnWidths: current.scopeKey === activeLibraryPath ? current.columnWidths : undefined,
      sort: sortOrphaned ? null : current.scopeKey === activeLibraryPath ? current.sort : null,
    }));
    onChangeTableColumns?.(normalized);
    if (sortOrphaned) {
      onChangeTableSort?.(null);
    }
  }

  function handleColumnWidthsChange(nextWidths: Record<string, number>) {
    const normalized = Object.keys(nextWidths).length > 0 ? nextWidths : undefined;
    setLocalTableView((current) => ({
      scopeKey: activeLibraryPath,
      columns: current.scopeKey === activeLibraryPath ? current.columns : undefined,
      columnWidths: normalized,
      sort: current.scopeKey === activeLibraryPath ? current.sort : null,
    }));
    onChangeTableColumnWidths?.(nextWidths);
  }

  function handleResetColumns() {
    const defaultDisplayed = buildDisplayedMaterialColumns(listSchema, {
      showLibraryColumn,
    });
    const sortOrphaned =
      activeSort !== null && reconcileMaterialSort(activeSort, defaultDisplayed) === null;

    setLocalTableView((current) => ({
      scopeKey: activeLibraryPath,
      columns: undefined,
      columnWidths: undefined,
      sort: sortOrphaned ? null : current.scopeKey === activeLibraryPath ? current.sort : null,
    }));
    onResetTableColumns?.();
    if (sortOrphaned) {
      onChangeTableSort?.(null);
    }
  }

  function handleSortChange(nextSort: MaterialTableSort) {
    setLocalTableView((current) => ({
      scopeKey: activeLibraryPath,
      columns: current.scopeKey === activeLibraryPath ? current.columns : undefined,
      columnWidths: current.scopeKey === activeLibraryPath ? current.columnWidths : undefined,
      sort: nextSort,
    }));
    onChangeTableSort?.(nextSort);
  }

  function openFilters() {
    setDraftFilters(schemaFilters);
    setDraftShowArchived(showArchived);
    setFiltersOpen(true);
  }

  function applyFilters() {
    setSchemaFilters(draftFilters);
    setShowArchived(draftShowArchived);
    setFiltersOpen(false);
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 border-b border-slate-200 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3">
            <SearchInput
              id={searchInputId}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={searchPlaceholder}
              className="min-w-[16rem]"
            />
            {activeSingleLibrary ? (
              <Button
                type="button"
                variant="outline"
                className="shrink-0"
                aria-label="Open filters"
                onClick={() => openFilters()}
              >
                <ListFilter className="mr-2 h-4 w-4" />
                Filters
              </Button>
            ) : null}
            <MaterialColumnsPopover
              schema={listSchema}
              columns={persistedColumns}
              isCustomized={isColumnsCustomized}
              onChangeColumns={handleChangeColumns}
              onResetColumns={handleResetColumns}
            />
            <Button
              type="button"
              className="shrink-0"
              disabled={activeLibraryPath === "all" || !activeLibraryPath}
              onClick={() => setAddOpen(true)}
            >
              <Plus className="mr-2 h-4 w-4" />
              Add material
            </Button>
          </div>
        </header>

        <div className="flex-1 overflow-auto p-6">
          {loading ? (
            <p className="text-sm text-slate-500">Loading materials…</p>
          ) : filteredMaterials.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center dark:border-slate-700">
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {materials.length === 0
                  ? "No materials yet. Add your first material or open another library."
                  : "No materials match your search or filters."}
              </p>
            </div>
          ) : (
            <MaterialTable
              materials={filteredMaterials}
              schema={listSchema}
              columns={displayedColumns}
              columnWidths={effectiveColumnWidths}
              onColumnWidthsChange={handleColumnWidthsChange}
              sort={reconciledSort}
              onSortChange={handleSortChange}
              onReorderColumns={handleChangeColumns}
              resolveSchema={(libraryPath) =>
                sessionLibraries.get(libraryPath)?.fieldSchema ?? defaultFieldSchemaV1
              }
              showLibraryColumn={showLibraryColumn}
              attachmentCounts={attachmentCounts}
              selectedMaterialKey={selectedMaterial ? materialSelectionKey(selectedMaterial) : null}
              onSelectMaterial={setSelectedMaterial}
            />
          )}

          {error || localError ? (
            <div className="mt-4">
              <ErrorBanner message={error ?? localError ?? ""} />
            </div>
          ) : null}
        </div>
      </div>

      {selectedMaterial && activeLibrary ? (
        <MaterialDetailPanel
          library={activeLibrary}
          material={selectedMaterial}
          resolvedDefaultUnit={resolveSizeUnit(
            activeLibrary.config.defaultUnit,
            installDefaultUnit,
          )}
          open={Boolean(selectedMaterial)}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedMaterial(null);
            }
          }}
          onMaterialUpdated={async (updated) => {
            await onRefreshLibrary(selectedMaterial.libraryPath);
            setSelectedMaterial((current) =>
              current ? { ...current, ...updated, libraryPath: current.libraryPath } : null,
            );
          }}
          onEditLabelTemplates={() => {
            setSelectedMaterial(null);
            onEditLabelTemplates?.(selectedMaterial.libraryPath);
          }}
          onManagePrinters={onManagePrinters}
          onMaterialDeleted={async () => {
            const libraryPath = selectedMaterial.libraryPath;
            await onRefreshLibrary(libraryPath);
            setSelectedMaterial(null);
          }}
        />
      ) : null}

      {activeSingleLibrary ? (
        <MaterialFiltersFlyout
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          schema={activeSingleLibrary.fieldSchema}
          materials={libraryMaterials}
          values={draftFilters}
          onChange={setDraftFilters}
          showArchived={draftShowArchived}
          onShowArchivedChange={setDraftShowArchived}
          onApply={applyFilters}
        />
      ) : null}

      <Dialog
        open={addOpen}
        onOpenChange={(open) => {
          setAddOpen(open);
          if (!open) {
            resetAddForm();
            setLocalError(null);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add material</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {activeSingleLibrary ? (
              <MaterialSchemaForm
                schema={activeSingleLibrary.fieldSchema}
                values={formValues}
                onChange={setFormValues}
                onAddOption={(input) => addLibraryFieldOption(activeSingleLibrary, input)}
                resolvedDefaultUnit={resolvedDefaultUnit}
                idPrefix="add-material"
              />
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={submitting} onClick={() => void handleAddMaterial()}>
              Add material
            </Button>
            <Button
              type="button"
              disabled={submitting}
              onClick={() => void handleAddMaterial({ openLabelPreview: true })}
            >
              Print and Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {activeSingleLibrary && labelPreviewMaterial ? (
        <LabelPreviewDialog
          library={activeSingleLibrary}
          material={labelPreviewMaterial}
          open
          onOpenChange={(open) => {
            if (!open) {
              setLabelPreviewMaterial(null);
            }
          }}
          onEditTemplates={() => {
            setLabelPreviewMaterial(null);
            onEditLabelTemplates?.(activeSingleLibrary.paths.root);
          }}
          onManagePrinters={onManagePrinters}
        />
      ) : null}
    </div>
  );
}
