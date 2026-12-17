import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SEED_WEDDINGS } from '../data/seedData';
import {
  evaluateSeatingPlan,
  EvaluationResult,
  isGuestActiveForSeating,
  needsStepFree,
} from '../engine/seatingSolver';
import {
  BaithakApiError,
  createBaithakServices,
  createSnapshotFromWedding,
} from '../services/baithakApi';
import {
  ActivityItem,
  Guest,
  NavSection,
  RepairProposal,
  SeatingArea,
  SeatingRule,
  SeatingTable,
  SeatingVersion,
  ThermalZone,
  ToastMessage,
  Venue,
  WeddingProject,
} from '../types/baithak';

const STORAGE_KEY = 'baithak_workspace_v1';

interface PersistedWorkspace {
  weddings: WeddingProject[];
  activeWeddingId: string;
}

interface BaithakContextValue {
  weddings: WeddingProject[];
  activeWedding: WeddingProject;
  activeSection: NavSection;
  sectionHistory: NavSection[];
  evaluation: EvaluationResult;
  toasts: ToastMessage[];
  isSolving: boolean;
  isSwitchingWedding: boolean;

  navigateTo: (section: NavSection) => void;
  navigateBack: () => void;
  selectWedding: (weddingId: string) => void;
  createWedding: (payload: {
    coupleNames: string;
    eventTitle: string;
    eventDate: string;
    city: string;
    venueName: string;
  }) => void;
  resetDemoData: () => void;

  dismissToast: (id: string) => void;
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;

  // Venue & Table CRUD + Zone Painting
  updateVenueDetails: (patch: Partial<Omit<Venue, 'areas' | 'tables'>>) => void;
  addArea: (area: Omit<SeatingArea, 'id'>) => void;
  updateArea: (areaId: string, patch: Partial<SeatingArea>) => void;
  deleteArea: (areaId: string) => void;
  addTable: (table: Omit<SeatingTable, 'id'>) => void;
  updateTable: (tableId: string, patch: Partial<SeatingTable>) => void;
  deleteTable: (tableId: string) => void;
  paintZoneCell: (cellKey: string, zone: ThermalZone) => void;
  paintTableZone: (tableId: string, zone: ThermalZone) => void;
  moveTableGridPos: (tableId: string, col: number, row: number) => void;
  resetVenueZones: () => void;

  // Guest CRUD & Seating Assignment
  addGuest: (guest: Omit<Guest, 'id'>) => void;
  importGuests: (guests: Omit<Guest, 'id'>[], fileName?: string) => void;
  updateGuest: (guestId: string, patch: Partial<Guest>) => void;
  deleteGuest: (guestId: string) => void;
  assignGuestToTable: (
    guestId: string,
    tableId: string | null,
    reason?: string,
    options?: { preventInvalid?: boolean }
  ) => boolean;
  swapGuests: (
    guestAId: string,
    guestBId: string,
    options?: { preventInvalid?: boolean }
  ) => boolean;
  toggleGuestLock: (guestId: string) => void;
  clearAllUnlockedAssignments: () => void;

  // Rules CRUD
  addRule: (rule: Omit<SeatingRule, 'id'>) => void;
  updateRule: (ruleId: string, patch: Partial<SeatingRule>) => void;
  toggleRule: (ruleId: string) => void;
  deleteRule: (ruleId: string) => void;

  // Solver
  executeSolver: (mode: 'respect_locks' | 'full_reoptimize') => Promise<void>;

  // Stage 2 & 3: Repair Mode, Version History & API State (via BaithakServices adapters)
  backendConfigured: boolean;
  backendBaseUrl?: string;
  apiError: string | null;
  clearApiError: () => void;
  repairProposal: RepairProposal | null;
  isGeneratingRepair: boolean;
  isSavingVersion: boolean;
  isRestoringVersion: boolean;
  generateRepairProposal: (
    mode?: 'respect_locks' | 'full_reoptimize',
    baselineVersionId?: string
  ) => Promise<void>;
  applyRepairProposal: () => void;
  discardRepairProposal: () => void;
  versions: SeatingVersion[];
  saveVersionSnapshot: (label?: string, source?: SeatingVersion['source']) => Promise<void>;
  restoreVersionSnapshot: (versionId: string) => Promise<void>;
}

const BaithakContext = createContext<BaithakContextValue | null>(null);

const VALID_SECTIONS: ReadonlySet<NavSection> = new Set([
  'dashboard',
  'venue',
  'guests',
  'rules',
  'solver',
  'seating-plan',
  'repair-review',
  'share-export',
]);

function parseSectionFromHash(): NavSection {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').trim() as NavSection;
  return VALID_SECTIONS.has(raw) ? raw : 'dashboard';
}

const GRID_ROWS = 5;
const GRID_COLS = 8;

function createId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function resolveTableGridPositions(tables: SeatingTable[]): Map<string, SeatingTable> {
  const map = new Map<string, SeatingTable>();
  const occupiedKeys = new Set<string>();

  tables.forEach((tbl, idx) => {
    let col = tbl.gridPos?.col ?? (idx * 2) % GRID_COLS;
    let row = tbl.gridPos?.row ?? Math.min(GRID_ROWS - 1, Math.floor((idx * 2) / GRID_COLS));

    col = Math.max(0, Math.min(GRID_COLS - 1, col));
    row = Math.max(0, Math.min(GRID_ROWS - 1, row));

    let key = `${row}-${col}`;
    if (occupiedKeys.has(key)) {
      outer: for (let r = 0; r < GRID_ROWS; r++) {
        for (let c = 0; c < GRID_COLS; c++) {
          const candidate = `${r}-${c}`;
          if (!occupiedKeys.has(candidate)) {
            row = r;
            col = c;
            key = candidate;
            break outer;
          }
        }
      }
    }
    occupiedKeys.add(key);
    map.set(key, tbl);
  });
  return map;
}

function isValidWeddingProject(w: unknown): w is WeddingProject {
  if (!w || typeof w !== 'object') return false;
  const candidate = w as Partial<WeddingProject>;
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.coupleNames === 'string' &&
    Boolean(candidate.venue) &&
    Array.isArray(candidate.venue?.areas) &&
    Array.isArray(candidate.venue?.tables) &&
    Array.isArray(candidate.guests) &&
    Array.isArray(candidate.rules) &&
    Array.isArray(candidate.activities)
  );
}

function loadInitialWorkspace(): PersistedWorkspace {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedWorkspace;
      if (Array.isArray(parsed.weddings)) {
        const validWeddings = parsed.weddings.filter(isValidWeddingProject);
        if (validWeddings.length > 0) {
          const hasValidActive = validWeddings.some((w) => w.id === parsed.activeWeddingId);
          return {
            weddings: validWeddings,
            activeWeddingId: hasValidActive ? parsed.activeWeddingId : validWeddings[0].id,
          };
        }
      }
    }
  } catch {
    // Fallback to seed data if storage is unavailable or corrupted
  }
  return {
    weddings: SEED_WEDDINGS,
    activeWeddingId: SEED_WEDDINGS[0].id,
  };
}

function formatNowTime(): string {
  return `Today · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export const BaithakProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = useMemo(() => loadInitialWorkspace(), []);
  const initialSection = useMemo(() => parseSectionFromHash(), []);
  const services = useMemo(() => createBaithakServices(), []);
  const [weddings, setWeddings] = useState<WeddingProject[]>(initial.weddings);
  const [activeWeddingId, setActiveWeddingId] = useState<string>(initial.activeWeddingId);
  const [activeSection, setActiveSection] = useState<NavSection>(initialSection);
  const [sectionHistory, setSectionHistory] = useState<NavSection[]>([initialSection]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isSolving, setIsSolving] = useState(false);
  const [isSwitchingWedding, setIsSwitchingWedding] = useState(false);
  const [repairProposal, setRepairProposal] = useState<RepairProposal | null>(null);
  const [isGeneratingRepair, setIsGeneratingRepair] = useState(false);
  const [isSavingVersion, setIsSavingVersion] = useState(false);
  const [isRestoringVersion, setIsRestoringVersion] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const switchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
    };
  }, []);

  const clearApiError = useCallback(() => setApiError(null), []);

  useEffect(() => {
    const syncFromLocation = () => {
      const next = parseSectionFromHash();
      setActiveSection((prev) => (prev === next ? prev : next));
      setSectionHistory((prev) =>
        prev[prev.length - 1] === next ? prev : [...prev.slice(-9), next]
      );
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    window.addEventListener('hashchange', syncFromLocation);
    window.addEventListener('popstate', syncFromLocation);
    return () => {
      window.removeEventListener('hashchange', syncFromLocation);
      window.removeEventListener('popstate', syncFromLocation);
    };
  }, []);

  useEffect(() => {
    try {
      const payload: PersistedWorkspace = { weddings, activeWeddingId };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }, [weddings, activeWeddingId]);

  const activeWedding = useMemo(
    () => weddings.find((w) => w.id === activeWeddingId) ?? weddings[0],
    [weddings, activeWeddingId]
  );

  const evaluation = useMemo(() => evaluateSeatingPlan(activeWedding), [activeWedding]);

  const versions = useMemo(
    () => [...(activeWedding.versions ?? [])].sort((a, b) => b.versionNumber - a.versionNumber),
    [activeWedding.versions]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const mutateWeddingById = useCallback(
    (
      weddingId: string,
      updater: (wedding: WeddingProject) => WeddingProject,
      activity?: Omit<ActivityItem, 'id' | 'timestamp'>
    ) => {
      setWeddings((prev) =>
        prev.map((w) => {
          if (w.id !== weddingId) return w;
          const next = updater(w);
          if (!activity) return next;
          const entry: ActivityItem = {
            ...activity,
            id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            timestamp: formatNowTime(),
          };
          return {
            ...next,
            activities: [entry, ...next.activities].slice(0, 12),
          };
        })
      );
    },
    []
  );

  const mutateActiveWedding = useCallback(
    (
      updater: (wedding: WeddingProject) => WeddingProject,
      activity?: Omit<ActivityItem, 'id' | 'timestamp'>
    ) => {
      mutateWeddingById(activeWedding.id, updater, activity);
    },
    [activeWedding.id, mutateWeddingById]
  );

  const navigateTo = useCallback(
    (section: NavSection) => {
      const safeSection = VALID_SECTIONS.has(section) ? section : 'dashboard';
      if (safeSection === activeSection) {
        if (window.scrollY > 12) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        return;
      }
      setActiveSection(safeSection);
      setSectionHistory((prev) => [...prev.slice(-9), safeSection]);
      if (typeof window !== 'undefined' && window.location.hash !== `#${safeSection}`) {
        window.history.pushState({ section: safeSection }, '', `#${safeSection}`);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    },
    [activeSection]
  );

  const navigateBack = useCallback(() => {
    if (typeof window !== 'undefined' && window.history.length > 1 && sectionHistory.length > 1) {
      window.history.back();
      return;
    }
    setSectionHistory((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.slice(0, -1);
      const target = next[next.length - 1];
      setActiveSection(target);
      if (typeof window !== 'undefined') {
        window.history.replaceState({ section: target }, '', `#${target}`);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
      return next;
    });
  }, [sectionHistory.length]);

  const selectWedding = useCallback(
    (weddingId: string) => {
      if (weddingId === activeWeddingId) return;
      const found = weddings.find((w) => w.id === weddingId);
      if (!found) return;
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
      setIsSwitchingWedding(true);
      setRepairProposal(null);
      setApiError(null);
      setActiveWeddingId(weddingId);
      switchTimerRef.current = window.setTimeout(() => {
        switchTimerRef.current = null;
        setIsSwitchingWedding(false);
      }, 180);
      pushToast({
        type: 'info',
        title: `Switched to ${found.coupleNames}`,
        description: `${found.eventTitle} · ${found.city}`,
      });
    },
    [weddings, activeWeddingId, pushToast]
  );

  const createWedding = useCallback(
    (payload: {
      coupleNames: string;
      eventTitle: string;
      eventDate: string;
      city: string;
      venueName: string;
    }) => {
      const id = createId('wed');
      const newWedding: WeddingProject = {
        id,
        coupleNames: payload.coupleNames.trim(),
        eventTitle: payload.eventTitle.trim(),
        eventDate: payload.eventDate.trim(),
        city: payload.city.trim(),
        plannerName: 'Anjali Deshmukh',
        plannerRole: 'Lead Celebration Director',
        venue: {
          name: payload.venueName.trim(),
          location: payload.city.trim(),
          totalCapacity: 32,
          ceremonyType: 'Heritage Courtyard Banquet',
          heroImage: '/src/assets/images/venue_sangeet_pavilion_1797432715155.jpg',
          notes: 'Configure seating areas and banquet tables in Venue Management.',
          areas: [
            {
              id: `${id}-area-1`,
              name: 'Main Pavilion',
              description: 'Primary reception seating overlooking the mandap.',
              maxCapacity: 32,
              isStepFree: true,
              ambience: 'Covered Pavilion',
            },
          ],
          tables: [
            {
              id: `${id}-tbl-1`,
              name: 'Table 01 · Host Royal',
              areaId: `${id}-area-1`,
              capacity: 8,
              shape: 'royal',
              proximity: 'Near Stage',
              stepFree: true,
              vipReserved: true,
              gridPos: { col: 1, row: 1 },
            },
            {
              id: `${id}-tbl-2`,
              name: 'Table 02 · Courtyard',
              areaId: `${id}-area-1`,
              capacity: 8,
              shape: 'round',
              proximity: 'Central Courtyard',
              stepFree: true,
              vipReserved: false,
              gridPos: { col: 3, row: 1 },
            },
          ],
        },
        guests: [],
        rules: [
          {
            id: `${id}-rule-1`,
            type: 'keep_family_together',
            title: 'Keep Family Households Together',
            description: 'Seat members of the same family household at one table.',
            enabled: true,
            priority: 'Required',
            guestIds: [],
          },
          {
            id: `${id}-rule-2`,
            type: 'accessibility_priority',
            title: 'Respect Step-Free & Wheelchair Access',
            description: 'Assign mobility-priority guests exclusively to step-free tables.',
            enabled: true,
            priority: 'Required',
            guestIds: [],
          },
        ],
        lastSolverRun: null,
        activities: [
          {
            id: `${id}-act-1`,
            timestamp: formatNowTime(),
            action: 'Celebration Created',
            detail: `${payload.coupleNames} initialized at ${payload.venueName}.`,
            section: 'dashboard',
          },
        ],
      };
      setWeddings((prev) => [newWedding, ...prev]);
      setActiveWeddingId(id);
      setRepairProposal(null);
      setApiError(null);
      setActiveSection('dashboard');
      setSectionHistory(['dashboard']);
      if (typeof window !== 'undefined' && window.location.hash !== '#dashboard') {
        window.history.pushState({ section: 'dashboard' }, '', '#dashboard');
      }
      pushToast({
        type: 'success',
        title: 'Celebration created',
        description: `${payload.coupleNames} is ready for venue and guest setup.`,
      });
    },
    [pushToast]
  );

  const resetDemoData = useCallback(() => {
    setWeddings(SEED_WEDDINGS);
    setActiveWeddingId(SEED_WEDDINGS[0].id);
    setRepairProposal(null);
    setApiError(null);
    setActiveSection('dashboard');
    setSectionHistory(['dashboard']);
    if (typeof window !== 'undefined' && window.location.hash !== '#dashboard') {
      window.history.pushState({ section: 'dashboard' }, '', '#dashboard');
    }
    localStorage.removeItem(STORAGE_KEY);
    pushToast({
      type: 'info',
      title: 'Demo celebrations restored',
      description: 'Sample guest lists, rules, and venues have been reset.',
    });
  }, [pushToast]);

  // Venue CRUD
  const updateVenueDetails = useCallback(
    (patch: Partial<Omit<Venue, 'areas' | 'tables'>>) => {
      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: { ...w.venue, ...patch },
        }),
        {
          action: 'Venue Updated',
          detail: `Updated venue profile for ${patch.name ?? activeWedding.venue.name}.`,
          section: 'venue',
        }
      );
      pushToast({ type: 'success', title: 'Venue details saved' });
    },
    [mutateActiveWedding, activeWedding.venue.name, pushToast]
  );

  const addArea = useCallback(
    (area: Omit<SeatingArea, 'id'>) => {
      const id = createId('area');
      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: { ...w.venue, areas: [...w.venue.areas, { ...area, id }] },
        }),
        {
          action: 'Seating Area Added',
          detail: `Added ${area.name} (${area.maxCapacity} max seats).`,
          section: 'venue',
        }
      );
      pushToast({ type: 'success', title: `Added ${area.name}` });
    },
    [mutateActiveWedding, pushToast]
  );

  const updateArea = useCallback(
    (areaId: string, patch: Partial<SeatingArea>) => {
      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: {
            ...w.venue,
            areas: w.venue.areas.map((a) => (a.id === areaId ? { ...a, ...patch } : a)),
          },
        }),
        {
          action: 'Seating Area Updated',
          detail: `Updated area settings for ${patch.name ?? 'seating zone'}.`,
          section: 'venue',
        }
      );
      pushToast({ type: 'success', title: 'Seating area updated' });
    },
    [mutateActiveWedding, pushToast]
  );

  const deleteArea = useCallback(
    (areaId: string) => {
      const area = activeWedding.venue.areas.find((a) => a.id === areaId);
      const removedTableIds = new Set(
        activeWedding.venue.tables.filter((t) => t.areaId === areaId).map((t) => t.id)
      );
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: {
            ...w.venue,
            areas: w.venue.areas.filter((a) => a.id !== areaId),
            tables: w.venue.tables.filter((t) => t.areaId !== areaId),
          },
          guests: w.guests.map((g) =>
            g.assignedTableId && removedTableIds.has(g.assignedTableId)
              ? { ...g, assignedTableId: null, lockedSeat: false, assignmentReason: undefined }
              : g
          ),
        }),
        {
          action: 'Seating Area Removed',
          detail: `Removed ${area?.name ?? 'seating area'} and unassigned affected tables.`,
          section: 'venue',
        }
      );
      pushToast({ type: 'info', title: 'Seating area removed' });
    },
    [mutateActiveWedding, activeWedding.venue.areas, activeWedding.venue.tables, pushToast]
  );

  const addTable = useCallback(
    (table: Omit<SeatingTable, 'id'>) => {
      const id = createId('tbl');
      mutateActiveWedding(
        (w) => {
          let resolvedPos = table.gridPos;
          if (!resolvedPos) {
            const occupied = resolveTableGridPositions(w.venue.tables);
            outer: for (let r = 0; r < GRID_ROWS; r++) {
              for (let c = 0; c < GRID_COLS; c++) {
                if (!occupied.has(`${r}-${c}`)) {
                  resolvedPos = { col: c, row: r };
                  break outer;
                }
              }
            }
          }
          return {
            ...w,
            venue: {
              ...w.venue,
              tables: [...w.venue.tables, { ...table, id, gridPos: resolvedPos }],
            },
          };
        },
        {
          action: 'Table Added',
          detail: `Configured ${table.name} (${table.capacity} seats).`,
          section: 'venue',
        }
      );
      pushToast({ type: 'success', title: `Added ${table.name}` });
    },
    [mutateActiveWedding, pushToast]
  );

  const updateTable = useCallback(
    (tableId: string, patch: Partial<SeatingTable>) => {
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: {
            ...w.venue,
            tables: w.venue.tables.map((t) => (t.id === tableId ? { ...t, ...patch } : t)),
          },
        }),
        {
          action: 'Table Updated',
          detail: `Updated configuration for ${patch.name ?? 'table'}.`,
          section: 'venue',
        }
      );
      pushToast({ type: 'success', title: 'Table settings saved' });
    },
    [mutateActiveWedding, pushToast]
  );

  const deleteTable = useCallback(
    (tableId: string) => {
      const table = activeWedding.venue.tables.find((t) => t.id === tableId);
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: {
            ...w.venue,
            tables: w.venue.tables.filter((t) => t.id !== tableId),
          },
          guests: w.guests.map((g) =>
            g.assignedTableId === tableId
              ? { ...g, assignedTableId: null, lockedSeat: false, assignmentReason: undefined }
              : g
          ),
        }),
        {
          action: 'Table Removed',
          detail: `Removed ${table?.name ?? 'table'} and returned seated guests to unassigned pool.`,
          section: 'venue',
        }
      );
      pushToast({ type: 'info', title: 'Table removed' });
    },
    [mutateActiveWedding, activeWedding.venue.tables, pushToast]
  );

  const paintZoneCell = useCallback(
    (cellKey: string, zone: ThermalZone) => {
      mutateActiveWedding((w) => {
        const nextGrid = { ...(w.venue.zoneGrid ?? {}) };
        nextGrid[cellKey] = zone;

        // Match the exact collision-free floor grid mapping used in VenuePage
        const posMap = resolveTableGridPositions(w.venue.tables);
        const occupant = posMap.get(cellKey);

        const nextTables = occupant
          ? w.venue.tables.map((tbl) =>
              tbl.id === occupant.id ? { ...tbl, thermalZone: zone } : tbl
            )
          : w.venue.tables;

        return {
          ...w,
          venue: {
            ...w.venue,
            zoneGrid: nextGrid,
            tables: nextTables,
          },
        };
      });
    },
    [mutateActiveWedding]
  );

  const paintTableZone = useCallback(
    (tableId: string, zone: ThermalZone) => {
      const targetTable = activeWedding.venue.tables.find((t) => t.id === tableId);
      mutateActiveWedding(
        (w) => {
          const nextGrid = { ...(w.venue.zoneGrid ?? {}) };
          const posMap = resolveTableGridPositions(w.venue.tables);
          let resolvedPos = targetTable?.gridPos;
          for (const [key, tbl] of posMap.entries()) {
            if (tbl.id === tableId) {
              const [r, c] = key.split('-').map(Number);
              resolvedPos = { row: r, col: c };
              break;
            }
          }
          const nextTables = w.venue.tables.map((t, idx) => {
            if (t.id !== tableId) return t;
            const pos = resolvedPos ?? { col: (idx * 2) % GRID_COLS, row: Math.floor((idx * 2) / GRID_COLS) };
            nextGrid[`${pos.row}-${pos.col}`] = zone;
            return { ...t, thermalZone: zone, gridPos: pos };
          });
          return {
            ...w,
            venue: {
              ...w.venue,
              zoneGrid: nextGrid,
              tables: nextTables,
            },
          };
        },
        {
          action: 'Zone Comfort Updated',
          detail: `Set ${targetTable?.name ?? 'table'} to ${zone} zone.`,
          section: 'venue',
        }
      );
    },
    [activeWedding.venue.tables, mutateActiveWedding]
  );

  const moveTableGridPos = useCallback(
    (tableId: string, col: number, row: number) => {
      const clampedCol = Math.max(0, Math.min(GRID_COLS - 1, col));
      const clampedRow = Math.max(0, Math.min(GRID_ROWS - 1, row));
      const targetTable = activeWedding.venue.tables.find((t) => t.id === tableId);
      mutateActiveWedding(
        (w) => {
          const cellZone = w.venue.zoneGrid?.[`${clampedRow}-${clampedCol}`];
          return {
            ...w,
            venue: {
              ...w.venue,
              tables: w.venue.tables.map((t) =>
                t.id === tableId
                  ? {
                      ...t,
                      gridPos: { col: clampedCol, row: clampedRow },
                      thermalZone: cellZone ?? t.thermalZone ?? 'neutral',
                    }
                  : t
              ),
            },
          };
        },
        {
          action: 'Table Repositioned',
          detail: `Moved ${targetTable?.name ?? 'table'} on venue floor grid.`,
          section: 'venue',
        }
      );
      pushToast({
        type: 'success',
        title: 'Table position updated',
        description: targetTable?.name,
      });
    },
    [activeWedding.venue.tables, mutateActiveWedding, pushToast]
  );

  const resetVenueZones = useCallback(() => {
    mutateActiveWedding(
      (w) => ({
        ...w,
        venue: {
          ...w.venue,
          zoneGrid: {},
          tables: w.venue.tables.map((t) => ({ ...t, thermalZone: 'neutral' })),
        },
      }),
      {
        action: 'Venue Zones Reset',
        detail: 'Reset all painted floor zones and tables to balanced Neutral.',
        section: 'venue',
      }
    );
    pushToast({
      type: 'info',
      title: 'Venue zones reset',
      description: 'All floor cells and tables restored to Neutral.',
    });
  }, [mutateActiveWedding, pushToast]);

  // Guest CRUD
  const addGuest = useCallback(
    (guest: Omit<Guest, 'id'>) => {
      const id = createId('g');
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          guests: [{ ...guest, id }, ...w.guests],
        }),
        {
          action: 'Guest Added',
          detail: `Added ${guest.fullName} (${guest.category} · ${guest.rsvpStatus}).`,
          section: 'guests',
        }
      );
      pushToast({ type: 'success', title: `${guest.fullName} added to guest list` });
    },
    [mutateActiveWedding, pushToast]
  );

  const importGuests = useCallback(
    (guestsToImport: Omit<Guest, 'id'>[], fileName?: string) => {
      if (guestsToImport.length === 0) return;
      const stamp = Date.now();
      const newGuests: Guest[] = guestsToImport.map((g, idx) => ({
        ...g,
        id: `g-imp-${stamp}-${idx}`,
      }));

      setRepairProposal(null);
      mutateActiveWedding(
        (w) => {
          const existingVersions = w.versions ?? [];
          const baseline =
            existingVersions.length === 0
              ? [
                  createSnapshotFromWedding(
                    w,
                    1,
                    'Pre-Import Baseline',
                    'import',
                    services.versionApi.kind
                  ),
                ]
              : existingVersions;

          return {
            ...w,
            guests: [...newGuests, ...w.guests],
            versions: baseline,
          };
        },
        {
          action: 'CSV Guests Imported',
          detail: `Imported ${newGuests.length} guest(s)${fileName ? ` from ${fileName}` : ''}.`,
          section: 'guests',
        }
      );
      pushToast({
        type: 'success',
        title: `Imported ${newGuests.length} guest(s)`,
        description: fileName ? `Source: ${fileName}` : 'Added to guest directory.',
      });
    },
    [mutateActiveWedding, pushToast, services.versionApi.kind]
  );

  const updateGuest = useCallback(
    (guestId: string, patch: Partial<Guest>) => {
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          guests: w.guests.map((g) => {
            if (g.id !== guestId) return g;
            const next = { ...g, ...patch };
            if (next.rsvpStatus === 'Declined' || !next.assignedTableId) {
              next.assignedTableId = null;
              next.lockedSeat = false;
            }
            return next;
          }),
        }),
        {
          action: 'Guest Updated',
          detail: `Updated profile for ${patch.fullName ?? 'guest'}.`,
          section: 'guests',
        }
      );
      pushToast({ type: 'success', title: 'Guest details updated' });
    },
    [mutateActiveWedding, pushToast]
  );

  const deleteGuest = useCallback(
    (guestId: string) => {
      const guest = activeWedding.guests.find((g) => g.id === guestId);
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          guests: w.guests.filter((g) => g.id !== guestId),
          rules: w.rules.map((r) => ({
            ...r,
            guestIds: r.guestIds.filter((id) => id !== guestId),
          })),
        }),
        {
          action: 'Guest Removed',
          detail: `Removed ${guest?.fullName ?? 'guest'} from the celebration.`,
          section: 'guests',
        }
      );
      pushToast({ type: 'info', title: `${guest?.fullName ?? 'Guest'} removed` });
    },
    [mutateActiveWedding, activeWedding.guests, pushToast]
  );

  const assignGuestToTable = useCallback(
    (
      guestId: string,
      tableId: string | null,
      reason?: string,
      options?: { preventInvalid?: boolean }
    ): boolean => {
      const guest = activeWedding.guests.find((g) => g.id === guestId);
      if (!guest) return false;

      const table = tableId ? activeWedding.venue.tables.find((t) => t.id === tableId) : null;
      if (tableId && !table) return false;

      if (guest.rsvpStatus === 'Declined' && tableId !== null) {
        pushToast({
          type: 'warning',
          title: 'Cannot seat declined guest',
          description: `Update ${guest.fullName}'s RSVP status before assigning a table.`,
        });
        return false;
      }

      if (table && options?.preventInvalid) {
        const seatedAtTarget = activeWedding.guests.filter(
          (g) => isGuestActiveForSeating(g) && g.assignedTableId === table.id && g.id !== guestId
        );

        if (seatedAtTarget.length >= table.capacity) {
          pushToast({
            type: 'warning',
            title: `${table.name} is at full capacity`,
            description: `Cannot seat ${guest.fullName} (${seatedAtTarget.length}/${table.capacity} seats filled). Disable "Placement Guard" to override.`,
          });
          return false;
        }

        if (needsStepFree(guest) && !table.stepFree) {
          pushToast({
            type: 'warning',
            title: 'Step-free table required',
            description: `${guest.fullName} requires ${guest.accessibility}, but ${table.name} has heritage steps.`,
          });
          return false;
        }

        const violatingRule = activeWedding.rules.find(
          (r) =>
            r.enabled &&
            r.type === 'separate' &&
            r.guestIds.includes(guestId) &&
            seatedAtTarget.some((sg) => r.guestIds.includes(sg.id))
        );
        if (violatingRule) {
          pushToast({
            type: 'warning',
            title: 'Separation rule conflict',
            description: `${table.name} violates "${violatingRule.title}" for ${guest.fullName}.`,
          });
          return false;
        }
      }

      mutateActiveWedding(
        (w) => ({
          ...w,
          guests: w.guests.map((g) =>
            g.id === guestId
              ? {
                  ...g,
                  assignedTableId: tableId,
                  lockedSeat: tableId ? g.lockedSeat : false,
                  assignmentReason: tableId
                    ? reason ?? `Manually assigned to ${table?.name ?? 'table'}`
                    : undefined,
                }
              : g
          ),
        }),
        {
          action: tableId ? 'Seat Reassigned' : 'Guest Unassigned',
          detail: tableId
            ? `Seated ${guest.fullName} at ${table?.name ?? 'table'}.`
            : `Returned ${guest.fullName} to unassigned list.`,
          section: 'seating-plan',
        }
      );

      pushToast({
        type: 'success',
        title: tableId ? `Seated at ${table?.name ?? 'table'}` : 'Moved to unassigned',
        description: guest.fullName,
      });
      return true;
    },
    [activeWedding.guests, activeWedding.rules, activeWedding.venue.tables, mutateActiveWedding, pushToast]
  );

  const swapGuests = useCallback(
    (guestAId: string, guestBId: string, options?: { preventInvalid?: boolean }): boolean => {
      const guestA = activeWedding.guests.find((g) => g.id === guestAId);
      const guestB = activeWedding.guests.find((g) => g.id === guestBId);
      if (!guestA || !guestB || guestAId === guestBId) return false;

      if (guestA.rsvpStatus === 'Declined' || guestB.rsvpStatus === 'Declined') {
        pushToast({
          type: 'warning',
          title: 'Cannot swap declined guest',
          description: 'Both guests must have Confirmed or Pending RSVPs to swap seats.',
        });
        return false;
      }

      if ((guestA.assignedTableId ?? null) === (guestB.assignedTableId ?? null)) {
        pushToast({
          type: 'info',
          title: guestA.assignedTableId ? 'Both guests already share this table' : 'Both guests are unassigned',
          description: 'Choose guests at different tables to swap seats.',
        });
        return false;
      }

      if (options?.preventInvalid) {
        const tableA = guestA.assignedTableId
          ? activeWedding.venue.tables.find((t) => t.id === guestA.assignedTableId)
          : null;
        const tableB = guestB.assignedTableId
          ? activeWedding.venue.tables.find((t) => t.id === guestB.assignedTableId)
          : null;

        if (tableB && needsStepFree(guestA) && !tableB.stepFree) {
          pushToast({
            type: 'warning',
            title: 'Swap blocked by step-free guard',
            description: `${guestA.fullName} requires ${guestA.accessibility}, but ${tableB.name} has heritage steps.`,
          });
          return false;
        }
        if (tableA && needsStepFree(guestB) && !tableA.stepFree) {
          pushToast({
            type: 'warning',
            title: 'Swap blocked by step-free guard',
            description: `${guestB.fullName} requires ${guestB.accessibility}, but ${tableA.name} has heritage steps.`,
          });
          return false;
        }

        const checkSep = (moving: Guest, destTableId: string | null, leavingId: string) => {
          if (!destTableId) return null;
          const peers = activeWedding.guests.filter(
            (g) =>
              isGuestActiveForSeating(g) &&
              g.assignedTableId === destTableId &&
              g.id !== moving.id &&
              g.id !== leavingId
          );
          return activeWedding.rules.find(
            (r) =>
              r.enabled &&
              r.type === 'separate' &&
              r.guestIds.includes(moving.id) &&
              peers.some((p) => r.guestIds.includes(p.id))
          );
        };

        const sepA = checkSep(guestA, guestB.assignedTableId, guestB.id);
        const sepB = checkSep(guestB, guestA.assignedTableId, guestA.id);
        if (sepA || sepB) {
          const rule = sepA ?? sepB!;
          pushToast({
            type: 'warning',
            title: 'Swap blocked by separation rule',
            description: `Swapping violates "${rule.title}".`,
          });
          return false;
        }
      }

      mutateActiveWedding(
        (w) => ({
          ...w,
          guests: w.guests.map((g) => {
            if (g.id === guestAId) {
              return {
                ...g,
                assignedTableId: guestB.assignedTableId,
                lockedSeat: guestB.assignedTableId ? g.lockedSeat : false,
                assignmentReason: `Swapped seats with ${guestB.fullName}`,
              };
            }
            if (g.id === guestBId) {
              return {
                ...g,
                assignedTableId: guestA.assignedTableId,
                lockedSeat: guestA.assignedTableId ? g.lockedSeat : false,
                assignmentReason: `Swapped seats with ${guestA.fullName}`,
              };
            }
            return g;
          }),
        }),
        {
          action: 'Guests Swapped',
          detail: `Swapped ${guestA.fullName} and ${guestB.fullName}.`,
          section: 'seating-plan',
        }
      );
      pushToast({
        type: 'success',
        title: 'Seats swapped',
        description: `${guestA.fullName} ↔ ${guestB.fullName}`,
      });
      return true;
    },
    [activeWedding.guests, activeWedding.rules, activeWedding.venue.tables, mutateActiveWedding, pushToast]
  );

  const toggleGuestLock = useCallback(
    (guestId: string) => {
      const guest = activeWedding.guests.find((g) => g.id === guestId);
      if (!guest) return;
      mutateActiveWedding((w) => ({
        ...w,
        guests: w.guests.map((g) =>
          g.id === guestId ? { ...g, lockedSeat: !g.lockedSeat } : g
        ),
      }));
      pushToast({
        type: 'info',
        title: guest.lockedSeat ? 'Seat unlocked' : 'Seat locked',
        description: `${guest.fullName} ${guest.lockedSeat ? 'can now be moved by the solver.' : 'will remain pinned during solver runs.'}`,
      });
    },
    [activeWedding.guests, mutateActiveWedding, pushToast]
  );

  const clearAllUnlockedAssignments = useCallback(() => {
    mutateActiveWedding(
      (w) => ({
        ...w,
        guests: w.guests.map((g) =>
          g.lockedSeat ? g : { ...g, assignedTableId: null, assignmentReason: undefined }
        ),
      }),
      {
        action: 'Unlocked Seats Cleared',
        detail: 'Cleared all unlocked table assignments while preserving pinned VIP seats.',
        section: 'seating-plan',
      }
    );
    pushToast({
      type: 'info',
      title: 'Unlocked seats cleared',
      description: 'Locked seats were preserved.',
    });
  }, [mutateActiveWedding, pushToast]);

  // Rules CRUD
  const addRule = useCallback(
    (rule: Omit<SeatingRule, 'id'>) => {
      const id = createId('rule');
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          rules: [{ ...rule, id }, ...w.rules],
        }),
        {
          action: 'Seating Rule Created',
          detail: rule.title,
          section: 'rules',
        }
      );
      pushToast({ type: 'success', title: 'Seating rule added' });
    },
    [mutateActiveWedding, pushToast]
  );

  const updateRule = useCallback(
    (ruleId: string, patch: Partial<SeatingRule>) => {
      setRepairProposal(null);
      mutateActiveWedding((w) => ({
        ...w,
        rules: w.rules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
      }));
      pushToast({ type: 'success', title: 'Seating rule updated' });
    },
    [mutateActiveWedding, pushToast]
  );

  const toggleRule = useCallback(
    (ruleId: string) => {
      const target = activeWedding.rules.find((r) => r.id === ruleId);
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          rules: w.rules.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r)),
        }),
        {
          action: target?.enabled ? 'Rule Paused' : 'Rule Enabled',
          detail: target?.title ?? 'Updated seating rule',
          section: 'rules',
        }
      );
    },
    [activeWedding.rules, mutateActiveWedding]
  );

  const deleteRule = useCallback(
    (ruleId: string) => {
      const target = activeWedding.rules.find((r) => r.id === ruleId);
      setRepairProposal(null);
      mutateActiveWedding(
        (w) => ({
          ...w,
          rules: w.rules.filter((r) => r.id !== ruleId),
        }),
        {
          action: 'Rule Removed',
          detail: target?.title ?? 'Removed seating rule',
          section: 'rules',
        }
      );
      pushToast({ type: 'info', title: 'Seating rule deleted' });
    },
    [activeWedding.rules, mutateActiveWedding, pushToast]
  );

  // Solver execution routed via BaithakSolverApi (auto-captures pre-run baseline + solver version)
  const executeSolver = useCallback(
    async (mode: 'respect_locks' | 'full_reoptimize') => {
      const targetWedding = activeWedding;
      setIsSolving(true);
      setApiError(null);
      try {
        if (services.solverApi.kind === 'local-adapter') {
          await new Promise((resolve) => setTimeout(resolve, 260));
        }
        const result = await services.solverApi.solveSeating({
          wedding: targetWedding,
          mode,
        });

        mutateWeddingById(
          targetWedding.id,
          (w) => {
            const existingVersions = w.versions ?? [];
            const seededVersions =
              existingVersions.length === 0
                ? [
                    createSnapshotFromWedding(
                      w,
                      1,
                      'Initial Seating Baseline',
                      'manual',
                      services.versionApi.kind
                    ),
                  ]
                : existingVersions;
            const nextNum = Math.max(...seededVersions.map((v) => v.versionNumber)) + 1;
            const updatedWedding: WeddingProject = {
              ...w,
              guests: result.updatedGuests,
              lastSolverRun: result.summary,
            };
            const solverSnapshot = createSnapshotFromWedding(
              updatedWedding,
              nextNum,
              mode === 'respect_locks' ? 'Solver Run (Locks Preserved)' : 'Full Re-Optimization',
              'solver',
              result.adapterOrigin
            );

            return {
              ...updatedWedding,
              versions: [...seededVersions, solverSnapshot].slice(-25),
            };
          },
          {
            action: 'Seating Solver Executed',
            detail: result.summary.notes,
            section: 'solver',
          }
        );

        setRepairProposal(null);
        pushToast({
          type:
            result.summary.conflictCount === 0 && result.summary.unassignedCount === 0
              ? 'success'
              : 'warning',
          title:
            result.summary.conflictCount === 0 && result.summary.unassignedCount === 0
              ? 'Seating plan solved cleanly'
              : 'Solver completed with items to review',
          description: result.summary.notes,
        });
      } catch (err) {
        const msg =
          err instanceof BaithakApiError
            ? err.message
            : 'Unable to run seating solver right now.';
        setApiError(msg);
        pushToast({
          type: 'error',
          title: 'Solver execution failed',
          description: msg,
        });
      } finally {
        setIsSolving(false);
      }
    },
    [activeWedding, mutateWeddingById, pushToast, services.solverApi, services.versionApi.kind]
  );

  // Repair Mode via Repair API Adapter
  const generateRepairProposal = useCallback(
    async (
      mode: 'respect_locks' | 'full_reoptimize' = 'respect_locks',
      baselineVersionId?: string
    ) => {
      const targetWedding = activeWedding;
      setIsGeneratingRepair(true);
      setApiError(null);
      try {
        const baselineVersion = baselineVersionId
          ? (targetWedding.versions ?? []).find((v) => v.id === baselineVersionId) ?? null
          : null;
        const proposal = await services.repairApi.generateRepairProposal({
          wedding: targetWedding,
          mode,
          baselineVersion,
        });
        setRepairProposal(proposal);
        pushToast({
          type: 'info',
          title: 'Repair preview ready',
          description: `${proposal.movedGuests.length} moved, ${proposal.addedGuests.length} newly seated, ${proposal.removedGuests.length} unassigned.`,
        });
      } catch (err) {
        const msg =
          err instanceof BaithakApiError
            ? err.message
            : 'Verify venue tables and guest data, then try again.';
        setApiError(msg);
        pushToast({
          type: 'error',
          title: 'Could not generate repair preview',
          description: msg,
        });
      } finally {
        setIsGeneratingRepair(false);
      }
    },
    [activeWedding, pushToast, services.repairApi]
  );

  const applyRepairProposal = useCallback(() => {
    if (!repairProposal) return;
    const applied = repairProposal;

    mutateActiveWedding(
      (w) => {
        const existingVersions = w.versions ?? [];
        const baseVersions =
          existingVersions.length === 0
            ? [
                createSnapshotFromWedding(
                  w,
                  1,
                  'Pre-Repair Baseline',
                  'manual',
                  services.versionApi.kind
                ),
              ]
            : existingVersions;

        const nextNum = Math.max(...baseVersions.map((v) => v.versionNumber)) + 1;
        const proposedMap = new Map(applied.proposedGuests.map((g) => [g.id, g]));
        const validTableIds = new Set(w.venue.tables.map((t) => t.id));
        const reconciledGuests = w.guests.map((g) => {
          if (!isGuestActiveForSeating(g)) {
            return { ...g, assignedTableId: null, lockedSeat: false };
          }
          const proposed = proposedMap.get(g.id);
          if (!proposed) return g;
          const hasValidTable = Boolean(
            proposed.assignedTableId && validTableIds.has(proposed.assignedTableId)
          );
          return {
            ...g,
            assignedTableId: hasValidTable ? proposed.assignedTableId : null,
            lockedSeat: hasValidTable ? proposed.lockedSeat : false,
            assignmentReason: hasValidTable
              ? proposed.assignmentReason
              : proposed.assignedTableId
              ? 'Assigned table no longer exists'
              : proposed.assignmentReason,
          };
        });
        const nextWedding: WeddingProject = {
          ...w,
          guests: reconciledGuests,
        };
        const repairVersion = createSnapshotFromWedding(
          nextWedding,
          nextNum,
          `Repair Pass (${applied.movedGuests.length} moved)`,
          'repair',
          applied.adapterOrigin
        );

        return {
          ...nextWedding,
          versions: [...baseVersions, repairVersion].slice(-25),
        };
      },
      {
        action: 'Repair Plan Applied',
        detail: `Moved ${applied.movedGuests.length} guest(s), seated ${applied.addedGuests.length} newly assigned, conflicts ${applied.conflictsBefore} -> ${applied.conflictsAfter}.`,
        section: 'repair-review',
      }
    );

    setRepairProposal(null);
    pushToast({
      type: 'success',
      title: 'Repaired seating plan applied',
      description: 'Saved as a new version snapshot in Version History.',
    });
  }, [mutateActiveWedding, pushToast, repairProposal, services.versionApi.kind]);

  const discardRepairProposal = useCallback(() => {
    setRepairProposal(null);
    pushToast({
      type: 'info',
      title: 'Repair preview discarded',
      description: 'Live seating assignments remain unchanged.',
    });
  }, [pushToast]);

  // Version History via Version API Adapter
  const saveVersionSnapshot = useCallback(
    async (label?: string, source: SeatingVersion['source'] = 'manual') => {
      const targetWedding = activeWedding;
      setIsSavingVersion(true);
      setApiError(null);
      try {
        const existing = targetWedding.versions ?? [];
        const nextNum =
          existing.length > 0 ? Math.max(...existing.map((v) => v.versionNumber)) + 1 : 1;
        const snapshot = await services.versionApi.createVersionSnapshot({
          wedding: targetWedding,
          label: label?.trim() || `Manual Checkpoint v${nextNum}`,
          source,
        });

        mutateWeddingById(
          targetWedding.id,
          (w) => ({
            ...w,
            versions: [...(w.versions ?? []), snapshot].slice(-25),
          }),
          {
            action: 'Version Snapshot Saved',
            detail: `Saved v${snapshot.versionNumber}: ${snapshot.label}.`,
            section: 'repair-review',
          }
        );

        pushToast({
          type: 'success',
          title: `Saved v${snapshot.versionNumber}`,
          description: snapshot.label,
        });
      } catch (err) {
        const msg =
          err instanceof BaithakApiError ? err.message : 'Unable to save seating version snapshot.';
        setApiError(msg);
        pushToast({
          type: 'error',
          title: 'Version save failed',
          description: msg,
        });
      } finally {
        setIsSavingVersion(false);
      }
    },
    [activeWedding, mutateWeddingById, pushToast, services.versionApi]
  );

  const restoreVersionSnapshot = useCallback(
    async (versionId: string) => {
      const targetWedding = activeWedding;
      setIsRestoringVersion(true);
      setApiError(null);
      try {
        const { version, restoredGuests } = await services.versionApi.restoreVersion({
          wedding: targetWedding,
          versionId,
        });

        mutateWeddingById(
          targetWedding.id,
          (w) => {
            const existing = w.versions ?? [];
            const nextNum =
              existing.length > 0 ? Math.max(...existing.map((v) => v.versionNumber)) + 1 : 1;
            const restoredWedding: WeddingProject = {
              ...w,
              guests: restoredGuests,
            };
            const restoreMarker = createSnapshotFromWedding(
              restoredWedding,
              nextNum,
              `Restored from v${version.versionNumber} (${version.label})`,
              'restore',
              services.versionApi.kind
            );
            return {
              ...restoredWedding,
              versions: [...existing, restoreMarker].slice(-25),
            };
          },
          {
            action: 'Seating Version Restored',
            detail: `Restored assignments from v${version.versionNumber} (${version.label}).`,
            section: 'repair-review',
          }
        );

        setRepairProposal(null);
        pushToast({
          type: 'success',
          title: `Restored v${version.versionNumber}`,
          description: `${version.label} is now the active seating plan.`,
        });
      } catch (err) {
        const msg =
          err instanceof BaithakApiError
            ? err.message
            : 'Selected seating snapshot could not be restored.';
        setApiError(msg);
        pushToast({
          type: 'error',
          title: 'Restore failed',
          description: msg,
        });
      } finally {
        setIsRestoringVersion(false);
      }
    },
    [activeWedding, mutateWeddingById, pushToast, services.versionApi]
  );

  const value: BaithakContextValue = {
    weddings,
    activeWedding,
    activeSection,
    sectionHistory,
    evaluation,
    toasts,
    isSolving,
    isSwitchingWedding,
    navigateTo,
    navigateBack,
    selectWedding,
    createWedding,
    resetDemoData,
    dismissToast,
    pushToast,
    updateVenueDetails,
    addArea,
    updateArea,
    deleteArea,
    addTable,
    updateTable,
    deleteTable,
    paintZoneCell,
    paintTableZone,
    moveTableGridPos,
    resetVenueZones,
    addGuest,
    importGuests,
    updateGuest,
    deleteGuest,
    assignGuestToTable,
    swapGuests,
    toggleGuestLock,
    clearAllUnlockedAssignments,
    addRule,
    updateRule,
    toggleRule,
    deleteRule,
    executeSolver,
    backendConfigured: services.backendConfigured,
    backendBaseUrl: services.backendBaseUrl,
    apiError,
    clearApiError,
    repairProposal,
    isGeneratingRepair,
    isSavingVersion,
    isRestoringVersion,
    generateRepairProposal,
    applyRepairProposal,
    discardRepairProposal,
    versions,
    saveVersionSnapshot,
    restoreVersionSnapshot,
  };

  return <BaithakContext.Provider value={value}>{children}</BaithakContext.Provider>;
};

export function useBaithak(): BaithakContextValue {
  const ctx = useContext(BaithakContext);
  if (!ctx) throw new Error('useBaithak must be used within BaithakProvider');
  return ctx;
}
