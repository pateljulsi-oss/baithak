import React, { useState } from 'react';
import { Copy, Download, FileJson, Printer, Share2 } from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';

export const ShareExportPage: React.FC = () => {
  const { activeWedding, evaluation, pushToast } = useBaithak();
  const [includeDietary, setIncludeDietary] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);

  const areasMap = new Map(activeWedding.venue.areas.map((a) => [a.id, a]));
  const slug =
    activeWedding.coupleNames
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'celebration';

  const handlePrint = () => {
    window.print();
  };

  const handleExportSeatingCsv = () => {
    const headers = ['Area', 'Table', 'Zone Proximity', 'Guest Name', 'Family Group', 'Category', 'Dietary', 'Accessibility'];
    const rows: string[][] = [];

    for (const table of activeWedding.venue.tables) {
      const area = areasMap.get(table.areaId);
      const seated = evaluation.activeGuests.filter((g) => g.assignedTableId === table.id);
      if (seated.length === 0) {
        rows.push([area?.name ?? '', table.name, table.proximity, '(Empty Seat)', '', '', '', '']);
      } else {
        for (const g of seated) {
          rows.push([
            area?.name ?? '',
            table.name,
            table.proximity,
            g.fullName,
            g.familyGroup,
            g.category,
            g.dietary,
            g.accessibility,
          ]);
        }
      }
    }

    if (evaluation.unassignedGuests.length > 0) {
      for (const g of evaluation.unassignedGuests) {
        rows.push([
          'Unassigned',
          'Awaiting Seat',
          '',
          g.fullName,
          g.familyGroup,
          g.category,
          g.dietary,
          g.accessibility,
        ]);
      }
    }

    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-seating-plan.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast({
      type: 'success',
      title: 'Seating plan CSV downloaded',
      description: `Exported ${activeWedding.venue.tables.length} tables.`,
    });
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(activeWedding, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-baithak-backup.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast({
      type: 'success',
      title: 'Celebration backup exported',
      description: 'Saved complete venue, guest, rule, and table data as JSON.',
    });
  };

  const buildPlainTextSummary = (): string => {
    const lines: string[] = [
      `BAITHAK — Seating Plan`,
      `${activeWedding.coupleNames} · ${activeWedding.eventTitle}`,
      `${activeWedding.eventDate} · ${activeWedding.venue.name}, ${activeWedding.city}`,
      '',
    ];
    for (const table of activeWedding.venue.tables) {
      const seated = evaluation.activeGuests.filter((g) => g.assignedTableId === table.id);
      lines.push(`${table.name} (${seated.length}/${table.capacity} · ${table.proximity})`);
      if (seated.length === 0) {
        lines.push('  - Open table');
      } else {
        for (const g of seated) {
          lines.push(`  - ${g.fullName} (${g.familyGroup})`);
        }
      }
      lines.push('');
    }
    if (evaluation.unassignedGuests.length > 0) {
      lines.push(`Unassigned / Awaiting Seat (${evaluation.unassignedGuests.length})`);
      for (const g of evaluation.unassignedGuests) {
        lines.push(`  - ${g.fullName} (${g.familyGroup})`);
      }
      lines.push('');
    }
    return lines.join('\n');
  };

  const handleCopySummary = async () => {
    const text = buildPlainTextSummary();
    try {
      await navigator.clipboard.writeText(text);
      pushToast({
        type: 'success',
        title: 'Seating summary copied',
        description: 'Ready to paste into WhatsApp, email, or your hospitality brief.',
      });
    } catch {
      pushToast({
        type: 'warning',
        title: 'Clipboard access unavailable',
        description: 'Use Print or Download CSV instead.',
      });
    }
  };

  const handleNativeShare = async () => {
    const text = buildPlainTextSummary();
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${activeWedding.coupleNames} — BAITHAK Seating Plan`,
          text,
        });
        pushToast({ type: 'success', title: 'Shared seating summary' });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        // Share unsupported or blocked in iframe -> copy fallback
      }
    }
    await handleCopySummary();
  };

  const seatedTotal = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;

  return (
    <div className="space-y-8">
      {/* Header & Action Controls (hidden on print) */}
      <div className="no-print space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
              Share & Export Seating Binder
            </h1>
            <p className="mt-1 text-sm text-[#8D7B68]">
              Print a formatted banquet binder, download catering & table spreadsheets, or share
              with family coordinators.
            </p>
          </div>
        </div>

        {/* Export Action Grid */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={handlePrint}
            className="flex flex-col items-start rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 text-left transition-colors hover:border-[#B68A50] hover:bg-[#F7F3EA]/60"
          >
            <Printer className="h-5 w-5 text-[#B68A50]" />
            <span className="mt-3 text-sm font-semibold text-[#302C27]">Print Seating Binder</span>
            <span className="mt-1 text-xs text-[#8D7B68]">
              Formatted table-by-table layout ready for venue captains.
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportSeatingCsv}
            className="flex flex-col items-start rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 text-left transition-colors hover:border-[#B68A50] hover:bg-[#F7F3EA]/60"
          >
            <Download className="h-5 w-5 text-[#35463D]" />
            <span className="mt-3 text-sm font-semibold text-[#302C27]">
              Download Table CSV
            </span>
            <span className="mt-1 text-xs text-[#8D7B68]">
              Spreadsheet with table assignments, dietary, and access notes.
            </span>
          </button>

          <button
            type="button"
            onClick={handleCopySummary}
            className="flex flex-col items-start rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 text-left transition-colors hover:border-[#B68A50] hover:bg-[#F7F3EA]/60"
          >
            <Copy className="h-5 w-5 text-[#B68A50]" />
            <span className="mt-3 text-sm font-semibold text-[#302C27]">
              Copy Text Summary
            </span>
            <span className="mt-1 text-xs text-[#8D7B68]">
              Plain-text table directory for email or family messages.
            </span>
          </button>

          <button
            type="button"
            onClick={handleNativeShare}
            className="flex flex-col items-start rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 text-left transition-colors hover:border-[#B68A50] hover:bg-[#F7F3EA]/60"
          >
            <Share2 className="h-5 w-5 text-[#35463D]" />
            <span className="mt-3 text-sm font-semibold text-[#302C27]">
              Share with Team
            </span>
            <span className="mt-1 text-xs text-[#8D7B68]">
              Uses browser share sheet or copies summary to clipboard.
            </span>
          </button>
        </section>

        {/* Preview Options & JSON Backup */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-6 text-xs text-[#302C27]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeDietary}
                onChange={(e) => setIncludeDietary(e.target.checked)}
                className="h-4 w-4 accent-[#35463D]"
              />
              <span>Show catering & dietary tags</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includeNotes}
                onChange={(e) => setIncludeNotes(e.target.checked)}
                className="h-4 w-4 accent-[#35463D]"
              />
              <span>Show accessibility & hospitality notes</span>
            </label>
          </div>

          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-2 text-xs font-medium text-[#35463D] hover:text-[#B68A50]"
          >
            <FileJson className="h-4 w-4" />
            <span>Download Full JSON Backup</span>
          </button>
        </div>
      </div>

      {/* Print-Ready Celebration Seating Binder Sheet */}
      <article className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 sm:p-10 space-y-8">
        <header className="border-b border-[#D9C5A5] pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-[0.16em] text-[#B68A50]">
              BAITHAK · OFFICIAL BANQUET SEATING PLAN
            </p>
            <h2 className="font-editorial mt-1.5 text-3xl sm:text-4xl font-semibold text-[#302C27]">
              {activeWedding.coupleNames}
            </h2>
            <p className="mt-1 text-sm text-[#8D7B68]">
              {activeWedding.eventTitle} · {activeWedding.eventDate} · {activeWedding.venue.name},{' '}
              {activeWedding.city}
            </p>
          </div>
          <div className="text-left sm:text-right text-xs text-[#8D7B68] tabular-nums">
            <p className="font-medium text-[#302C27]">
              {seatedTotal} of {evaluation.activeGuests.length} active guests seated
            </p>
            <p className="mt-0.5">
              {activeWedding.venue.tables.length} tables across {activeWedding.venue.areas.length}{' '}
              areas
            </p>
          </div>
        </header>

        {activeWedding.venue.tables.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#D9C5A5] p-6 text-center text-xs text-[#8D7B68]">
            No banquet tables have been configured for this venue yet. Add tables in Venue Setup to
            populate the seating binder.
          </div>
        ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {activeWedding.venue.tables.map((table) => {
            const area = areasMap.get(table.areaId);
            const seated = evaluation.activeGuests.filter((g) => g.assignedTableId === table.id);

            return (
              <div
                key={table.id}
                className="print-break-inside-avoid rounded-lg border border-[#D9C5A5] p-5"
              >
                <div className="flex items-start justify-between gap-2 border-b border-[#D9C5A5]/60 pb-3">
                  <div>
                    <h3 className="font-editorial text-xl font-semibold text-[#302C27]">
                      {table.name}
                    </h3>
                    <p className="text-xs text-[#8D7B68]">
                      {area?.name ?? 'Main Venue'} · {table.proximity}
                      {table.stepFree ? ' · Step-Free' : ''}
                    </p>
                  </div>
                  <span className="font-mono text-xs font-medium text-[#302C27] tabular-nums">
                    {seated.length}/{table.capacity}
                  </span>
                </div>

                {seated.length === 0 ? (
                  <p className="py-4 text-xs text-[#8D7B68]">No guests currently assigned.</p>
                ) : (
                  <ol className="mt-3 space-y-2 text-xs">
                    {seated.map((guest, idx) => (
                      <li
                        key={guest.id}
                        className="flex items-start justify-between gap-3 border-b border-[#D9C5A5]/30 pb-1.5 last:border-b-0 last:pb-0"
                      >
                        <div>
                          <span className="font-mono text-[11px] text-[#8D7B68] mr-2 tabular-nums">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          <span className="font-medium text-[#302C27]">{guest.fullName}</span>
                          <span className="text-[#8D7B68]"> · {guest.familyGroup}</span>
                        </div>
                        <div className="text-right text-[11px] text-[#8D7B68] shrink-0">
                          {includeDietary && guest.dietary !== 'None' && (
                            <span className="block text-[#35463D]">{guest.dietary}</span>
                          )}
                          {includeNotes && guest.accessibility !== 'None' && (
                            <span className="block text-[#B68A50]">{guest.accessibility}</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </div>
        )}
      </article>
    </div>
  );
};
