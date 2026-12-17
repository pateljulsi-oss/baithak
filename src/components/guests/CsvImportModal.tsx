import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Upload,
  XCircle,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Guest, SeatingTable } from '../../types/baithak';
import {
  buildSampleGuestsCsv,
  CsvImportPreview,
  validateAndPreviewGuestCsv,
} from '../../utils/csvGuestImport';

interface CsvImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingGuests: Guest[];
  venueTables: SeatingTable[];
  onConfirmImport: (guests: Omit<Guest, 'id'>[], fileName: string) => void;
}

export const CsvImportModal: React.FC<CsvImportModalProps> = ({
  isOpen,
  onClose,
  existingGuests,
  venueTables,
  onConfirmImport,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<CsvImportPreview | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [filterTab, setFilterTab] = useState<'all' | 'valid' | 'duplicate' | 'invalid'>('all');

  const resetState = () => {
    setPreview(null);
    setFilterTab('all');
    setSkipDuplicates(true);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const processFile = async (file: File) => {
    const text = await file.text();
    const parsed = validateAndPreviewGuestCsv(text, file.name, existingGuests, venueTables);
    setPreview(parsed);
    if (parsed.invalidRows.length > 0 && parsed.validRows.length === 0) {
      setFilterTab('invalid');
    } else {
      setFilterTab('all');
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDownloadSample = () => {
    const csv = buildSampleGuestsCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'baithak-guest-import-template.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const rowsToDisplay = useMemo(() => {
    if (!preview) return [];
    if (filterTab === 'all') return preview.rows;
    return preview.rows.filter((r) => r.status === filterTab);
  }, [preview, filterTab]);

  const rowsReadyToImport = useMemo(() => {
    if (!preview) return [];
    const base = skipDuplicates
      ? preview.validRows
      : [...preview.validRows, ...preview.duplicateRows];
    return base
      .map((r) => r.guestPayload)
      .filter((g): g is Omit<Guest, 'id'> => Boolean(g));
  }, [preview, skipDuplicates]);

  const handleConfirm = () => {
    if (!preview || rowsReadyToImport.length === 0) return;
    onConfirmImport(rowsReadyToImport, preview.fileName);
    resetState();
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Import Guests from CSV"
      subtitle="Upload a guest spreadsheet to preview fields, detect duplicates, and catch validation issues before saving."
      maxWidthClass="max-w-4xl"
    >
      <div className="space-y-5">
        {/* Upload / Template Controls */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-xl border border-dashed p-5 transition-colors ${
            isDragging
              ? 'border-[#B68A50] bg-[#F7F3EA]'
              : 'border-[#D9C5A5] bg-[#F7F3EA]/45'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] p-2.5 text-[#B68A50]">
                <FileSpreadsheet className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-medium text-[#302C27]">
                  {preview ? `Loaded: ${preview.fileName}` : 'Choose or drop a .csv guest file'}
                </p>
                <p className="mt-0.5 text-xs text-[#8D7B68]">
                  Required columns: <span className="font-medium text-[#302C27]">Full Name</span> and{' '}
                  <span className="font-medium text-[#302C27]">Category</span>. Optional: Family
                  Group, Age Group, RSVP, Dietary, Accessibility, Preference, Assigned Table.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleDownloadSample}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-[#8D7B68]" />
                <span>Sample CSV</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#35463D] px-3.5 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#2A3830] whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{preview ? 'Choose Another File' : 'Upload CSV'}</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="hidden"
                aria-label="Upload CSV guest file"
              />
            </div>
          </div>
        </div>

        {/* Fatal CSV error */}
        {preview?.fatalError && (
          <div className="rounded-xl border border-[#A93B32]/40 bg-[#A93B32]/8 p-4 flex items-start gap-3">
            <XCircle className="h-5 w-5 text-[#A93B32] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#A93B32]">Unable to parse guest CSV</p>
              <p className="mt-0.5 text-xs text-[#302C27]">{preview.fatalError}</p>
            </div>
          </div>
        )}

        {/* Summary & Preview Table */}
        {preview && !preview.fatalError && (
          <>
            {/* Counts Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] p-3">
                <p className="text-[11px] text-[#8D7B68]">Parsed Rows</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#302C27] tabular-nums">
                  {preview.totalRows}
                </p>
              </div>
              <div className="rounded-lg border border-[#2E6B4E]/35 bg-[#FFFDF8] p-3">
                <p className="text-[11px] text-[#2E6B4E]">Valid New Guests</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#2E6B4E] tabular-nums">
                  {preview.validRows.length}
                </p>
              </div>
              <div className="rounded-lg border border-[#B4691E]/35 bg-[#FFFDF8] p-3">
                <p className="text-[11px] text-[#B4691E]">Duplicates Detected</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#B4691E] tabular-nums">
                  {preview.duplicateRows.length}
                </p>
              </div>
              <div className="rounded-lg border border-[#A93B32]/35 bg-[#FFFDF8] p-3">
                <p className="text-[11px] text-[#A93B32]">Invalid Rows</p>
                <p className="mt-1 font-mono text-xl font-semibold text-[#A93B32] tabular-nums">
                  {preview.invalidRows.length}
                </p>
              </div>
            </div>

            {/* Filter Tabs + Duplicate Handling */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#D9C5A5]/60 pb-3">
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    { id: 'all', label: `All (${preview.rows.length})` },
                    { id: 'valid', label: `Valid (${preview.validRows.length})` },
                    { id: 'duplicate', label: `Duplicates (${preview.duplicateRows.length})` },
                    { id: 'invalid', label: `Invalid (${preview.invalidRows.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilterTab(tab.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      filterTab === tab.id
                        ? 'bg-[#35463D] text-[#FFFDF8]'
                        : 'text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {preview.duplicateRows.length > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-[#302C27] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="h-4 w-4 accent-[#35463D]"
                  />
                  <span>Skip duplicate entries ({preview.duplicateRows.length})</span>
                </label>
              )}
            </div>

            {/* Preview Table */}
            <div className="max-h-[300px] overflow-auto rounded-xl border border-[#D9C5A5] bg-[#FFFDF8]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#F7F3EA] text-[#8D7B68] border-b border-[#D9C5A5]">
                  <tr>
                    <th className="py-2.5 pl-4 pr-3 font-medium">Row</th>
                    <th className="py-2.5 px-3 font-medium">Guest & Household</th>
                    <th className="py-2.5 px-3 font-medium">Category & RSVP</th>
                    <th className="py-2.5 px-3 font-medium">Access / Dietary</th>
                    <th className="py-2.5 pl-3 pr-4 font-medium">Validation Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D9C5A5]/45">
                  {rowsToDisplay.map((row) => (
                    <tr
                      key={row.rowNumber}
                      className={
                        row.status === 'invalid'
                          ? 'bg-[#A93B32]/4'
                          : row.status === 'duplicate'
                          ? 'bg-[#B4691E]/4'
                          : ''
                      }
                    >
                      <td className="py-2.5 pl-4 pr-3 font-mono text-[#8D7B68] tabular-nums align-top">
                        #{row.rowNumber}
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <p className="font-medium text-[#302C27]">{row.rawName}</p>
                        {row.guestPayload && (
                          <p className="text-[11px] text-[#8D7B68]">
                            {row.guestPayload.familyGroup}
                            {row.assignedTableLabel ? ` · ${row.assignedTableLabel}` : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-top text-[#302C27]">
                        {row.guestPayload ? (
                          <>
                            <p>{row.guestPayload.category}</p>
                            <p className="text-[11px] text-[#8D7B68]">
                              {row.guestPayload.rsvpStatus}
                            </p>
                          </>
                        ) : (
                          <span className="text-[#8D7B68]">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-top text-[#8D7B68]">
                        {row.guestPayload ? (
                          <>
                            <p className="text-[#302C27]">{row.guestPayload.dietary}</p>
                            <p className="text-[11px]">{row.guestPayload.accessibility}</p>
                          </>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 align-top">
                        {row.status === 'valid' && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#2E6B4E]">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            <span>Ready to import</span>
                          </span>
                        )}
                        {row.status === 'duplicate' && (
                          <div className="text-[#B4691E] space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-medium">
                              <Copy className="h-3.5 w-3.5 shrink-0" />
                              <span>Duplicate</span>
                            </span>
                            <p className="text-[11px] text-[#8D7B68]">{row.duplicateReason}</p>
                          </div>
                        )}
                        {row.status === 'invalid' && (
                          <div className="text-[#A93B32] space-y-0.5">
                            <span className="inline-flex items-center gap-1 font-medium">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                              <span>Invalid row</span>
                            </span>
                            {row.errors.map((err, i) => (
                              <p key={i} className="text-[11px] leading-snug">
                                {err}
                              </p>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#D9C5A5]/60">
          <p className="text-xs text-[#8D7B68] tabular-nums">
            {preview && !preview.fatalError
              ? `${rowsReadyToImport.length} guest(s) selected for import (${preview.invalidRows.length} invalid row(s) excluded).`
              : 'Upload a CSV file to validate and preview before importing.'}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleClose}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!preview || Boolean(preview.fatalError) || rowsReadyToImport.length === 0}
              onClick={handleConfirm}
              className="rounded-lg bg-[#B68A50] px-5 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#9C733E] disabled:opacity-50"
            >
              Confirm Import ({rowsReadyToImport.length})
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
