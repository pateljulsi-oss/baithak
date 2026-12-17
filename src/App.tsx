import React, { useState } from 'react';
import { BaithakProvider, useBaithak } from './context/BaithakContext';
import { TopHeader } from './components/layout/TopHeader';
import { ToastContainer } from './components/ui/ToastContainer';
import { WorkspaceSkeleton } from './components/ui/StateViews';
import { DashboardPage } from './pages/DashboardPage';
import { VenuePage } from './pages/VenuePage';
import { GuestsPage } from './pages/GuestsPage';
import { RulesPage } from './pages/RulesPage';
import { SolverPage } from './pages/SolverPage';
import { SeatingPlanPage } from './pages/SeatingPlanPage';
import { RepairReviewPage } from './pages/RepairReviewPage';
import { ShareExportPage } from './pages/ShareExportPage';
import { NavSection } from './types/baithak';

const SECTION_COMPONENTS: Array<{ id: NavSection; Component: React.FC }> = [
  { id: 'dashboard', Component: DashboardPage },
  { id: 'venue', Component: VenuePage },
  { id: 'guests', Component: GuestsPage },
  { id: 'rules', Component: RulesPage },
  { id: 'solver', Component: SolverPage },
  { id: 'seating-plan', Component: SeatingPlanPage },
  { id: 'repair-review', Component: RepairReviewPage },
  { id: 'share-export', Component: ShareExportPage },
];

const BaithakWorkspace: React.FC = () => {
  const { activeSection, isSwitchingWedding } = useBaithak();
  const [visitedSections, setVisitedSections] = useState<Set<NavSection>>(
    () => new Set([activeSection])
  );

  // Register newly visited section synchronously during render so React commits
  // the page in the same frame without a blank-screen render gap.
  if (!visitedSections.has(activeSection)) {
    setVisitedSections((prev) => {
      if (prev.has(activeSection)) return prev;
      const next = new Set(prev);
      next.add(activeSection);
      return next;
    });
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#F7F3EA] text-[#302C27]">
      <TopHeader />

      <main className="flex-1 px-4 py-6 sm:px-6 sm:py-8 xl:px-8">
        <div className="mx-auto max-w-[1360px]">
          {isSwitchingWedding ? (
            <WorkspaceSkeleton rows={5} />
          ) : (
            SECTION_COMPONENTS.map(({ id, Component }) => {
              if (!visitedSections.has(id)) return null;
              const isActive = activeSection === id;
              return (
                <div
                  key={id}
                  aria-hidden={!isActive}
                  className={isActive ? 'page-transition-enter' : 'hidden'}
                >
                  <Component />
                </div>
              );
            })
          )}
        </div>
      </main>

      <ToastContainer />
    </div>
  );
};

export default function App() {
  return (
    <BaithakProvider>
      <BaithakWorkspace />
    </BaithakProvider>
  );
}
