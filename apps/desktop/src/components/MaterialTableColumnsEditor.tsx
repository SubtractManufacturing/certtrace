import type { OpenLibraryResult } from "@certtrace/library-engine";
import { type MaterialTableColumnV1, materialTableColumnIdentity } from "@certtrace/types";
import { Button } from "@certtrace/ui";
import { useEffect, useMemo, useState } from "react";
import { updateLibraryFieldSchema } from "../lib/library-client";
import {
  defaultMaterialColumns,
  ensureIdColumnPinned,
  toPersistedMaterialColumns,
} from "../lib/material-columns";
import { ErrorBanner } from "./ErrorBanner";
import { MaterialColumnsList } from "./MaterialColumnsPopover";

export interface MaterialTableColumnsEditorProps {
  library: OpenLibraryResult;
  onLibraryUpdated: (library: OpenLibraryResult) => void;
  onRefreshLibrary: () => Promise<void>;
}

function sameColumnIds(
  a: readonly MaterialTableColumnV1[],
  b: readonly MaterialTableColumnV1[],
): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every(
    (column, index) =>
      materialTableColumnIdentity(column) === materialTableColumnIdentity(b[index]!),
  );
}

export function MaterialTableColumnsEditor({
  library,
  onLibraryUpdated,
  onRefreshLibrary,
}: MaterialTableColumnsEditorProps) {
  const defaultColumns = useMemo(
    () => toPersistedMaterialColumns(defaultMaterialColumns(library.fieldSchema)),
    [library.fieldSchema],
  );

  const savedColumns = useMemo(
    () =>
      ensureIdColumnPinned(
        library.fieldSchema.tableColumns ? library.fieldSchema.tableColumns : defaultColumns,
      ),
    [library.fieldSchema.tableColumns, defaultColumns],
  );

  const [draftColumns, setDraftColumns] = useState<MaterialTableColumnV1[]>(savedColumns);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    setDraftColumns(savedColumns);
  }, [savedColumns]);

  const normalizedDraft = useMemo(() => ensureIdColumnPinned(draftColumns), [draftColumns]);
  const dirty = !sameColumnIds(savedColumns, normalizedDraft);
  const isDefault = sameColumnIds(defaultColumns, normalizedDraft);

  async function saveColumns() {
    setSaving(true);
    setError(null);
    try {
      const nextSchema = { ...library.fieldSchema, tableColumns: normalizedDraft };
      const updated = await updateLibraryFieldSchema(library, nextSchema);
      onLibraryUpdated(updated);
      await onRefreshLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        Choose which columns appear in the materials table for this library and drag to set their
        default order.
      </p>

      <div className="rounded-md border border-slate-200 p-2 dark:border-slate-700">
        <MaterialColumnsList
          schema={library.fieldSchema}
          columns={normalizedDraft}
          onChangeColumns={(next) => setDraftColumns(ensureIdColumnPinned(next))}
          onAnnounce={setAnnouncement}
        />
      </div>

      {error ? <ErrorBanner message={error} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          disabled={saving || normalizedDraft.length === 0 || !dirty}
          onClick={() => void saveColumns()}
        >
          Save columns
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={saving || isDefault}
          onClick={() => {
            setDraftColumns(defaultColumns);
            setAnnouncement("Columns reset to default");
          }}
        >
          Reset to default
        </Button>
      </div>

      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
    </div>
  );
}
