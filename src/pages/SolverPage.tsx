import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Compass,
  Flame,
  History,
  Lock,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import { VersionHistoryModal } from '../components/versions/VersionHistoryModal';

function formatScoreValue(val: number | undefined): string {
  return typeof val === 'number' && Number.isFinite(val) ? val.toFixed(1) : '—';
}

export const SolverPage: React.FC = () => {
  const {
    activeWedding,
    evaluation,
    versions,
    backendConfigured,
    authSession,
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
  const lastRun = activeWedding.lastSolverRun;
  const softScore = lastRun?.softScore;
  const isBackendRun = Boolean(backendConfigured && authSession && activeWedding.ownerSub);

  const scoreRows: Array<{
    key: string;
    label: string;
    value: number | undefined;
    direction: 'Higher is better' | 'Lower is better';
    description: string;
    isPenalty?: boolean;
  }> = [
    {
      key: 'warmth',
      label: 'Thermal Comfort',
      value: softScore?.warmthScore,
      direction: 'Higher is better',
      description: 'Warm/neutral placement for cold-sensitive & elder guests.',
    },
    {
      key: 'heater',
      label: 'Heater Proximity',
      value: softScore?.heaterProximityScore,
      direction: 'Higher is better',
      description: 'Tables near venue heaters for warmth-priority guests.',
    },
    {
      key: 'vipStage',
      label: 'VIP & Stage Proximity',
      value: softScore?.vipStageScore,
      direction: 'Higher is better',
      description: 'VIP host tables and stage-zone preference alignment.',
    },
    {
      key: 'social',
      label: 'Social Cohesion',
      value: softScore?.socialPreferenceScore,
      direction: 'Higher is better',
      description: 'Soft togetherness, side/category affinity & seating requests.',
    },
    {
      key: 'area',
      label: 'Preferred Area',
      value: softScore?.preferredAreaScore,
      direction: 'Higher is better',
      description: 'Satisfaction of explicit venue area preference rules.',
    },
    {
      key: 'keepApart',
      label: 'Keep-Apart Distance',
      value: softScore?.keepApartDistanceScore,
      direction: 'Higher is better',
      description: 'Physical distance separating restricted guest pairs.',
    },
    {
      key: 'balance',
      label: 'Table Balance',
      value: softScore?.balanceScore,
      direction: 'Higher is better',
      description: 'Optimal table fill ratios and balanced table composition.',
    },
    {
      key: 'disruption',
      label: 'Disruption Penalty',
      value: softScore?.disruptionPenalty,
      direction: 'Lower is better',
      description: 'Penalty deducted for moving previously seated households.',
      isPenalty: true,
    },
  ];

  const computedSum =
    softScore &&
    [
      softScore.warmthScore,
      softScore.heaterProximityScore,
      softScore.vipStageScore,
      softScore.socialPreferenceScore,
      softScore.preferredAreaScore,
      softScore.keepApartDistanceScore,
      softScore.balanceScore,
    ].some((v) => typeof v === 'number' && Number.isFinite(v))
      ? Math.round(
          ((softScore.warmthScore ?? 0) +
            (softScore.heaterProximityScore ?? 0) +
            (softScore.vipStageScore ?? 0) +
            (softScore.socialPreferenceScore ?? 0) +
            (softScore.preferredAreaScore ?? 0) +
            (softScore.keepApartDistanceScore ?? 0) +
            (softScore.balanceScore ?? 0) -
            (softScore.disruptionPenalty ?? 0)) *
            1000
        ) / 1000
      : undefined;

  const overallSoftScore = softScore?.totalScore ?? computedSum;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
            Seating Solver
          </h1>
          <p className="mt-1 text-sm text-[#8D7B68] max-w-2xl">
            Run constraint optimization across all confirmed guests, family households, step-free
            requirements, thermal comfort zones, and separation rules.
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
                Optimization Mode &amp; Constraints
              </h2>
              <p className="mt-1 text-sm text-[#8D7B68]">
                Hard constraints must always have 0 violations before a plan is marked valid; soft
                preferences are scored and optimized separately.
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
                  Releases seat locks (keeping explicit household pins) and computes a fresh
                  assignment across all tables.
                </p>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                disabled={isSolving || activeWedding.venue.tables.length === 0}
                onClick={() => void executeSolver(solverMode)}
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

          {/* Hard-Constraint Verification Summary */}
          <div className="lg:col-span-5 rounded-xl border border-[#D9C5A5]/80 bg-[#F7F3EA]/65 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#35463D]" />
                <h3 className="text-sm font-semibold text-[#302C27]">
                  Hard Constraint Verification
                </h3>
              </div>
              {lastRun && (
                <span className="font-mono text-[11px] text-[#8D7B68]">
                  Last run {lastRun.ranAt}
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
                <p className="text-xs text-[#8D7B68]">Hard Violations</p>
                <p
                  className={`mt-1 font-mono text-xl font-medium tabular-nums ${
                    evaluation.conflicts.length > 0 ? 'text-[#A93B32]' : 'text-[#2E6B4E]'
                  }`}
                >
                  {evaluation.conflicts.length}
                </p>
              </div>
            </div>

            {lastRun ? (
              <p className="text-xs text-[#302C27] leading-relaxed">{lastRun.notes}</p>
            ) : (
              <p className="text-xs text-[#8D7B68] leading-relaxed">
                The current layout reflects draft placements. Run the solver to verify hard
                constraints and score comfort objectives.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Real Soft Optimization Score Breakdown */}
      <section
        aria-label="Soft Optimization Score Breakdown"
        className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D9C5A5]/60 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#35463D]">
              <Sparkles className="h-4 w-4 text-[#B68A50]" />
              <span>
                {isBackendRun
                  ? 'Measured by Backend Optimizer (SoftScoreBreakdown)'
                  : 'Calculated by Local Workspace Solver'}
              </span>
            </div>
            <h2 className="font-editorial mt-1 text-2xl font-semibold text-[#302C27]">
              Soft Optimization Score Breakdown
            </h2>
            <p className="mt-1 text-xs text-[#8D7B68]">
              Soft scores measure comfort, warmth, VIP staging, and social quality after all hard
              constraints pass.{' '}
              <span className="font-mono text-[#302C27]">
                Total = Thermal + Heater + VIP/Stage + Social + Area + Keep-Apart + Balance −
                Disruption
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-[#B68A50]/50 bg-[#F7F3EA]/75 px-4 py-3 text-right shrink-0">
            <p className="text-[11px] font-medium text-[#8D7B68]">Overall Soft Score</p>
            <p className="mt-0.5 font-mono text-2xl font-semibold text-[#35463D] tabular-nums">
              {formatScoreValue(overallSoftScore)}
            </p>
            <p className="text-[10px] text-[#2E6B4E] font-medium">Higher is better</p>
          </div>
        </div>

        {!softScore ? (
          <div className="rounded-lg border border-dashed border-[#D9C5A5] bg-[#F7F3EA]/40 p-6 text-center">
            <Flame className="mx-auto h-5 w-5 text-[#B68A50]" />
            <p className="mt-2 text-sm font-medium text-[#302C27]">
              No solver score breakdown recorded yet
            </p>
            <p className="mt-1 text-xs text-[#8D7B68]">
              Click &ldquo;Run Seating Solver&rdquo; above to compute a verified plan and inspect
              the real soft-score breakdown.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {scoreRows.map((item) => (
              <div
                key={item.key}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-2 ${
                  item.isPenalty
                    ? 'border-[#D9C5A5] bg-[#F7F3EA]/45'
                    : 'border-[#D9C5A5]/80 bg-[#FFFDF8]'
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xs font-semibold text-[#302C27]">{item.label}</p>
                    <span
                      className={`font-mono text-lg font-semibold tabular-nums ${
                        item.isPenalty && (item.value ?? 0) > 0
                          ? 'text-[#B4691E]'
                          : typeof item.value === 'number' && item.value < 0
                          ? 'text-[#A93B32]'
                          : 'text-[#35463D]'
                      }`}
                    >
                      {item.isPenalty && typeof item.value === 'number' && item.value > 0
                        ? `-${formatScoreValue(item.value)}`
                        : formatScoreValue(item.value)}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[#8D7B68] leading-snug">
                    {item.description}
                  </p>
                </div>

                <p
                  className={`text-[10px] font-medium ${
                    item.isPenalty ? 'text-[#8C6432]' : 'text-[#2E6B4E]'
                  }`}
                >
                  {item.direction}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Conflicts & Unassigned Alert Banner (honest reporting) */}
      {(evaluation.conflicts.length > 0 || evaluation.unassignedGuests.length > 0) && (
        <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-5 w-5 text-[#B4691E]" />
              <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
                Items Requiring Attention (
                {evaluation.conflicts.length + evaluation.unassignedGuests.length})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('repair-review')}
              className="rounded-lg bg-[#35463D] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              Resolve in Repair &amp; Review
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
              <span>Zero hard violations detected</span>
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