import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  LogIn,
  MapPin,
  Menu,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useBaithak } from '../../context/BaithakContext';
import { NavSection, WeddingProject } from '../../types/baithak';
import { Modal } from '../ui/Modal';
import { OrganiserAuthModal } from '../auth/OrganiserAuthModal';

export const PRIMARY_NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
}> = [
  { id: 'dashboard', label: 'Overview' },
  { id: 'venue', label: 'Venue' },
  { id: 'guests', label: 'Guests' },
  { id: 'rules', label: 'Rules' },
  { id: 'solver', label: 'Solver' },
  { id: 'seating-plan', label: 'Plan' },
  { id: 'repair-review', label: 'Repair' },
  { id: 'share-export', label: 'Export' },
];

export const TopHeader: React.FC = () => {
  const {
    weddings,
    activeWedding,
    activeSection,
    evaluation,
    backendConfigured,
    authSession,
    isSyncingBackend,
    refreshEventsFromBackend,
    navigateTo,
    selectWedding,
    createWedding,
    deleteWedding,
    resetDemoData,
  } = useBaithak();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [weddingMenuOpen, setWeddingMenuOpen] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<WeddingProject | null>(null);
  const [isDeletingWedding, setIsDeletingWedding] = useState(false);

  const [coupleNames, setCoupleNames] = useState('');
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [city, setCity] = useState('');
  const [venueName, setVenueName] = useState('');
  const [formError, setFormError] = useState('');

  const weddingMenuRef = useRef<HTMLDivElement>(null);
  const weddingTriggerRef = useRef<HTMLButtonElement>(null);
  const weddingMenuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const navContainerRef = useRef<HTMLElement>(null);
  const navButtonRefs = useRef<Partial<Record<NavSection, HTMLButtonElement | null>>>({});
  const activeSectionRef = useRef<NavSection>(activeSection);
  activeSectionRef.current = activeSection;

  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const issueCount = evaluation.conflicts.length + evaluation.unassignedGuests.length;
  const seatedCount = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;
  const isBackendSynced = Boolean(backendConfigured && authSession && activeWedding.ownerSub);

  const syncIndicatorToSection = useCallback((section: NavSection) => {
    const activeBtn = navButtonRefs.current[section];
    if (!activeBtn || activeBtn.offsetWidth === 0) return;
    const nextLeft = Math.round(activeBtn.offsetLeft * 100) / 100;
    const nextWidth = Math.round(activeBtn.offsetWidth * 100) / 100;
    setIndicator((prev) =>
      prev.ready && prev.left === nextLeft && prev.width === nextWidth
        ? prev
        : { left: nextLeft, width: nextWidth, ready: true }
    );
  }, []);

  useLayoutEffect(() => {
    syncIndicatorToSection(activeSection);
  }, [activeSection, syncIndicatorToSection]);

  useEffect(() => {
    let active = true;
    const syncLatest = () => {
      if (active) syncIndicatorToSection(activeSectionRef.current);
    };

    window.addEventListener('resize', syncLatest);
    document.fonts?.ready?.then(syncLatest);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && navContainerRef.current) {
      observer = new ResizeObserver(syncLatest);
      observer.observe(navContainerRef.current);
    }

    const rafId = window.requestAnimationFrame(syncLatest);

    return () => {
      active = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', syncLatest);
      observer?.disconnect();
    };
  }, [syncIndicatorToSection]);

  useEffect(() => {
    if (!weddingMenuOpen && !mobileMenuOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (weddingMenuOpen) {
          setWeddingMenuOpen(false);
          weddingTriggerRef.current?.focus();
        }
        if (mobileMenuOpen) {
          setMobileMenuOpen(false);
        }
      }
    };

    const handlePointerDownOutside = (e: PointerEvent) => {
      if (
        weddingMenuOpen &&
        weddingMenuRef.current &&
        !weddingMenuRef.current.contains(e.target as Node)
      ) {
        setWeddingMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointerdown', handlePointerDownOutside);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointerdown', handlePointerDownOutside);
    };
  }, [weddingMenuOpen, mobileMenuOpen]);

  const handleNavSelect = (id: NavSection) => {
    setMobileMenuOpen(false);
    setWeddingMenuOpen(false);
    navigateTo(id);
  };

  const handleToggleWeddingMenu = () => {
    setMobileMenuOpen(false);
    setWeddingMenuOpen((prev) => !prev);
  };

  const handleSelectWedding = (weddingId: string) => {
    setWeddingMenuOpen(false);
    setMobileMenuOpen(false);
    selectWedding(weddingId);
  };

  const handleOpenNewWeddingModal = () => {
    setWeddingMenuOpen(false);
    setMobileMenuOpen(false);
    setFormError('');
    setNewModalOpen(true);
  };

  const handleRequestDeleteWedding = (target: WeddingProject) => {
    setWeddingMenuOpen(false);
    setMobileMenuOpen(false);
    setDeleteConfirmTarget(target);
  };

  const handleConfirmDeleteWedding = async () => {
    if (!deleteConfirmTarget) return;
    setIsDeletingWedding(true);
    try {
      await deleteWedding(deleteConfirmTarget.id);
      setDeleteConfirmTarget(null);
    } finally {
      setIsDeletingWedding(false);
    }
  };

  const handleResetDemo = () => {
    setWeddingMenuOpen(false);
    setMobileMenuOpen(false);
    resetDemoData();
  };

  const handleWeddingTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!weddingMenuOpen) {
        setWeddingMenuOpen(true);
      }
      window.requestAnimationFrame(() => {
        const items = weddingMenuItemRefs.current.filter(
          (el): el is HTMLButtonElement => Boolean(el && el.isConnected)
        );
        if (items.length > 0) {
          const target = e.key === 'ArrowUp' ? items[items.length - 1] : items[0];
          target?.focus();
        }
      });
    }
  };

  const handleWeddingMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = weddingMenuItemRefs.current.filter(
      (el): el is HTMLButtonElement => Boolean(el && el.isConnected)
    );
    if (items.length === 0) return;
    const currentIndex = items.findIndex((el) => el === document.activeElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % items.length : 0;
      items[nextIndex].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIndex =
        currentIndex >= 0 ? (currentIndex - 1 + items.length) % items.length : items.length - 1;
      items[prevIndex].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1].focus();
    } else if (e.key === 'Tab') {
      setWeddingMenuOpen(false);
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!coupleNames.trim() || !venueName.trim()) {
      setFormError('Please provide both the couple names and the venue name.');
      return;
    }
    createWedding({
      coupleNames,
      eventTitle: eventTitle.trim() || 'Wedding Reception Banquet',
      eventDate: eventDate.trim() || 'December 2026',
      city: city.trim() || 'Udaipur, Rajasthan',
      venueName,
    });
    setCoupleNames('');
    setEventTitle('');
    setEventDate('');
    setCity('');
    setVenueName('');
    setFormError('');
    setNewModalOpen(false);
  };

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[#2A3830] bg-[#35463D] text-[#F7F3EA] no-print">
        {/* ROW 1: Branding (Left) + Auth & Wedding Selector (Right) */}
        <div className="mx-auto flex w-full max-w-[1360px] items-center justify-between gap-3 px-3 py-3 sm:px-6 sm:pt-4 sm:pb-3.5 xl:px-8">
          <button
            type="button"
            onClick={() => handleNavSelect('dashboard')}
            className="group min-w-0 text-left focus-visible:outline-2 focus-visible:outline-[#E6C794] rounded-sm shrink-0 cursor-pointer"
          >
            <span className="font-editorial block text-xl sm:text-[26px] font-semibold tracking-[0.16em] leading-none text-[#FFFDF8] transition-colors duration-200 group-hover:text-[#E6C794]">
              BAITHAK
            </span>
            <span className="mt-1.5 block text-[8px] sm:text-[10px] font-medium tracking-[0.11em] sm:tracking-[0.2em] text-[#D9C5A5]/85 uppercase whitespace-nowrap">
              THE ART OF THOUGHTFUL GATHERINGS
            </span>
          </button>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {backendConfigured && (
              <button
                type="button"
                onClick={() => {
                  setWeddingMenuOpen(false);
                  setMobileMenuOpen(false);
                  setAuthModalOpen(true);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#D9C5A5]/30 bg-[#2A3830]/80 px-2.5 sm:px-3 text-xs font-medium text-[#FFFDF8] transition-colors hover:border-[#E6C794]/60 hover:bg-[#2A3830] whitespace-nowrap cursor-pointer"
              >
                {authSession ? (
                  <>
                    <User className="h-3.5 w-3.5 text-[#E6C794]" />
                    <span className="hidden sm:inline max-w-[140px] truncate">
                      {authSession.email}
                    </span>
                    <span className="sm:hidden">Account</span>
                  </>
                ) : (
                  <>
                    <LogIn className="h-3.5 w-3.5 text-[#E6C794]" />
                    <span>Sign In</span>
                  </>
                )}
              </button>
            )}

            <div className="relative" ref={weddingMenuRef}>
              <button
                ref={weddingTriggerRef}
                id="wedding-selector-button"
                type="button"
                onClick={handleToggleWeddingMenu}
                onKeyDown={handleWeddingTriggerKeyDown}
                aria-expanded={weddingMenuOpen}
                aria-haspopup="menu"
                aria-controls="wedding-selector-menu"
                aria-label="My Celebrations — switch or add celebration"
                className="inline-flex h-9 items-center gap-2 rounded-md border border-[#D9C5A5]/30 bg-[#2A3830]/80 px-2.5 sm:px-3.5 text-xs font-medium text-[#FFFDF8] transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-[#E6C794]/60 hover:bg-[#2A3830] focus-visible:outline-2 focus-visible:outline-[#E6C794] whitespace-nowrap cursor-pointer"
              >
                <span>My Celebrations</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 shrink-0 text-[#D9C5A5] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    weddingMenuOpen ? 'rotate-180 text-[#E6C794]' : ''
                  }`}
                />
              </button>

              <div
                id="wedding-selector-menu"
                role="menu"
                aria-labelledby="wedding-selector-button"
                aria-hidden={!weddingMenuOpen}
                onKeyDown={handleWeddingMenuKeyDown}
                className={`absolute right-0 z-50 mt-2 w-80 max-w-[calc(100vw-1.5rem)] origin-top-right rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4 text-[#302C27] shadow-xl transition-[opacity,transform,visibility] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                  weddingMenuOpen
                    ? 'visible pointer-events-auto translate-y-0 scale-100 opacity-100'
                    : 'invisible pointer-events-none -translate-y-1.5 scale-95 opacity-0'
                }`}
              >
                <div className="pb-3 border-b border-[#D9C5A5]/60 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-medium tracking-wider text-[#B68A50] uppercase">
                      Active Celebration
                    </p>
                    <span className="font-mono text-[10px] text-[#8D7B68]">
                      {isBackendSynced
                        ? `Cloud Rev v${activeWedding.revision ?? 1}`
                        : 'Local Preview'}
                    </span>
                  </div>
                  <p className="font-editorial text-xl font-semibold text-[#302C27] truncate">
                    {activeWedding.coupleNames}
                  </p>
                  <p className="text-xs text-[#8D7B68] truncate">{activeWedding.eventTitle}</p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-[#8D7B68]">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3 w-3 text-[#B68A50]" />
                      {activeWedding.eventDate}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3 w-3 text-[#B68A50]" />
                      {activeWedding.city}
                    </span>
                  </div>
                  <p className="pt-1 font-mono text-[11px] text-[#35463D] tabular-nums">
                    {seatedCount}/{evaluation.activeGuests.length} guests seated ·{' '}
                    {activeWedding.venue.tables.length} tables
                  </p>
                </div>

                <div className="py-3 border-b border-[#D9C5A5]/60 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[#8D7B68]">
                      Switch Celebration ({weddings.length})
                    </span>
                    {backendConfigured && authSession && (
                      <button
                        type="button"
                        disabled={isSyncingBackend}
                        onClick={() => void refreshEventsFromBackend()}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#35463D] hover:text-[#B68A50]"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>{isSyncingBackend ? 'Syncing' : 'Sync'}</span>
                      </button>
                    )}
                  </div>
                  <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
                    {weddings.map((w, idx) => {
                      const isCurrent = w.id === activeWedding.id;
                      return (
                        <button
                          key={w.id}
                          ref={(el) => {
                            weddingMenuItemRefs.current[idx] = el;
                          }}
                          role="menuitemradio"
                          aria-checked={isCurrent}
                          tabIndex={weddingMenuOpen ? 0 : -1}
                          type="button"
                          onClick={() => handleSelectWedding(w.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B68A50] ${
                            isCurrent
                              ? 'bg-[#35463D] text-[#FFFDF8] font-medium'
                              : 'text-[#302C27] hover:bg-[#F7F3EA]'
                          }`}
                        >
                          <div className="min-w-0">
                            <span className="block truncate">{w.coupleNames}</span>
                            <span
                              className={`block truncate text-[10px] ${
                                isCurrent ? 'text-[#D9C5A5]' : 'text-[#8D7B68]'
                              }`}
                            >
                              {w.eventDate} · {w.city}
                            </span>
                          </div>
                          {isCurrent && <Check className="h-3.5 w-3.5 text-[#E6C794] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 flex flex-col gap-2">
                  <button
                    ref={(el) => {
                      weddingMenuItemRefs.current[weddings.length] = el;
                    }}
                    role="menuitem"
                    tabIndex={weddingMenuOpen ? 0 : -1}
                    type="button"
                    onClick={handleOpenNewWeddingModal}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#35463D] px-3 py-2 text-xs font-medium text-[#FFFDF8] transition-colors duration-150 hover:bg-[#2A3830] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B68A50]"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#E6C794]" />
                    <span>Add New Celebration</span>
                  </button>
                  <button
                    ref={(el) => {
                      weddingMenuItemRefs.current[weddings.length + 1] = el;
                    }}
                    role="menuitem"
                    tabIndex={weddingMenuOpen ? 0 : -1}
                    type="button"
                    onClick={handleResetDemo}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#F7F3EA]/70 px-3 py-2 text-xs font-medium text-[#302C27] transition-colors duration-150 hover:bg-[#F7F3EA] hover:border-[#B68A50] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#B68A50]"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-[#B68A50]" />
                    <span>Reset Sample Data</span>
                  </button>
                  <button
                    ref={(el) => {
                      weddingMenuItemRefs.current[weddings.length + 2] = el;
                    }}
                    role="menuitem"
                    tabIndex={weddingMenuOpen ? 0 : -1}
                    type="button"
                    onClick={() => handleRequestDeleteWedding(activeWedding)}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#A93B32]/35 bg-[#FFFDF8] px-3 py-2 text-xs font-medium text-[#A93B32] transition-colors duration-150 hover:bg-[#A93B32]/8 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#A93B32]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Active Celebration</span>
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setWeddingMenuOpen(false);
                setMobileMenuOpen((prev) => !prev);
              }}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#D9C5A5]/30 bg-[#2A3830]/80 text-[#FFFDF8] transition-colors duration-200 hover:border-[#E6C794]/60 sm:hidden shrink-0 cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-4.5 w-4.5" /> : <Menu className="h-4.5 w-4.5" />}
            </button>
          </div>
        </div>

        {/* ROW 2: Centered Minimal Text-Only Horizontal Navigation */}
        <div className="hidden w-full sm:block border-t border-[#F7F3EA]/10">
          <div className="mx-auto w-full max-w-[1360px] px-4 sm:px-6 xl:px-8">
            <nav
              ref={navContainerRef}
              aria-label="Primary workspace navigation"
              className="relative mx-auto flex w-full items-center justify-center flex-nowrap gap-4 lg:gap-7 xl:gap-9"
            >
              {PRIMARY_NAV_ITEMS.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      navButtonRefs.current[item.id] = el;
                    }}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleNavSelect(item.id)}
                    className={`group relative shrink-0 cursor-pointer py-3 font-editorial text-[16px] md:text-[17px] font-medium tracking-[0.03em] leading-snug whitespace-nowrap transition-colors duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-[#E6C794] ${
                      isActive
                        ? 'text-[#FFFDF8]'
                        : 'text-[#F7F3EA]/75 hover:text-[#F2DEC0]'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 bottom-0 h-[1.5px] origin-center bg-[#E6C794]/45 transition-[transform,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                        isActive
                          ? 'scale-x-0 opacity-0'
                          : 'scale-x-0 opacity-0 group-hover:scale-x-100 group-hover:opacity-100'
                      }`}
                    />
                    {!indicator.ready && isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#E6C794]"
                      />
                    )}
                  </button>
                );
              })}

              {indicator.ready && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute bottom-0 left-0 h-[1.5px] bg-[#E6C794] will-change-[transform,width] transition-[transform,width] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                  style={{
                    width: `${indicator.width}px`,
                    transform: `translate3d(${indicator.left}px, 0, 0)`,
                  }}
                />
              )}
            </nav>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      <div
        className={`fixed inset-0 z-40 sm:hidden no-print transition-[opacity,visibility] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          mobileMenuOpen
            ? 'visible pointer-events-auto opacity-100'
            : 'invisible pointer-events-none opacity-0'
        }`}
        aria-hidden={!mobileMenuOpen}
        role="dialog"
        aria-modal="true"
        aria-label="Mobile navigation"
      >
        <div
          className="fixed inset-0 bg-[#1F1C18]/55 backdrop-blur-[1px]"
          onClick={() => setMobileMenuOpen(false)}
        />

        <div
          className={`fixed inset-y-0 right-0 z-50 flex w-76 max-w-[85vw] flex-col justify-between bg-[#35463D] text-[#F7F3EA] shadow-2xl transition-transform duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-y-auto ${
            mobileMenuOpen ? 'translate-x-0' : 'translate-x-full'
          }`}
        >
          <div>
            <div className="flex items-center justify-between border-b border-[#F7F3EA]/12 px-5 py-4">
              <div>
                <span className="font-editorial block text-xl font-semibold tracking-[0.16em] text-[#FFFDF8]">
                  BAITHAK
                </span>
                <span className="mt-0.5 block text-[9px] tracking-[0.18em] text-[#D9C5A5] uppercase">
                  THE ART OF THOUGHTFUL GATHERINGS
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-md p-2 text-[#D9C5A5] hover:text-[#FFFDF8] cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <nav aria-label="Mobile workspace navigation" className="px-5 py-4 space-y-1">
              {PRIMARY_NAV_ITEMS.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleNavSelect(item.id)}
                    className={`flex min-h-[42px] w-full items-center justify-between border-b border-[#F7F3EA]/8 py-2.5 font-editorial text-[17px] font-medium tracking-[0.03em] transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none cursor-pointer ${
                      isActive
                        ? 'text-[#FFFDF8]'
                        : 'text-[#F7F3EA]/75 hover:text-[#F2DEC0]'
                    }`}
                  >
                    <span
                      className={
                        isActive
                          ? 'border-b-2 border-[#E6C794] pb-0.5 transition-colors duration-200'
                          : 'pb-0.5'
                      }
                    >
                      {item.label}
                    </span>
                    {item.id === 'repair-review' && issueCount > 0 && (
                      <span className="font-mono text-xs text-[#E7B675] tabular-nums">
                        {issueCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="border-t border-[#F7F3EA]/12 px-5 py-4 space-y-2.5">
            {backendConfigured && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setAuthModalOpen(true);
                }}
                className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md border border-[#E6C794]/40 px-3 py-2 text-xs font-medium text-[#FFFDF8] cursor-pointer"
              >
                <User className="h-3.5 w-3.5 text-[#E6C794]" />
                <span>{authSession ? authSession.email : 'Sign In'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenNewWeddingModal}
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md bg-[#2A3830] border border-[#D9C5A5]/25 px-3 py-2 text-xs font-medium text-[#FFFDF8] transition-colors hover:border-[#E6C794]/60 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 text-[#E6C794]" />
              <span>Add New Celebration</span>
            </button>
            <button
              type="button"
              onClick={handleResetDemo}
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md border border-[#F7F3EA]/15 px-3 py-2 text-xs font-medium text-[#D9C5A5] transition-colors hover:border-[#B68A50]/50 hover:text-[#FFFDF8] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Sample Data</span>
            </button>
            <button
              type="button"
              onClick={() => handleRequestDeleteWedding(activeWedding)}
              className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-md border border-[#A93B32]/50 px-3 py-2 text-xs font-medium text-[#F2DEC0] transition-colors hover:bg-[#A93B32]/30 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Celebration</span>
            </button>
          </div>
        </div>
      </div>

      {/* New Wedding Celebration Modal */}
      <Modal
        isOpen={newModalOpen}
        onClose={() => setNewModalOpen(false)}
        title="New Wedding Celebration"
        subtitle="Create an independent workspace for another couple or reception event."
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          {formError && (
            <p className="rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
              {formError}
            </p>
          )}
          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">
              Couple Names *
            </label>
            <input
              type="text"
              value={coupleNames}
              onChange={(e) => setCoupleNames(e.target.value)}
              placeholder="e.g., Tara & Vikram"
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Event Title
              </label>
              <input
                type="text"
                value={eventTitle}
                onChange={(e) => setEventTitle(e.target.value)}
                placeholder="e.g., Sangeet & Reception"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Celebration Date
              </label>
              <input
                type="text"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                placeholder="e.g., January 18, 2027"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Primary Venue Name *
              </label>
              <input
                type="text"
                value={venueName}
                onChange={(e) => setVenueName(e.target.value)}
                placeholder="e.g., Taj Falaknuma Courtyard"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                City &amp; State
              </label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="e.g., Hyderabad, Telangana"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setNewModalOpen(false)}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#35463D] px-5 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              Create Celebration
            </button>
          </div>
        </form>
      </Modal>

      {/* Confirm Irreversible Event Deletion Modal */}
      <Modal
        isOpen={Boolean(deleteConfirmTarget)}
        onClose={() => {
          if (!isDeletingWedding) setDeleteConfirmTarget(null);
        }}
        title="Delete Celebration"
        subtitle="Permanent data removal requires confirmation."
        maxWidthClass="max-w-md"
      >
        {deleteConfirmTarget && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#A93B32]/35 bg-[#A93B32]/6 p-4 flex items-start gap-3">
              <AlertTriangle className="h-5 w-5 text-[#A93B32] shrink-0 mt-0.5" />
              <div className="text-xs text-[#302C27] space-y-1 leading-relaxed">
                <p className="font-semibold text-[#A93B32]">
                  Delete &ldquo;{deleteConfirmTarget.coupleNames}&rdquo;?
                </p>
                <p>
                  This permanently deletes the celebration ({deleteConfirmTarget.eventTitle}), all
                  guest and household records, seating rules, immutable plan versions, and revokes
                  any active public Find-My-Table links.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={isDeletingWedding}
                onClick={() => setDeleteConfirmTarget(null)}
                className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeletingWedding}
                onClick={() => void handleConfirmDeleteWedding()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#A93B32] px-4 py-2 text-sm font-medium text-[#FFFDF8] hover:opacity-90 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
                <span>{isDeletingWedding ? 'Deleting...' : 'Permanently Delete'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      <OrganiserAuthModal isOpen={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </>
  );
};