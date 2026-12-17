import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Compass,
  History,
  Lock,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import { VersionHistoryModal } from '../components/versions/VersionHistoryModal';

export const SolverPage: React.FC = () => {
  const {
    activeWedding,
    evaluation,
    versions,
    isSolving,
    apiError,
    clearApiError,
    executeSolver,
    clearAllUnlockedAssignments,
    navigateTo,
  } = useBaithak();

  const [solverMode, setSolverMode] = useState<'respect_locks' | 'full_reoptimize'>('respect_locks');
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setHistoryOpen(false);
  }, [activeWedding.id]);

  const tablesMap = new Map(activeWedding.venue.tables.map((t) => [t.id, t]));
  const totalSeats = activeWedding.venue.tables.reduce((acc, t) => acc + t.capacity, 0);
  const lockedCount = evaluation.activeGuests.filter((g) => g.lockedSeat && g.assignedTableId).length;
  const assignedGuests = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId));

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
            Seating Solver
          </h1>
          <p className="mt-1 text-sm text-[#8D7B68] max-w-2xl">
            Run deterministic constraint optimization across all confirmed guests, family
            households, step-free requirements, and separation rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <History className="h-4 w-4 text-[#B68A50]" />
            <span>Versions ({versions.length})</span>
          </button>
          <button
            type="button"
            onClick={clearAllUnlockedAssignments}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <RotateCcw className="h-4 w-4 text-[#8D7B68]" />
            <span>Clear Unlocked</span>
          </button>
          <button
            type="button"
            onClick={() => navigateTo('seating-plan')}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <span>Open Interactive Plan</span>
            <ArrowRight className="h-4 w-4" />
          </button>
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

      {/* Solver Control Panel */}
      <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 sm:p-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 space-y-5">
            <div>
              <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
                Optimization Mode & Constraints
              </h2>
              <p className="mt-1 text-sm text-[#8D7B68]">
                Every seat assignment is computed directly from your active guest list, venue
                capacities, and enabled seating rules.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setSolverMode('respect_locks')}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  solverMode === 'respect_locks'
                    ? 'border-[#35463D] bg-[#F7F3EA]/70'
                    : 'border-[#D9C5A5] bg-[#FFFDF8] hover:bg-[#F7F3EA]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#302C27]">
                    Preserve Locked Seats
                  </span>
                  <Lock className="h-4 w-4 text-[#B68A50]" />
                </div>
                <p className="mt-1.5 text-xs text-[#8D7B68] leading-relaxed">
                  Keeps {lockedCount} pinned VIP/family seat(s) fixed and optimizes all other guests
                  around them.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setSolverMode('full_reoptimize')}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  solverMode === 'full_reoptimize'
                    ? 'border-[#35463D] bg-[#F7F3EA]/70'
                    : 'border-[#D9C5A5] bg-[#FFFDF8] hover:bg-[#F7F3EA]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[#302C27]">
                    Full Re-Optimization
                  </span>
                  <Compass className="h-4 w-4 text-[#35463D]" />
                </div>
                <p className="mt-1.5 text-xs text-[#8D7B68] leading-relaxed">
                  Releases all locks and computes a fresh seating assignment from scratch across all
                  tables.
                </p>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                disabled={isSolving || activeWedding.venue.tables.length === 0}
                onClick={() => executeSolver(solverMode)}
                className="inline-flex items-center gap-2.5 rounded-lg bg-[#B68A50] px-6 py-3 text-sm font-medium text-[#FFFDF8] transition-colors hover:bg-[#9C733E] disabled:opacity-60 whitespace-nowrap"
              >
                <Play className="h-4 w-4" />
                <span>{isSolving ? 'Solving Seating Plan...' : 'Run Seating Solver'}</span>
              </button>
              <span className="text-xs text-[#8D7B68] tabular-nums">
                {evaluation.activeGuests.length} active guests · {totalSeats} available seats ·{' '}
                {evaluation.rulesEvaluated} active rules
              </span>
            </div>
          </div>

          {/* Pre-flight / Latest Run Diagnostic */}
          <div className="lg:col-span-5 rounded-xl border border-[#D9C5A5]/80 bg-[#F7F3EA]/65 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#302C27]">Current Plan Evaluation</h3>
              {activeWedding.lastSolverRun && (
                <span className="font-mono text-[11px] text-[#8D7B68]">
                  Last run {activeWedding.lastSolverRun.ranAt}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-lg border border-[#D9C5A5]/70 bg-[#FFFDF8] p-3">
                <p className="text-xs text-[#8D7B68]">Seated Guests</p>
                <p className="mt-1 font-mono text-xl font-medium text-[#302C27] tabular-nums">
                  {assignedGuests.length} / {evaluation.activeGuests.length}
                </p>
              </div>
              <div className="rounded-lg border border-[#D9C5A5]/70 bg-[#FFFDF8] p-3">
                <p className="text-xs text-[#8D7B68]">Rules Satisfied</p>
                <p className="mt-1 font-mono text-xl font-medium text-[#35463D] tabular-nums">
                  {evaluation.rulesSatisfied} / {evaluation.rulesEvaluated}
                </p>
              </div>
              <div className="rounded-lg border border-[#D9C5A5]/70 bg-[#FFFDF8] p-3">
                <p className="text-xs text-[#8D7B68]">Unassigned</p>
                <p
                  className={`mt-1 font-mono text-xl font-medium tabular-nums ${
                    evaluation.unassignedGuests.length > 0 ? 'text-[#B4691E]' : 'text-[#2E6B4E]'
                  }`}
                >
                  {evaluation.unassignedGuests.length}
                </p>
              </div>
              <div className="rounded-lg border border-[#D9C5A5]/70 bg-[#FFFDF8] p-3">
                <p className="text-xs text-[#8D7B68]">Conflicts</p>
                <p
                  className={`mt-1 font-mono text-xl font-medium tabular-nums ${
                    evaluation.conflicts.length > 0 ? 'text-[#A93B32]' : 'text-[#2E6B4E]'
                  }`}
                >
                  {evaluation.conflicts.length}
                </p>
              </div>
            </div>

            {activeWedding.lastSolverRun ? (
              <p className="text-xs text-[#302C27] leading-relaxed">
                {activeWedding.lastSolverRun.notes}
              </p>
            ) : (
              <p className="text-xs text-[#8D7B68] leading-relaxed">
                The current layout reflects initial draft placements. Run the solver to optimize
                all guests against your active rules.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Conflicts & Unassigned Alert Banner (honest reporting) */}
      {(evaluation.conflicts.length > 0 || evaluation.unassignedGuests.length > 0) && (
        <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 text-[#B4691E]" />
              <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
                Items Requiring Attention ({evaluation.conflicts.length + evaluation.unassignedGuests.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('repair-review')}
              className="rounded-lg bg-[#35463D] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              Resolve in Repair & Review
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {evaluation.conflicts.map((c) => (
              <div
                key={c.id}
                className="rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/5 p-4 text-xs"
              >
                <p className="font-semibold text-[#A93B32]">
                  {c.severity} Priority · {c.title}
                </p>
                <p className="mt-1 text-[#302C27] leading-relaxed">{c.detail}</p>
              </div>
            ))}
            {evaluation.unassignedGuests.map((g) => (
              <div
                key={g.id}
                className="rounded-lg border border-[#B4691E]/35 bg-[#B4691E]/5 p-4 text-xs"
              >
                <p className="font-semibold text-[#B4691E]">Unassigned · {g.fullName}</p>
                <p className="mt-1 text-[#302C27]">
                  {g.familyGroup} · {g.accessibility !== 'None' ? g.accessibility : g.category}
                </p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Transparent Assignment Reasoning Table */}
      <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] overflow-hidden">
        <div className="border-b border-[#D9C5A5]/60 px-6 py-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
              Assignment Explanations
            </h2>
            <p className="text-xs text-[#8D7B68] mt-0.5">
              Inspect why each guest was placed at their assigned table
            </p>
          </div>
          {evaluation.conflicts.length === 0 && evaluation.unassignedGuests.length === 0 && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2E6B4E]">
              <CheckCircle2 className="h-4 w-4" />
              <span>Zero conflicts detected</span>
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#D9C5A5]/60 bg-[#F7F3EA]/50 text-xs font-medium text-[#8D7B68]">
                <th className="py-3 pl-6 pr-4">Guest</th>
                <th className="py-3 px-4">Household</th>
                <th className="py-3 px-4">Assigned Table</th>
                <th className="py-3 pl-4 pr-6">Placement Reasoning</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D9C5A5]/45 text-sm">
              {evaluation.activeGuests.map((guest) => {
                const table = guest.assignedTableId ? tablesMap.get(guest.assignedTableId) : null;
                return (
                  <tr key={guest.id} className="hover:bg-[#F7F3EA]/35">
                    <td className="py-3 pl-6 pr-4 font-medium text-[#302C27]">
                      {guest.fullName}
                      {guest.lockedSeat && (
                        <Lock className="inline-block ml-1.5 h-3 w-3 text-[#B68A50]" />
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#8D7B68]">{guest.familyGroup}</td>
                    <td className="py-3 px-4 text-xs font-medium text-[#35463D]">
                      {table ? table.name : <span className="text-[#B4691E]">Unassigned</span>}
                    </td>
                    <td className="py-3 pl-4 pr-6 text-xs text-[#8D7B68]">
                      {guest.assignmentReason ??
                        (table
                          ? `Assigned to ${table.name} (${table.proximity})`
                          : 'Awaiting solver placement or manual table selection.')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <VersionHistoryModal isOpen={historyOpen} onClose={() => setHistoryOpen(false)} />
    </div>
  );
};
