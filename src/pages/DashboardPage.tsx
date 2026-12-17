import React from 'react';
import {
  Accessibility,
  AlertTriangle,
  ArrowRight,
  Compass,
  Flame,
  Grid,
  MapPin,
  Scale,
  Share2,
  Users,
  Wind,
} from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import { ImageWithFallback } from '../components/ui/ImageWithFallback';

export const DashboardPage: React.FC = () => {
  const { activeWedding, evaluation, navigateTo } = useBaithak();

  const totalTables = activeWedding.venue.tables.length;
  const totalSeats = activeWedding.venue.tables.reduce((acc, t) => acc + t.capacity, 0);
  const activeGuestCount = evaluation.activeGuests.length;
  const seatedCount = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;
  const availableSeats = Math.max(0, totalSeats - seatedCount);
  const completionPct =
    activeGuestCount > 0 ? Math.round((seatedCount / activeGuestCount) * 100) : 0;

  const accessibilityCount = evaluation.activeGuests.filter(
    (g) => g.accessibility !== 'None'
  ).length;
  const dietarySpecialCount = evaluation.activeGuests.filter(
    (g) => g.dietary !== 'None' && g.dietary !== 'Vegetarian'
  ).length;
  const stepFreeTablesCount = activeWedding.venue.tables.filter((t) => t.stepFree).length;
  const warmTablesCount = activeWedding.venue.tables.filter(
    (t) => (t.thermalZone ?? 'neutral') === 'warm'
  ).length;
  const draughtyTablesCount = activeWedding.venue.tables.filter(
    (t) => (t.thermalZone ?? 'neutral') === 'draughty'
  ).length;
  const neutralTablesCount = totalTables - warmTablesCount - draughtyTablesCount;

  return (
    <div className="space-y-8">
      {/* Full-Width Cinematic Editorial Hero */}
      <section className="relative overflow-hidden rounded-xl border border-[#D9C5A5] bg-[#26211C] min-h-[420px] sm:min-h-[470px] lg:min-h-[520px] flex flex-col justify-center">
        {/* Static Fallback / Poster & Reduced-Motion Background Layer */}
        <ImageWithFallback
          src={activeWedding.venue.heroImage}
          alt={activeWedding.venue.name}
          fallbackTitle={activeWedding.venue.name}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center"
        />

        {/* Horizontal Landscape Cinematic Wedding Video Background */}
        <video
          aria-hidden="true"
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          poster={activeWedding.venue.heroImage}
          disablePictureInPicture
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center motion-reduce:hidden"
        >
          <source src="/assets/baithak_hero_wedding_landscape.mp4" type="video/mp4" />
        </video>

        {/* Subtle Dark Editorial Gradient Overlay for Warm Ivory & Champagne Legibility */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#191511]/82 via-[#211C17]/48 to-[#191511]/12"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#191511]/55 via-transparent to-[#191511]/20"
        />

        {/* Layered Editorial Hero Content */}
        <div className="relative z-10 flex flex-1 flex-col justify-center px-6 py-10 sm:px-12 sm:py-14 lg:px-16 lg:py-16">
          <div className="max-w-2xl">
            <p className="text-[11px] sm:text-xs font-medium tracking-[0.22em] text-[#E6C794] uppercase">
              THE ART OF THOUGHTFUL GATHERINGS
            </p>

            <h1 className="font-editorial mt-4 text-4xl sm:text-6xl lg:text-[64px] font-semibold tracking-tight leading-[1.04] text-[#FFFDF8] drop-shadow-xs">
              <span className="block">Every Seat.</span>
              <span className="block">A Story.</span>
              <span className="block text-[#F2DEC0]">A Celebration.</span>
            </h1>

            <p className="mt-5 max-w-lg text-sm sm:text-base font-normal leading-relaxed text-[#F7F3EA]/90">
              Thoughtfully designed seating for beautifully unforgettable gatherings. Bring families
              together, honour every guest, and make every celebration feel effortless.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                type="button"
                onClick={() => navigateTo('seating-plan')}
                className="group inline-flex min-h-[44px] items-center gap-2.5 rounded-lg border border-[#E6C794]/55 bg-[#B68A50] px-5 py-2.5 text-sm font-medium text-[#FFFDF8] transition-all duration-200 hover:bg-[#9C733E] hover:border-[#E6C794] whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#FFFDF8]"
              >
                <span>Discover Your Seating Plan</span>
                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-0.5" />
              </button>

              <button
                type="button"
                onClick={() => navigateTo('venue')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#F7F3EA]/40 bg-[#1B1713]/30 px-5 py-2.5 text-sm font-medium text-[#FFFDF8] backdrop-blur-xs transition-all duration-200 hover:border-[#E6C794]/80 hover:bg-[#FFFDF8]/15 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[#FFFDF8]"
              >
                <Compass className="h-4 w-4 text-[#E6C794]" />
                <span>Explore the Experience</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* 4-Column KPI Strip (clean, tabular-nums, hairline dividers) */}
      <section aria-label="Celebration Seating Summary" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5">
          <p className="text-xs font-medium text-[#8D7B68]">Active Guests</p>
          <p className="mt-2 font-editorial text-3xl font-semibold text-[#302C27] tabular-nums">
            {activeGuestCount}
          </p>
          <p className="mt-1 text-xs text-[#8D7B68] tabular-nums">
            {seatedCount} seated · {evaluation.unassignedGuests.length} awaiting table
          </p>
        </div>

        <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5">
          <p className="text-xs font-medium text-[#8D7B68]">Configured Tables</p>
          <p className="mt-2 font-editorial text-3xl font-semibold text-[#302C27] tabular-nums">
            {totalTables}
          </p>
          <p className="mt-1 text-xs text-[#8D7B68] tabular-nums">
            {totalSeats} total seats · {activeWedding.venue.areas.length} areas
          </p>
        </div>

        <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5">
          <p className="text-xs font-medium text-[#8D7B68]">Available Seats</p>
          <p className="mt-2 font-editorial text-3xl font-semibold text-[#302C27] tabular-nums">
            {availableSeats}
          </p>
          <p className="mt-1 text-xs text-[#8D7B68] tabular-nums">
            {accessibilityCount} accessibility · {dietarySpecialCount} specialty diets
          </p>
        </div>

        <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5">
          <p className="text-xs font-medium text-[#8D7B68]">Seating Completion</p>
          <p className="mt-2 font-editorial text-3xl font-semibold text-[#35463D] tabular-nums">
            {completionPct}%
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#EAE0CE]">
            <div
              className="h-full bg-[#B68A50] transition-all duration-300"
              style={{ width: `${completionPct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Main Content Split: Seating Overview & Quick Actions / Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left 7 cols: Area-by-Area Seating Overview */}
        <section className="lg:col-span-7 rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6">
          <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#D9C5A5]/60">
            <div>
              <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
                Seating Overview by Area
              </h2>
              <p className="text-xs text-[#8D7B68] mt-0.5">
                Live occupancy across {activeWedding.venue.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('venue')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B68A50] hover:text-[#9C733E] whitespace-nowrap"
            >
              <span>Edit Venue</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {activeWedding.venue.areas.length === 0 ? (
            <div className="py-10 text-center">
              <p className="font-editorial text-xl font-semibold text-[#302C27]">
                No Seating Areas Added Yet
              </p>
              <p className="mt-1 text-xs text-[#8D7B68]">
                Configure venue areas and tables to begin mapping occupancy.
              </p>
              <button
                type="button"
                onClick={() => navigateTo('venue')}
                className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#35463D] px-4 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
              >
                Open Venue Editor
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#D9C5A5]/50 mt-2">
              {activeWedding.venue.areas.map((area) => {
                const areaTables = activeWedding.venue.tables.filter((t) => t.areaId === area.id);
                const areaCap = areaTables.reduce((acc, t) => acc + t.capacity, 0);
                const areaTableIds = new Set(areaTables.map((t) => t.id));
                const areaSeated = evaluation.activeGuests.filter(
                  (g) => g.assignedTableId && areaTableIds.has(g.assignedTableId)
                ).length;
                const pct =
                  areaCap > 0 ? Math.min(100, Math.round((areaSeated / areaCap) * 100)) : 0;

                return (
                  <div key={area.id} className="py-4 first:pt-3 last:pb-1">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-[#302C27]">{area.name}</p>
                        <p className="text-xs text-[#8D7B68] mt-0.5">
                          {area.ambience} · {areaTables.length} table(s) ·{' '}
                          {area.isStepFree ? 'Step-free access' : 'Heritage steps'}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-sm font-medium text-[#302C27] tabular-nums">
                          {areaSeated} / {areaCap}
                        </p>
                        <p className="text-xs text-[#8D7B68] tabular-nums">{pct}% occupied</p>
                      </div>
                    </div>
                    <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#F7F3EA]">
                      <div
                        className="h-full rounded-full bg-[#35463D] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Venue Comfort & Step-Free Strip */}
          <div className="mt-5 pt-4 border-t border-[#D9C5A5]/60 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[#302C27]">
              <span className="inline-flex items-center gap-1.5 text-[#2E6B4E] font-medium tabular-nums">
                <Accessibility className="h-3.5 w-3.5" />
                {stepFreeTablesCount}/{totalTables} step-free
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#8C6126] tabular-nums">
                <Flame className="h-3.5 w-3.5 text-[#B68A50]" />
                {warmTablesCount} warm
              </span>
              <span className="text-[#8D7B68] tabular-nums">{neutralTablesCount} neutral</span>
              <span className="inline-flex items-center gap-1.5 text-[#35463D] tabular-nums">
                <Wind className="h-3.5 w-3.5 text-[#54756B]" />
                {draughtyTablesCount} draughty
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('venue')}
              className="font-medium text-[#35463D] hover:text-[#B68A50] whitespace-nowrap"
            >
              Paint Zones →
            </button>
          </div>

          {/* Conflict & Readiness Strip */}
          <div className="mt-6 pt-5 border-t border-[#D9C5A5]/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle
                className={`h-5 w-5 shrink-0 mt-0.5 ${
                  evaluation.conflicts.length > 0 || evaluation.unassignedGuests.length > 0
                    ? 'text-[#B4691E]'
                    : 'text-[#2E6B4E]'
                }`}
              />
              <div>
                <p className="text-sm font-medium text-[#302C27]">
                  {evaluation.conflicts.length === 0 && evaluation.unassignedGuests.length === 0
                    ? 'All rules satisfied and every guest is seated'
                    : `${evaluation.conflicts.length} seating conflict(s) and ${evaluation.unassignedGuests.length} unassigned guest(s)`}
                </p>
                <p className="text-xs text-[#8D7B68] mt-0.5 tabular-nums">
                  {evaluation.rulesSatisfied} of {evaluation.rulesEvaluated} active seating rules
                  satisfied
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigateTo('repair-review')}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap shrink-0"
            >
              Review & Repair
            </button>
          </div>
        </section>

        {/* Right 5 cols: Quick Actions + Recent Activity */}
        <div className="lg:col-span-5 space-y-6">
          <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6">
            <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
              Planner Workspace
            </h2>
            <p className="text-xs text-[#8D7B68] mt-0.5">
              Jump directly to any planning stage
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2.5">
              {[
                { label: 'Venue & Tables', icon: MapPin, target: 'venue' as const },
                { label: 'Guest List', icon: Users, target: 'guests' as const },
                { label: 'Seating Rules', icon: Scale, target: 'rules' as const },
                { label: 'Share & Print', icon: Share2, target: 'share-export' as const },
              ].map((action) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.target}
                    type="button"
                    onClick={() => navigateTo(action.target)}
                    className="flex items-center gap-2.5 rounded-lg border border-[#D9C5A5]/80 bg-[#F7F3EA]/55 px-3.5 py-3 text-left text-xs font-medium text-[#302C27] transition-colors hover:border-[#B68A50] hover:bg-[#F7F3EA]"
                  >
                    <Icon className="h-4 w-4 text-[#B68A50] shrink-0" />
                    <span className="truncate">{action.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-6">
            <h2 className="font-editorial text-2xl font-semibold text-[#302C27]">
              Recent Activity
            </h2>
            <div className="mt-4 divide-y divide-[#D9C5A5]/50">
              {activeWedding.activities.slice(0, 5).map((act) => (
                <div key={act.id} className="py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => navigateTo(act.section)}
                      className="text-xs font-semibold text-[#35463D] hover:text-[#B68A50] text-left"
                    >
                      {act.action}
                    </button>
                    <span className="text-[11px] text-[#8D7B68] whitespace-nowrap">
                      {act.timestamp}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#8D7B68] leading-relaxed">{act.detail}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
