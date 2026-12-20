import React, { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowRightLeft,
  Compass,
  Grid,
  History,
  Lock,
  ShieldCheck,
  Sparkles,
  Unlock,
  UserMinus,
  X,
} from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import {
  getGuestSeatUnits,
  needsStepFree,
  validateManualPlacement,
} from '../engine/seatingSolver';
import { Guest, SeatingTable } from '../types/baithak';
import { EmptyState } from '../components/ui/StateViews';
import { VersionHistoryModal } from '../components/versions/VersionHistoryModal';

export const SeatingPlanPage: React.FC = () => {
  const {
    activeWedding,
    evaluation,
    versions,
    isSolving,
    apiError,
    clearApiError,
    assignGuestToTable,
    swapGuests,
    toggleGuestLock,
    executeSolver,
    navigateTo,
  } = useBaithak();

  const [selectedAreaId, setSelectedAreaId] = useState<string>('all');
  const [draggedGuestId, setDraggedGuestId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [selectedGuestId, setSelectedGuestId] = useState<string | null>(null);
  const [swapSourceGuestId, setSwapSourceGuestId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState<boolean>(false);

  useEffect(() => {
    setSelectedAreaId('all');
    setDraggedGuestId(null);
    setDragOverTarget(null);
    setSelectedGuestId(null);
    setSwapSourceGuestId(null);
    setHistoryOpen(false);
  }, [activeWedding.id]);

  const selectedGuest = useMemo(
    () => activeWedding.guests.find((g) => g.id === selectedGuestId) ?? null,
    [activeWedding.guests, selectedGuestId]
  );

  const conflictedGuestIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of evaluation.conflicts) {
      for (const gid of c.guestIds) set.add(gid);
    }
    return set;
  }, [evaluation.conflicts]);

  const conflictedTableIds = useMemo(() => {
    const set = new Set<string>();
    for (const c of evaluation.conflicts) {
      if (c.tableId) set.add(c.tableId);
    }
    return set;
  }, [evaluation.conflicts]);

  const visibleAreas = useMemo(() => {
    if (selectedAreaId === 'all') return activeWedding.venue.areas;
    return activeWedding.venue.areas.filter((a) => a.id === selectedAreaId);
  }, [activeWedding.venue.areas, selectedAreaId]);

  const draggedGuest = useMemo(
    () => activeWedding.guests.find((g) => g.id === draggedGuestId) ?? null,
    [activeWedding.guests, draggedGuestId]
  );

  const tableUnitCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of evaluation.activeGuests) {
      if (g.assignedTableId) {
        map.set(
          g.assignedTableId,
          (map.get(g.assignedTableId) ?? 0) + getGuestSeatUnits(g)
        );
      }
    }
    return map;
  }, [evaluation.activeGuests]);

  const lastSoftScore = activeWedding.lastSolverRun?.softScore;

  const handleDropOnTable = (table: SeatingTable) => {
    setDragOverTarget(null);
    if (!draggedGuestId) return;
    assignGuestToTable(draggedGuestId, table.id, `Dragged to ${table.name}`, {
      preventInvalid: true,
    });
    setDraggedGuestId(null);
  };

  const handleDropOnUnassigned = () => {
    setDragOverTarget(null);
    if (!draggedGuestId) return;
    assignGuestToTable(draggedGuestId, null, undefined, { preventInvalid: true });
    setDraggedGuestId(null);
  };

  const handleGuestClick = (guest: Guest) => {
    if (swapSourceGuestId) {
      if (swapSourceGuestId === guest.id) {
        setSwapSourceGuestId(null);
        return;
      }
      const ok = swapGuests(swapSourceGuestId, guest.id, { preventInvalid: true });
      if (ok) {
        setSwapSourceGuestId(null);
        setSelectedGuestId(guest.id);
      }
      return;
    }
    setSelectedGuestId((prev) => (prev === guest.id ? null : guest.id));
  };

  const handleTableClickWhenGuestSelected = (table: SeatingTable) => {
    if (selectedGuest && selectedGuest.assignedTableId !== table.id) {
      const ok = assignGuestToTable(selectedGuest.id, table.id, `Moved to ${table.name}`, {
        preventInvalid: true,
      });
      if (ok) setSelectedGuestId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
            Interactive Seating Plan
          </h1>
          <p className="mt-1 text-sm text-[#8D7B68]">
            Drag guests between tables, click a guest then click a destination table, or swap seats
            directly. All hard constraints are enforced on every manual move.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {typeof lastSoftScore?.totalScore === 'number' && (
            <button
              type="button"
              onClick={() => navigateTo('solver')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#B68A50]/50 bg-[#F7F3EA] px-3 py-2 text-xs font-medium text-[#302C27] hover:border-[#B68A50] whitespace-nowrap tabular-nums"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#B68A50]" />
              <span>Soft Score: {lastSoftScore.totalScore.toFixed(1)}</span>
            </button>
          )}
          <span
            title="Manual placements and swaps strictly enforce capacity, wheelchair clearance, step-free access, cold-sensitive zones, pins, and required rules."
            className="inline-flex items-center gap-2 rounded-lg border border-[#35463D]/30 bg-[#35463D]/8 px-3.5 py-2 text-xs font-medium text-[#35463D] whitespace-nowrap"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>Hard Constraint Guard: Active</span>
          </span>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <History className="h-4 w-4 text-[#B68A50]" />
            <span>Versions ({versions.length})</span>
          </button>
          <button
            type="button"
            disabled={isSolving || activeWedding.venue.tables.length === 0}
            onClick={() => void executeSolver('respect_locks')}
            className="inline-flex items-center gap-2 rounded-lg bg-[#B68A50] px-4 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#9C733E] disabled:opacity-60 whitespace-nowrap"
          >
            <Compass className="h-4 w-4" />
            <span>{isSolving ? 'Auto-Filling...' : 'Auto-Fill Remaining'}</span>
          </button>
          {evaluation.conflicts.length > 0 && (
            <button
              type="button"
              onClick={() => navigateTo('repair-review')}
              className="inline-flex items-center gap-2 rounded-lg border border-[#A93B32]/40 bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#A93B32] hover:bg-[#A93B32]/5 whitespace-nowrap"
            >
              <AlertTriangle className="h-4 w-4" />
              <span>{evaluation.conflicts.length} Conflict(s)</span>
            </button>
          )}
        </div>
      </div>

      {apiError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-[#A93B32]/45 bg-[#A93B32]/8 px-4 py-3 text-xs text-[#A93B32]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{apiError}</span>
          </div>
          <button
            type="button"
            onClick={clearApiError}
            aria-label="Dismiss error"
            className="rounded-md p-1 hover:bg-[#A93B32]/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Area Filter Tabs & Interactive Hint Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setSelectedAreaId('all')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              selectedAreaId === 'all'
                ? 'bg-[#35463D] text-[#FFFDF8]'
                : 'text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]'
            }`}
          >
            All Venue Areas ({activeWedding.venue.tables.length})
          </button>
          {activeWedding.venue.areas.map((area) => {
            const count = activeWedding.venue.tables.filter((t) => t.areaId === area.id).length;
            return (
              <button
                key={area.id}
                type="button"
                onClick={() => setSelectedAreaId(area.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedAreaId === area.id
                    ? 'bg-[#35463D] text-[#FFFDF8]'
                    : 'text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]'
                }`}
              >
                {area.name} ({count})
              </button>
            );
          })}
        </div>

        <div className="text-xs text-[#8D7B68] flex flex-wrap items-center gap-2">
          {swapSourceGuestId ? (
            <span className="font-medium text-[#B68A50]">
              Select a second guest to swap seats ·{' '}
              <button
                type="button"
                onClick={() => setSwapSourceGuestId(null)}
                className="underline text-[#302C27]"
              >
                Cancel swap
              </button>
            </span>
          ) : selectedGuest ? (
            <span className="font-medium text-[#35463D] flex flex-wrap items-center gap-2">
              <span>
                Selected {selectedGuest.fullName} — tap &ldquo;Seat Here&rdquo; on any compatible
                table below
              </span>
              <button
                type="button"
                onClick={() => setSelectedGuestId(null)}
                className="underline text-[#8D7B68] hover:text-[#302C27]"
              >
                Clear
              </button>
            </span>
          ) : (
            <span>Drag on desktop or tap any guest to inspect, lock, swap, or reassign</span>
          )}
        </div>
      </div>

      {/* Main Split: Unassigned Dock + Visual Table Floorplan */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left Dock: Unassigned Guests + Selected Guest Inspector */}
        <aside className="xl:col-span-3 space-y-5 xl:sticky xl:top-20">
          {/* Unassigned Pool */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverTarget('unassigned');
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOverTarget(null);
              }
            }}
            onDrop={handleDropOnUnassigned}
            className={`rounded-xl border bg-[#FFFDF8] p-4 transition-colors ${
              dragOverTarget === 'unassigned'
                ? 'border-[#B68A50] bg-[#F7F3EA]'
                : 'border-[#D9C5A5]'
            }`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#D9C5A5]/60">
              <h2 className="font-editorial text-xl font-semibold text-[#302C27]">
                Awaiting Seat
              </h2>
              <span className="font-mono text-xs text-[#8D7B68] tabular-nums">
                {evaluation.unassignedGuests.length}
              </span>
            </div>

            {evaluation.unassignedGuests.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#2E6B4E]">
                Every active guest has been assigned a seat.
              </p>
            ) : (
              <div className="mt-3 space-y-2 max-h-[360px] overflow-y-auto pr-1">
                {evaluation.unassignedGuests.map((guest) => {
                  const isSelected = selectedGuestId === guest.id;
                  return (
                    <div
                      key={guest.id}
                      draggable
                      onDragStart={() => setDraggedGuestId(guest.id)}
                      onDragEnd={() => {
                        setDraggedGuestId(null);
                        setDragOverTarget(null);
                      }}
                      onClick={() => handleGuestClick(guest)}
                      className={`cursor-grab active:cursor-grabbing touch-manipulation min-h-[44px] rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-[#B68A50] bg-[#F7F3EA]'
                          : 'border-[#D9C5A5]/70 bg-[#FFFDF8] hover:border-[#B68A50]/70 hover:bg-[#F7F3EA]/50'
                      }`}
                    >
                      <p className="text-xs font-semibold text-[#302C27] truncate">
                        {guest.fullName}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#8D7B68] truncate">
                        {guest.familyGroup}
                        {guest.accessibility !== 'None' ? ` · ${guest.accessibility}` : ''}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Guest Action Panel */}
          {selectedGuest && (
            <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4 space-y-3">
              <div>
                <p className="text-[11px] font-medium text-[#B68A50]">Selected Guest</p>
                <h3 className="font-editorial text-xl font-semibold text-[#302C27]">
                  {selectedGuest.fullName}
                </h3>
                <p className="text-xs text-[#8D7B68]">
                  {selectedGuest.familyGroup} · {selectedGuest.category}
                </p>
              </div>

              <div className="space-y-1 text-xs text-[#302C27] border-t border-[#D9C5A5]/50 pt-3">
                <p>
                  <span className="text-[#8D7B68]">Dietary:</span> {selectedGuest.dietary}
                </p>
                <p>
                  <span className="text-[#8D7B68]">Access:</span> {selectedGuest.accessibility}
                </p>
                <p>
                  <span className="text-[#8D7B68]">Preference:</span>{' '}
                  {selectedGuest.seatingPreference}
                </p>
              </div>

              <div className="pt-2 space-y-2">
                <label className="block text-[11px] font-medium text-[#8D7B68]">
                  Reassign Table
                </label>
                <select
                  aria-label="Reassign selected guest table"
                  value={selectedGuest.assignedTableId ?? ''}
                  onChange={(e) =>
                    assignGuestToTable(selectedGuest.id, e.target.value || null, undefined, {
                      preventInvalid: true,
                    })
                  }
                  className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                >
                  <option value="">Unassigned</option>
                  {activeWedding.venue.tables.map((t) => {
                    const units = tableUnitCounts.get(t.id) ?? 0;
                    const stepIssue = needsStepFree(selectedGuest) && !t.stepFree;
                    return (
                      <option key={t.id} value={t.id}>
                        {t.name} ({units}/{t.capacity}
                        {stepIssue ? ' · Steps' : ''})
                      </option>
                    );
                  })}
                </select>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSwapSourceGuestId(selectedGuest.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#D9C5A5] px-2.5 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA]"
                  >
                    <ArrowRightLeft className="h-3.5 w-3.5" />
                    <span>Swap Seat</span>
                  </button>
                  {selectedGuest.assignedTableId && (
                    <button
                      type="button"
                      onClick={() => toggleGuestLock(selectedGuest.id)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#D9C5A5] px-2.5 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA]"
                    >
                      {selectedGuest.lockedSeat ? (
                        <>
                          <Unlock className="h-3.5 w-3.5" />
                          <span>Unlock</span>
                        </>
                      ) : (
                        <>
                          <Lock className="h-3.5 w-3.5" />
                          <span>Lock</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {selectedGuest.assignedTableId && (
                  <button
                    type="button"
                    onClick={() =>
                      assignGuestToTable(selectedGuest.id, null, undefined, {
                        preventInvalid: true,
                      })
                    }
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#A93B32] hover:bg-[#A93B32]/8"
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                    <span>Remove from Table</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </aside>

        {/* Right Canvas: Visual Table Floorplan by Area */}
        <div className="xl:col-span-9 space-y-8">
          {activeWedding.venue.tables.length === 0 ? (
            <EmptyState
              icon={Grid}
              title="No Banquet Tables Configured"
              description="Add seating areas and banquet tables in Venue & Tables before arranging guest placements."
              actionLabel="Configure Venue Tables"
              onAction={() => navigateTo('venue')}
            />
          ) : (
            visibleAreas.map((area) => {
              const areaTables = activeWedding.venue.tables.filter((t) => t.areaId === area.id);
              if (areaTables.length === 0) {
                if (selectedAreaId === 'all') return null;
                return (
                  <section
                    key={area.id}
                    className="rounded-xl border border-dashed border-[#D9C5A5] bg-[#FFFDF8] p-8 text-center"
                  >
                    <p className="font-editorial text-xl font-semibold text-[#302C27]">
                      No banquet tables in {area.name}
                    </p>
                    <p className="mt-1 text-xs text-[#8D7B68]">
                      Add tables to this area in Venue &amp; Tables before seating guests here.
                    </p>
                    <button
                      type="button"
                      onClick={() => navigateTo('venue')}
                      className="mt-4 rounded-lg border border-[#D9C5A5] px-4 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA]"
                    >
                      Open Venue &amp; Tables
                    </button>
                  </section>
                );
              }

              return (
                <section key={area.id} className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#D9C5A5] pb-2">
                    <div>
                      <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
                        {area.name}
                      </h2>
                      <p className="text-xs text-[#8D7B68]">
                        {area.ambience} · {area.isStepFree ? 'Step-Free Zone' : 'Heritage Steps'} ·{' '}
                        {area.description}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    {areaTables.map((table) => {
                      const seated = evaluation.activeGuests.filter(
                        (g) => g.assignedTableId === table.id
                      );
                      const usedUnits = seated.reduce(
                        (acc, g) => acc + getGuestSeatUnits(g),
                        0
                      );
                      const openUnits = table.capacity - usedUnits;
                      const isOver = openUnits < 0;
                      const tableConflicts = evaluation.conflicts.filter(
                        (c) => c.tableId === table.id
                      );
                      const hasConflict = conflictedTableIds.has(table.id);
                      const isDropTarget = dragOverTarget === table.id;
                      const canClickMove =
                        Boolean(selectedGuest) && selectedGuest?.assignedTableId !== table.id;

                      const activePreviewGuest =
                        draggedGuest ?? (canClickMove ? selectedGuest : null);
                      const previewValidation =
                        activePreviewGuest && activePreviewGuest.assignedTableId !== table.id
                          ? validateManualPlacement(activeWedding, activePreviewGuest.id, table.id)
                          : { valid: true };
                      const previewBlockedReason = previewValidation.valid
                        ? null
                        : previewValidation.reason ?? 'Constraint violation';
                      const dragBlockedReason = draggedGuest ? previewBlockedReason : null;

                      const seatDots = Array.from({
                        length: Math.max(table.capacity, seated.length),
                      });

                      return (
                        <div
                          key={table.id}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverTarget(table.id);
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              setDragOverTarget(null);
                            }
                          }}
                          onDrop={() => handleDropOnTable(table)}
                          className={`rounded-xl border bg-[#FFFDF8] p-5 transition-all duration-150 ${
                            isDropTarget
                              ? dragBlockedReason
                                ? 'border-[#A93B32] ring-2 ring-[#A93B32]/30 bg-[#A93B32]/5'
                                : 'border-[#B68A50] ring-2 ring-[#B68A50]/30 bg-[#F7F3EA]/60'
                              : hasConflict
                              ? 'border-[#A93B32]/65'
                              : table.stepFree
                              ? 'border-[#2E6B4E]/50'
                              : 'border-[#D9C5A5]'
                          }`}
                        >
                          {/* Table Header */}
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <button
                                type="button"
                                onClick={() => handleTableClickWhenGuestSelected(table)}
                                className={`text-left ${
                                  canClickMove
                                    ? 'hover:text-[#B68A50] underline decoration-[#B68A50]/50 underline-offset-4'
                                    : ''
                                }`}
                              >
                                <h3 className="font-editorial text-xl font-semibold text-[#302C27]">
                                  {table.name}
                                </h3>
                              </button>
                              <p className="mt-0.5 text-xs text-[#8D7B68] flex items-center gap-1.5 flex-wrap">
                                <span>{table.proximity}</span>
                                <span aria-hidden="true">·</span>
                                <span className="capitalize">
                                  {table.thermalZone ?? 'neutral'} zone
                                </span>
                                <span aria-hidden="true">·</span>
                                {table.stepFree ? (
                                  <span className="inline-flex items-center gap-1 font-medium text-[#2E6B4E]">
                                    <Accessibility className="h-3 w-3" />
                                    Step-free
                                  </span>
                                ) : (
                                  <span>Heritage steps</span>
                                )}
                              </p>
                            </div>

                            <div className="text-right shrink-0">
                              <p
                                className={`font-mono text-sm font-semibold tabular-nums ${
                                  isOver ? 'text-[#A93B32]' : 'text-[#302C27]'
                                }`}
                              >
                                {usedUnits} / {table.capacity}
                              </p>
                              <p
                                className={`text-[11px] tabular-nums ${
                                  isOver
                                    ? 'text-[#A93B32] font-medium'
                                    : openUnits === 0
                                    ? 'text-[#8D7B68]'
                                    : 'text-[#2E6B4E]'
                                }`}
                              >
                                {isOver
                                  ? `${Math.abs(openUnits)} over limit`
                                  : openUnits === 0
                                  ? 'Table full'
                                  : `${openUnits} open`}
                              </p>
                            </div>
                          </div>

                          {/* Visual Seat Arrangement Ring */}
                          <div className="my-4 flex items-center justify-center py-2">
                            <div className="relative flex items-center justify-center h-28 w-44">
                              <div
                                className={`flex items-center justify-center border border-[#D9C5A5] bg-[#F7F3EA]/80 text-center px-3 ${
                                  table.shape === 'round'
                                    ? 'h-16 w-16 rounded-full'
                                    : 'h-14 w-28 rounded-lg'
                                }`}
                              >
                                <span className="font-mono text-[11px] font-medium text-[#35463D] tabular-nums">
                                  {usedUnits}/{table.capacity}
                                </span>
                              </div>

                              {seatDots.map((_, idx) => {
                                const angle = (idx / seatDots.length) * Math.PI * 2 - Math.PI / 2;
                                const rx = table.shape === 'round' ? 46 : 70;
                                const ry = table.shape === 'round' ? 46 : 42;
                                const x = Math.cos(angle) * rx;
                                const y = Math.sin(angle) * ry;
                                const occupant = seated[idx];
                                const isConflictedSeat =
                                  occupant && conflictedGuestIds.has(occupant.id);

                                return (
                                  <span
                                    key={idx}
                                    title={
                                      occupant
                                        ? `${occupant.fullName} (${occupant.familyGroup})`
                                        : 'Open seat'
                                    }
                                    style={{
                                      transform: `translate(${x}px, ${y}px)`,
                                    }}
                                    className={`absolute h-3.5 w-3.5 rounded-full border transition-colors ${
                                      occupant
                                        ? isConflictedSeat
                                          ? 'border-[#A93B32] bg-[#A93B32]'
                                          : occupant.lockedSeat
                                          ? 'border-[#B68A50] bg-[#B68A50]'
                                          : 'border-[#35463D] bg-[#35463D]'
                                        : 'border-[#D9C5A5] bg-[#FFFDF8]'
                                    }`}
                                  />
                                );
                              })}
                            </div>
                          </div>

                          {/* Capacity / Guard / Conflict Callouts */}
                          {isDropTarget && dragBlockedReason && (
                            <div className="mb-3 rounded-lg border border-[#A93B32]/40 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32] flex items-center gap-2">
                              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                              <span>Placement blocked: {dragBlockedReason}</span>
                            </div>
                          )}
                          {(hasConflict || isOver) && (
                            <div className="mb-3 rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/6 px-3 py-2 text-xs text-[#A93B32] space-y-1">
                              <div className="flex items-center gap-2 font-medium">
                                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                                <span>
                                  {tableConflicts[0]?.title ??
                                    `${table.name} exceeds capacity (${usedUnits}/${table.capacity})`}
                                </span>
                              </div>
                              {tableConflicts.length > 1 && (
                                <p className="pl-5 text-[11px] text-[#A93B32]/90">
                                  +{tableConflicts.length - 1} more warning(s) — review in Repair
                                  Mode.
                                </p>
                              )}
                            </div>
                          )}

                          {/* Touch / Click-to-Seat Quick Action when a Guest is Selected */}
                          {canClickMove && selectedGuest && (
                            <div className="mb-3">
                              <button
                                type="button"
                                onClick={() => handleTableClickWhenGuestSelected(table)}
                                className={`w-full min-h-[40px] touch-manipulation rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                                  previewBlockedReason
                                    ? 'border-[#A93B32]/40 bg-[#A93B32]/8 text-[#A93B32] hover:bg-[#A93B32]/12'
                                    : 'border-[#35463D] bg-[#35463D] text-[#FFFDF8] hover:bg-[#2A3830]'
                                }`}
                              >
                                {previewBlockedReason
                                  ? `Blocked (${previewBlockedReason})`
                                  : `Seat ${selectedGuest.fullName.split(' ')[0]} Here`}
                              </button>
                            </div>
                          )}

                          {/* Seated Guests List */}
                          <div className="space-y-1.5">
                            {seated.length === 0 ? (
                              <p className="rounded-lg border border-dashed border-[#D9C5A5] py-4 text-center text-xs text-[#8D7B68]">
                                Drop a guest here or select a guest to seat
                              </p>
                            ) : (
                              seated.map((guest) => {
                                const isSelected = selectedGuestId === guest.id;
                                const isSwapSource = swapSourceGuestId === guest.id;
                                const isGuestConflict = conflictedGuestIds.has(guest.id);

                                return (
                                  <div
                                    key={guest.id}
                                    draggable
                                    onDragStart={() => setDraggedGuestId(guest.id)}
                                    onDragEnd={() => {
                                      setDraggedGuestId(null);
                                      setDragOverTarget(null);
                                    }}
                                    onClick={() => handleGuestClick(guest)}
                                    className={`cursor-grab active:cursor-grabbing touch-manipulation min-h-[40px] flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                                      isSwapSource
                                        ? 'border-[#B68A50] bg-[#B68A50]/12'
                                        : isSelected
                                        ? 'border-[#35463D] bg-[#F7F3EA]'
                                        : isGuestConflict
                                        ? 'border-[#A93B32]/45 bg-[#A93B32]/5 hover:bg-[#A93B32]/10'
                                        : 'border-[#D9C5A5]/60 bg-[#FFFDF8] hover:bg-[#F7F3EA]/60'
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <p className="font-medium text-[#302C27] truncate">
                                        {guest.fullName}
                                      </p>
                                      <p className="text-[11px] text-[#8D7B68] truncate">
                                        {guest.familyGroup}
                                        {guest.dietary !== 'None' && guest.dietary !== 'Vegetarian'
                                          ? ` · ${guest.dietary}`
                                          : ''}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                      {guest.accessibility !== 'None' && (
                                        <span
                                          title={guest.accessibility}
                                          className="text-[#35463D]"
                                        >
                                          <Accessibility className="h-3.5 w-3.5" />
                                        </span>
                                      )}
                                      {guest.lockedSeat && (
                                        <span title="Locked seat" className="text-[#B68A50]">
                                          <Lock className="h-3.5 w-3.5" />
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>
      </div>

      <VersionHistoryModal isOpen={historyOpen} onClose={() => setHistoryOpen(false)} />
    </div>
  );
};