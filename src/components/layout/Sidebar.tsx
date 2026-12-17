import React, { useEffect } from 'react';
import {
  AlertTriangle,
  Compass,
  Grid,
  LayoutDashboard,
  MapPin,
  RotateCcw,
  Scale,
  Share2,
  Users,
  X,
} from 'lucide-react';
import { useBaithak } from '../../context/BaithakContext';
import { NavSection } from '../../types/baithak';
import { ImageWithFallback } from '../ui/ImageWithFallback';

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const SETUP_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'venue', label: 'Venue & Tables', icon: MapPin },
  { id: 'guests', label: 'Guest Directory', icon: Users },
  { id: 'rules', label: 'Seating Rules', icon: Scale },
];

const STUDIO_ITEMS: Array<{
  id: NavSection;
  label: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: 'solver', label: 'Seating Solver', icon: Compass },
  { id: 'seating-plan', label: 'Seating Plan', icon: Grid },
  { id: 'repair-review', label: 'Repair & Review', icon: AlertTriangle },
  { id: 'share-export', label: 'Share & Export', icon: Share2 },
];

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen, onCloseMobile }) => {
  const { activeSection, navigateTo, activeWedding, evaluation, resetDemoData } = useBaithak();

  useEffect(() => {
    if (!mobileOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mobileOpen, onCloseMobile]);

  const issueCount = evaluation.conflicts.length + evaluation.unassignedGuests.length;
  const seatedCount = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;

  const handleSelect = (id: NavSection) => {
    navigateTo(id);
    onCloseMobile();
  };

  const renderNavGroup = (
    heading: string,
    items: Array<{ id: NavSection; label: string; icon: React.FC<{ className?: string }> }>
  ) => (
    <div className="space-y-1">
      <p className="px-3.5 pb-1 text-[11px] font-medium tracking-wider text-[#D9C5A5]/70">
        {heading}
      </p>
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = activeSection === item.id;
        const trailingCount =
          item.id === 'guests'
            ? evaluation.activeGuests.length
            : item.id === 'venue'
            ? activeWedding.venue.tables.length
            : item.id === 'repair-review' && issueCount > 0
            ? issueCount
            : null;

        return (
          <button
            key={item.id}
            type="button"
            aria-current={isActive ? 'page' : undefined}
            onClick={() => handleSelect(item.id)}
            className={`group flex min-h-[42px] w-full items-center justify-between rounded-lg px-3.5 py-2.5 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#B68A50] ${
              isActive
                ? 'bg-[#2A3830] text-[#FFFDF8] ring-1 ring-[#B68A50]/60'
                : 'text-[#F7F3EA]/82 hover:bg-[#2A3830]/65 hover:text-[#FFFDF8]'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Icon
                className={`h-4 w-4 shrink-0 transition-colors ${
                  isActive ? 'text-[#B68A50]' : 'text-[#D9C5A5]/80 group-hover:text-[#D9C5A5]'
                }`}
              />
              <span className="truncate whitespace-nowrap">{item.label}</span>
            </span>
            {trailingCount !== null && (
              <span
                className={`font-mono text-xs tabular-nums ${
                  item.id === 'repair-review' && issueCount > 0
                    ? 'text-[#E7B675]'
                    : 'text-[#D9C5A5]/75'
                }`}
              >
                {trailingCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );

  const sidebarBody = (
    <div className="flex h-full flex-col justify-between bg-[#35463D] text-[#F7F3EA] overflow-y-auto">
      <div>
        {/* Brand Header */}
        <div className="flex items-center justify-between border-b border-[#F7F3EA]/12 px-6 py-5">
          <div>
            <button
              type="button"
              onClick={() => handleSelect('dashboard')}
              className="text-left focus-visible:outline-2 focus-visible:outline-[#B68A50]"
            >
              <span className="font-editorial block text-2xl font-semibold tracking-[0.14em] text-[#FFFDF8]">
                BAITHAK
              </span>
              <span className="mt-0.5 block text-[11px] tracking-wide text-[#D9C5A5]">
                Thoughtful Seating. Beautiful Celebrations.
              </span>
            </button>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="rounded-lg p-2.5 text-[#D9C5A5] hover:bg-[#2A3830] hover:text-[#FFFDF8] lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Active Celebration Summary */}
        <div className="border-b border-[#F7F3EA]/12 px-6 py-4">
          <p className="text-[11px] font-medium tracking-wider text-[#D9C5A5]">
            Active Celebration
          </p>
          <p className="font-editorial mt-1 text-xl font-semibold text-[#FFFDF8] truncate">
            {activeWedding.coupleNames}
          </p>
          <p className="mt-0.5 text-xs text-[#D9C5A5]/85 truncate">
            {activeWedding.eventDate} · {activeWedding.city}
          </p>
          <p className="mt-2 font-mono text-[11px] text-[#E6C794] tabular-nums">
            {seatedCount}/{evaluation.activeGuests.length} guests seated ·{' '}
            {activeWedding.venue.tables.length} tables
          </p>
        </div>

        {/* Navigation Links */}
        <nav aria-label="Main workspace navigation" className="px-3 py-4 space-y-5">
          {renderNavGroup('Celebration Setup', SETUP_ITEMS)}
          <div className="mx-3 border-t border-[#F7F3EA]/10" />
          {renderNavGroup('Seating Studio', STUDIO_ITEMS)}
        </nav>
      </div>

      {/* Planner Profile & Demo Reset */}
      <div className="border-t border-[#F7F3EA]/12 px-5 py-4 space-y-3">
        <div className="flex items-center gap-3">
          <ImageWithFallback
            src="/src/assets/images/planner_portrait_1797432716570.jpg"
            alt={activeWedding.plannerName}
            className="h-9 w-9 rounded-full object-cover border border-[#B68A50]/60 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-sm font-medium text-[#FFFDF8] truncate">
              {activeWedding.plannerName}
            </p>
            <p className="text-xs text-[#D9C5A5]/80 truncate">{activeWedding.plannerRole}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={resetDemoData}
          className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-lg border border-[#F7F3EA]/15 px-3 py-2 text-xs font-medium text-[#D9C5A5] transition-colors hover:border-[#B68A50]/50 hover:bg-[#2A3830] hover:text-[#FFFDF8] focus-visible:outline-2 focus-visible:outline-[#B68A50]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset Sample Data</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Static Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:block lg:w-[264px] border-r border-[#2A3830] no-print">
        {sidebarBody}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 flex lg:hidden no-print"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile navigation"
        >
          <div
            className="fixed inset-0 bg-[#302C27]/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-50 w-72 max-w-[85vw] h-full shadow-xl">{sidebarBody}</div>
        </div>
      )}
    </>
  );
};
