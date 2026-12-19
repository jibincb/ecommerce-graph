import { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Loader2,
  Sparkles,
  Upload,
} from "lucide-react";
import { loadSavedMapping, saveStoreMapping } from "../api/client";
import {
  autoMapColumns,
  CANONICAL_FIELDS,
  fillDownPreviewRows,
  getMissingRequiredFields,
  parseCsvPreview,
  PRESET_OPTIONS,
} from "../csvMapper";
import { arrayBufferToBase64, downloadTemplateCsv } from "../utils/format";

export default function CsvImportCard({
  apiUrl,
  apiKey,
  authToken,
  storeId,
  onStoreIngested,
}) {
  const [targetStore, setTargetStore] = useState(storeId || "");
  const [importMode, setImportMode] = useState("replace");
  const [preset, setPreset] = useState("auto");
  const [excludeNonMerchandise, setExcludeNonMerchandise] = useState(true);
  const [fileName, setFileName] = useState("");
  const [csvText, setCsvText] = useState("");
  const [columnMapping, setColumnMapping] = useState({});
  const [showMappingEditor, setShowMappingEditor] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ type: "", text: "" });

  const preview = useMemo(() => parseCsvPreview(csvText, 5), [csvText]);

  const applyDetectedMapping = (text, nextPreset, storeName) => {
    const parsed = parseCsvPreview(text, 5);
    if (!parsed) {
      setColumnMapping({});
      setShowMappingEditor(false);
      return;
    }
    const saved = nextPreset === "auto" ? loadSavedMapping(storeName) : null;
    const mapped = autoMapColumns(parsed.headers, nextPreset, saved, parsed.rows);
    setColumnMapping(mapped);
    setShowMappingEditor(getMissingRequiredFields(mapped).length > 0);
  };

  const loadSelectedFile = async (file) => {
    if (!file) return;
    setStatus({ type: "", text: "" });
    const isExcel = /\.(xlsx|xlsm)$/i.test(file.name);
    if (isExcel) {
      setBusy(true);
      try {
        const buffer = await file.arrayBuffer();
        const headers = { "Content-Type": "application/json" };
        if (apiKey) headers["X-API-Key"] = apiKey;
        if (authToken) headers.Authorization = `Bearer ${authToken}`;
        const res = await fetch(`${apiUrl}/ingest/parse-excel`, {
          method: "POST",
          headers,
          body: JSON.stringify({ file_base64: arrayBufferToBase64(buffer) }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
        setFileName(file.name);
        setCsvText(data.csv_text);
        applyDetectedMapping(data.csv_text, preset, targetStore);
      } catch (err) {
        setStatus({ type: "error", text: `Could not read Excel file: ${err.message}` });
      } finally {
        setBusy(false);
      }
      return;
    }

    const text = await file.text();
    setFileName(file.name);
    setCsvText(text);
    applyDetectedMapping(text, preset, targetStore);
  };

  const missingRequired = useMemo(() => {
    if (!preview) return [];
    return getMissingRequiredFields(columnMapping);
  }, [preview, columnMapping]);

  const matchedCount = useMemo(
    () => CANONICAL_FIELDS.filter((f) => Boolean(columnMapping[f.key])).length,
    [columnMapping]
  );

  const previewRows = useMemo(
    () => (preview ? fillDownPreviewRows(preview.rows, columnMapping) : []),
    [preview, columnMapping]
  );

  const readyToImport = Boolean(preview && preview.totalRows > 0 && missingRequired.length === 0);

  const handleIngest = async (event) => {
    event.preventDefault();
    if (!csvText.trim()) {
      setStatus({ type: "error", text: "Choose a CSV or Excel file first." });
      return;
    }
    if (!readyToImport) {
      setShowMappingEditor(true);
      setStatus({
        type: "error",
        text: `Match required columns before importing: ${missingRequired.join(", ")}`,
      });
      return;
    }

    setBusy(true);
    setStatus({ type: "", text: "" });
    try {
      const store = targetStore.trim() || storeId || "my-store";
      const headers = { "Content-Type": "application/json" };
      if (apiKey) headers["X-API-Key"] = apiKey;
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const res = await fetch(`${apiUrl}/ingest/csv`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          csv_text: csvText,
          store_id: store,
          mode: importMode,
          column_mapping: columnMapping,
          exclude_non_merchandise: excludeNonMerchandise,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || `Status ${res.status}`);
      saveStoreMapping(store, columnMapping);

      const notes = [];
      if (data.excluded_non_merchandise_rows) {
        notes.push(`${data.excluded_non_merchandise_rows} non-merchandise rows filtered`);
      }
      if (data.skipped_rows) {
        notes.push(`${data.skipped_rows} cancelled/blank rows skipped`);
      }
      if (data.subscription_rows_detected) {
        notes.push(`${data.subscription_rows_detected} subscription lines tagged`);
      }
      const notesSuffix = notes.length ? ` (${notes.join(", ")})` : "";
      const mergeInfo = data.merge || {};
      const actionNote =
        data.mode === "append"
          ? `Merged ${mergeInfo.added_rows ?? data.rows_ingested} new & ${mergeInfo.updated_rows ?? 0} updated order lines (${mergeInfo.total_rows ?? data.rows_ingested} total)`
          : `Imported ${data.rows_ingested} order rows`;

      setStatus({
        type: "ok",
        text: `${actionNote}${notesSuffix}: ${data.stats.products} products, ${data.stats.customers} customers, ${data.stats.repeat_transitions} repeat journeys.`,
      });
      onStoreIngested(data.store_id);
    } catch (err) {
      setStatus({ type: "error", text: `Import failed: ${err.message}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold">
            <FileSpreadsheet className="h-4 w-4 text-pine" />
            Upload store orders (CSV or Excel)
          </h2>
          <p className="mt-1 text-sm text-muted">
            Drop an order export from Shopify, WooCommerce, or any spreadsheet. Columns are matched automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadTemplateCsv}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-semibold hover:border-pine"
        >
          <Download className="h-3.5 w-3.5" />
          Download sample template
        </button>
      </div>

      <form onSubmit={handleIngest} className="mt-4 space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <label className="text-sm font-medium text-muted">
            Store workspace
            <input
              type="text"
              value={targetStore}
              onChange={(e) => setTargetStore(e.target.value)}
              placeholder={storeId || "my-store"}
              className="ml-2 w-40 rounded-lg border border-line bg-page px-3 py-1.5 text-sm font-medium text-ink"
            />
          </label>

          <label className="text-sm font-medium text-muted">
            Export format
            <select
              value={preset}
              onChange={(e) => {
                const nextPreset = e.target.value;
                setPreset(nextPreset);
                applyDetectedMapping(csvText, nextPreset, targetStore);
              }}
              className="ml-2 rounded-lg border border-line bg-page px-2.5 py-1.5 text-sm font-medium text-ink"
            >
              {PRESET_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            className="text-xs font-semibold text-pine hover:underline"
          >
            {pasteOpen ? "Hide text box" : "Or paste CSV text"}
          </button>
        </div>

        <div
          role="radiogroup"
          aria-label="Import mode"
          className="grid gap-2.5 sm:grid-cols-2"
        >
          {[
            [
              "replace",
              "Replace store data",
              "Clears existing orders in this workspace and analyzes this file fresh.",
            ],
            [
              "append",
              "Add new orders",
              "Keeps existing orders, removes duplicates, and updates repeat-buyer insights.",
            ],
          ].map(([modeVal, title, desc]) => {
            const active = importMode === modeVal;
            return (
              <button
                key={modeVal}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setImportMode(modeVal)}
                className={`rounded-xl border p-3 text-left ${
                  active ? "border-pine bg-mint/60" : "border-line bg-page hover:border-pine/50"
                }`}
              >
                <span className="block text-sm font-semibold text-ink">{title}</span>
                <span className="mt-0.5 block text-xs text-muted">{desc}</span>
              </button>
            );
          })}
        </div>

        <label
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            loadSelectedFile(e.dataTransfer.files?.[0]);
          }}
          className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-page px-4 py-6 text-center hover:border-pine"
        >
          <Upload className="h-6 w-6 text-pine" />
          <span className="mt-2 text-sm font-semibold">
            {fileName
              ? `Selected: ${fileName}`
              : "Click to choose a .csv or .xlsx file, or drag and drop it here"}
          </span>
          <span className="mt-1 text-xs text-muted">
            Auto-maps Shopify, WooCommerce, and custom spreadsheets (₹/$ prices, multi-item orders, and common dates)
          </span>
          <input
            type="file"
            accept=".csv,.xlsx,.xlsm,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => loadSelectedFile(e.target.files?.[0])}
            className="hidden"
          />
        </label>

        {pasteOpen && (
          <textarea
            rows={5}
            value={csvText}
            onChange={(e) => {
              const text = e.target.value;
              setFileName("");
              setCsvText(text);
              applyDetectedMapping(text, preset, targetStore);
            }}
            placeholder="Paste CSV rows here..."
            className="w-full rounded-xl border border-line bg-page p-3 font-mono text-xs"
          />
        )}

        {preview && (
          <div className="space-y-4 rounded-xl border border-line bg-page p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {preview.detectedPlatform && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-mint px-2.5 py-0.5 text-xs font-semibold text-pine-dark">
                    <Sparkles className="h-3 w-3" />
                    Detected: {preview.detectedPlatform.label}
                  </span>
                )}
                <span
                  className={`flex items-center gap-1.5 text-xs font-semibold ${
                    readyToImport ? "text-pine-dark" : "text-gold"
                  }`}
                >
                  {readyToImport ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      {preview.totalRows} rows ready ({matchedCount} columns auto-matched)
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      Match required columns: {missingRequired.join(", ")}
                    </>
                  )}
                </span>
              </div>

              <button
                type="button"
                onClick={() => setShowMappingEditor((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-pine hover:underline"
              >
                {showMappingEditor ? (
                  <>
                    Hide column mapping
                    <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    Review / edit column mapping
                    <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </div>

            {showMappingEditor && (
              <div className="grid gap-2.5 rounded-xl border border-line bg-white p-3.5 sm:grid-cols-3">
                {CANONICAL_FIELDS.map((field) => (
                  <label key={field.key} className="block text-xs">
                    <span className="font-semibold text-ink">
                      {field.label}
                      {field.required && <span className="text-gold"> *</span>}
                    </span>
                    <select
                      value={columnMapping[field.key] || ""}
                      onChange={(e) =>
                        setColumnMapping((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                      className="mt-1 block w-full rounded-lg border border-line bg-page px-2.5 py-1.5 text-xs font-medium text-ink"
                    >
                      <option value="">Not mapped</option>
                      {preview.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            )}

            {previewRows.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-line bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line bg-page text-muted">
                    <tr>
                      <th className="px-3 py-2">Order ID</th>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Date</th>
                      <th className="px-3 py-2">Product code</th>
                      <th className="px-3 py-2">Product</th>
                      <th className="px-3 py-2">Price</th>
                      <th className="px-3 py-2">Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {previewRows.map((row, idx) => (
                      <tr key={idx}>
                        <td className="px-3 py-1.5 font-medium">
                          {row[columnMapping.order_id] || "-"}
                        </td>
                        <td className="px-3 py-1.5 text-muted">
                          {row.__customer || "-"}
                          {row.__customerInherited && (
                            <span className="ml-1 text-[10px] text-pine">(same order)</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">
                          {row.__date || "-"}
                        </td>
                        <td className="px-3 py-1.5 font-mono">
                          {row[columnMapping.sku] || "(auto)"}
                        </td>
                        <td className="px-3 py-1.5">
                          {row[columnMapping.product_name] || row[columnMapping.sku] || "-"}
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">
                          {row[columnMapping.price] || "-"}
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">
                          {row[columnMapping.qty] || "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <label className="flex items-center gap-2 text-xs font-medium text-ink">
          <input
            type="checkbox"
            checked={excludeNonMerchandise}
            onChange={(e) => setExcludeNonMerchandise(e.target.checked)}
            className="h-4 w-4 accent-pine"
          />
          Exclude ₹0 freebies, gift cards &amp; shipping protection (recommended)
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={busy || !readyToImport}
            className="inline-flex items-center gap-2 rounded-lg bg-pine px-4 py-2 text-sm font-semibold text-white hover:bg-pine-dark disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
            {busy
              ? "Analyzing orders..."
              : importMode === "append"
                ? "Add orders & update insights"
                : "Analyze store orders"}
          </button>
        </div>

        {status.text && (
          <p
            className={`text-sm font-medium ${
              status.type === "error" ? "text-red-700" : "text-pine-dark"
            }`}
          >
            {status.text}
          </p>
        )}
      </form>
    </section>
  );
}
