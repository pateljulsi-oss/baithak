import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SEED_WEDDINGS } from '../data/seedData';
import {
  evaluateSeatingPlan,
  EvaluationResult,
  getGuestSeatUnits,
  getTableWheelchairCapacity,
  isGuestActiveForSeating,
  needsStepFree,
  resolveRuleGuestIds,
  validateManualPlacement,
  validateManualSwap,
} from '../engine/seatingSolver';
import {
  BaithakApiError,
  createBaithakServices,
  createSnapshotFromWedding,
  PublicFindResult,
  PublicLookupStatus,
} from '../services/baithakApi';
import {
  ActivityItem,
  AuthSession,
  Guest,
  Household,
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
const AUTH_STORAGE_KEY = 'baithak_auth_session_v1';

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

  // Authentication & Backend Sync State
  authSession: AuthSession | null;
  isAuthenticating: boolean;
  isSyncingBackend: boolean;
  loginWithBackend: (email: string, password: string) => Promise<void>;
  registerWithBackend: (
    email: string,
    password: string,
    name?: string
  ) => Promise<{ userConfirmed: boolean; message: string }>;
  confirmWithBackend: (email: string, confirmationCode: string) => Promise<string>;
  logoutFromBackend: () => Promise<void>;
  refreshEventsFromBackend: () => Promise<void>;
  enablePublicLookup: () => Promise<PublicLookupStatus | null>;
  revokePublicLookup: () => Promise<PublicLookupStatus | null>;
  findPublicSeat: (token: string, guestName: string) => Promise<PublicFindResult>;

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
  deleteWedding: (weddingId: string) => Promise<void>;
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
  pinTargetToTable: (
    targetType: 'household' | 'guest',
    targetId: string,
    tableId: string | null
  ) => boolean;
  clearAllUnlockedAssignments: () => void;

  // Rules CRUD
  addRule: (rule: Omit<SeatingRule, 'id'>) => void;
  updateRule: (ruleId: string, patch: Partial<SeatingRule>) => void;
  toggleRule: (ruleId: string) => void;
  deleteRule: (ruleId: string) => void;

  // Solver
  executeSolver: (mode: 'respect_locks' | 'full_reoptimize') => Promise<void>;

  // Repair Mode, Version History & API State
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

function loadInitialAuthSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (parsed.accessToken && parsed.email) {
      return {
        accessToken: parsed.accessToken,
        email: parsed.email,
        organiserSub: parsed.organiserSub ?? '',
      };
    }
  } catch {
    // Ignore malformed stored session
  }
  return null;
}

function formatNowTime(): string {
  return `Today · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function buildAssignmentsRecord(guests: Guest[]): Record<string, string | null> {
  const map: Record<string, string | null> = {};
  for (const g of guests) {
    map[g.id] = g.rsvpStatus === 'Declined' ? null : g.assignedTableId ?? null;
  }
  return map;
}

export const BaithakProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = useMemo(() => loadInitialWorkspace(), []);
  const initialAuth = useMemo(() => loadInitialAuthSession(), []);
  const initialSection = useMemo(() => parseSectionFromHash(), []);

  const [authSession, setAuthSession] = useState<AuthSession | null>(initialAuth);
  const authTokenRef = useRef<string | null>(initialAuth?.accessToken ?? null);
  authTokenRef.current = authSession?.accessToken ?? null;

  const [weddings, setWeddings] = useState<WeddingProject[]>(initial.weddings);
  const weddingsRef = useRef<WeddingProject[]>(weddings);
  weddingsRef.current = weddings;

  const [activeWeddingId, setActiveWeddingId] = useState<string>(initial.activeWeddingId);
  const [activeSection, setActiveSection] = useState<NavSection>(initialSection);
  const [sectionHistory, setSectionHistory] = useState<NavSection[]>([initialSection]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isSolving, setIsSolving] = useState(false);
  const [isSwitchingWedding, setIsSwitchingWedding] = useState(false);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [isSyncingBackend, setIsSyncingBackend] = useState(false);
  const [repairProposal, setRepairProposal] = useState<RepairProposal | null>(null);
  const [isGeneratingRepair, setIsGeneratingRepair] = useState(false);
  const [isSavingVersion, setIsSavingVersion] = useState(false);
  const [isRestoringVersion, setIsRestoringVersion] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const switchTimerRef = useRef<number | null>(null);
  const zoneSyncTimerRef = useRef<number | null>(null);
  const syncChainByWeddingRef = useRef<Map<string, Promise<void>>>(new Map());
  const latestRevisionByWeddingRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) window.clearTimeout(switchTimerRef.current);
      if (zoneSyncTimerRef.current !== null) window.clearTimeout(zoneSyncTimerRef.current);
    };
  }, []);

  const clearApiError = useCallback(() => setApiError(null), []);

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

  const handleUnauthorized = useCallback(() => {
    authTokenRef.current = null;
    setAuthSession(null);
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
    setApiError('Your organiser session expired or is unauthorized. Please sign in again.');
  }, []);

  const services = useMemo(
    () =>
      createBaithakServices({
        getAccessToken: () => authTokenRef.current,
        onUnauthorized: handleUnauthorized,
      }),
    [handleUnauthorized]
  );

  useEffect(() => {
    try {
      if (authSession) {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authSession));
      } else {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    } catch {
      // Ignore storage error
    }
  }, [authSession]);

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

  const isBackendSyncedEvent = useCallback(
    (wedding: WeddingProject): boolean =>
      Boolean(services.backendConfigured && services.eventApi && authTokenRef.current && wedding.ownerSub),
    [services.backendConfigured, services.eventApi]
  );

  const recordBackendRevision = useCallback((weddingId: string, revision?: number) => {
    if (typeof revision === 'number' && revision >= 1) {
      latestRevisionByWeddingRef.current.set(weddingId, revision);
    }
  }, []);

  const evaluation = useMemo(() => evaluateSeatingPlan(activeWedding), [activeWedding]);

  const versions = useMemo(
    () => [...(activeWedding.versions ?? [])].sort((a, b) => b.versionNumber - a.versionNumber),
    [activeWedding.versions]
  );

  const refreshEventsFromBackend = useCallback(async () => {
    if (!services.eventApi || !authTokenRef.current) return;
    setIsSyncingBackend(true);
    setApiError(null);
    try {
      const remoteEvents = await services.eventApi.listEvents();
      if (remoteEvents.length > 0) {
        for (const ev of remoteEvents) {
          recordBackendRevision(ev.id, ev.revision);
        }
        setWeddings(remoteEvents);
        setActiveWeddingId((prev) =>
          remoteEvents.some((e) => e.id === prev) ? prev : remoteEvents[0].id
        );
      }
    } catch (err) {
      const msg =
        err instanceof BaithakApiError ? err.message : 'Unable to load backend celebrations.';
      setApiError(msg);
      pushToast({ type: 'error', title: 'Backend sync failed', description: msg });
    } finally {
      setIsSyncingBackend(false);
    }
  }, [pushToast, recordBackendRevision, services.eventApi]);

  useEffect(() => {
    if (services.backendConfigured && authSession?.accessToken) {
      void refreshEventsFromBackend();
    }
  }, [services.backendConfigured, authSession?.accessToken, refreshEventsFromBackend]);

  const handleBackendSyncError = useCallback(
    (err: unknown, title: string, eventId?: string) => {
      const msg =
        err instanceof BaithakApiError ? err.message : 'Failed to synchronize with backend API.';
      setApiError(msg);
      pushToast({ type: 'error', title, description: msg });
      if (err instanceof BaithakApiError && err.code === 'REVISION_CONFLICT' && eventId && services.eventApi) {
        void services.eventApi
          .getEvent(eventId)
          .then((fresh) => {
            recordBackendRevision(fresh.id, fresh.revision);
            setWeddings((prev) => prev.map((w) => (w.id === fresh.id ? fresh : w)));
          })
          .catch(() => {});
      }
    },
    [pushToast, recordBackendRevision, services.eventApi]
  );

  const enqueueBackendSync = useCallback(
    (
      weddingId: string,
      errorTitle: string,
      task: (expectedRevision: number) => Promise<void>
    ) => {
      const prev = syncChainByWeddingRef.current.get(weddingId) ?? Promise.resolve();
      const next = prev
        .catch(() => {})
        .then(async () => {
          const currentWedding = weddingsRef.current.find((w) => w.id === weddingId);
          if (!currentWedding || !authTokenRef.current || !currentWedding.ownerSub) return;
          const expectedRevision =
            latestRevisionByWeddingRef.current.get(weddingId) ?? currentWedding.revision ?? 1;
          try {
            await task(expectedRevision);
          } catch (err) {
            handleBackendSyncError(err, errorTitle, weddingId);
          }
        });
      syncChainByWeddingRef.current.set(weddingId, next);
    },
    [handleBackendSyncError]
  );

  const loginWithBackend = useCallback(
    async (email: string, password: string) => {
      if (!services.authApi) {
        throw new BaithakApiError('Backend API URL is not configured.', 'NOT_FOUND');
      }
      setIsAuthenticating(true);
      setApiError(null);
      try {
        const session = await services.authApi.login({ email, password });
        authTokenRef.current = session.accessToken;
        setAuthSession(session);
        pushToast({
          type: 'success',
          title: 'Signed in',
          description: `Authenticated as ${session.email}`,
        });
      } catch (err) {
        const msg = err instanceof BaithakApiError ? err.message : 'Sign-in failed.';
        setApiError(msg);
        throw err;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [pushToast, services.authApi]
  );

  const registerWithBackend = useCallback(
    async (email: string, password: string, name?: string) => {
      if (!services.authApi) {
        throw new BaithakApiError('Backend API URL is not configured.', 'NOT_FOUND');
      }
      setIsAuthenticating(true);
      setApiError(null);
      try {
        const res = await services.authApi.register({ email, password, name });
        pushToast({
          type: 'success',
          title: res.userConfirmed ? 'Account created' : 'Confirmation required',
          description: res.message,
        });
        return { userConfirmed: res.userConfirmed, message: res.message };
      } catch (err) {
        const msg = err instanceof BaithakApiError ? err.message : 'Registration failed.';
        setApiError(msg);
        throw err;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [pushToast, services.authApi]
  );

  const confirmWithBackend = useCallback(
    async (email: string, confirmationCode: string) => {
      if (!services.authApi) {
        throw new BaithakApiError('Backend API URL is not configured.', 'NOT_FOUND');
      }
      setIsAuthenticating(true);
      setApiError(null);
      try {
        const res = await services.authApi.confirmRegistration({ email, confirmationCode });
        pushToast({
          type: 'success',
          title: 'Email verified',
          description: res.message,
        });
        return res.message;
      } catch (err) {
        const msg = err instanceof BaithakApiError ? err.message : 'Confirmation failed.';
        setApiError(msg);
        throw err;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [pushToast, services.authApi]
  );

  const logoutFromBackend = useCallback(async () => {
    const token = authTokenRef.current;
    try {
      if (services.authApi && token) {
        await services.authApi.logout(token);
      }
    } catch {
      // Clear local session even if server token already expired
    } finally {
      authTokenRef.current = null;
      latestRevisionByWeddingRef.current.clear();
      syncChainByWeddingRef.current.clear();
      setAuthSession(null);
      setWeddings(SEED_WEDDINGS);
      setActiveWeddingId(SEED_WEDDINGS[0].id);
      setRepairProposal(null);
      setApiError(null);
      pushToast({
        type: 'info',
        title: 'Signed out',
        description: 'Returned to local workspace preview.',
      });
    }
  }, [pushToast, services.authApi]);

  const enablePublicLookup = useCallback(async (): Promise<PublicLookupStatus | null> => {
    if (!services.eventApi || !isBackendSyncedEvent(activeWedding)) {
      pushToast({
        type: 'warning',
        title: 'Backend sign-in required',
        description: 'Sign in to a backend-synced celebration to generate a Find-My-Table link.',
      });
      return null;
    }
    try {
      const expectedRev =
        latestRevisionByWeddingRef.current.get(activeWedding.id) ?? activeWedding.revision ?? 1;
      const status = await services.eventApi.enablePublicLookup(activeWedding.id, expectedRev);
      recordBackendRevision(activeWedding.id, status.revision);
      setWeddings((prev) =>
        prev.map((w) =>
          w.id === activeWedding.id
            ? {
                ...w,
                revision: status.revision,
                publicLookupEnabled: status.publicLookupEnabled,
              }
            : w
        )
      );
      pushToast({
        type: 'success',
        title: 'Public Find-My-Table link active',
        description: 'Guests can look up only their own table name and area.',
      });
      return status;
    } catch (err) {
      handleBackendSyncError(err, 'Could not enable public lookup', activeWedding.id);
      return null;
    }
  }, [activeWedding, handleBackendSyncError, isBackendSyncedEvent, pushToast, recordBackendRevision, services.eventApi]);

  const revokePublicLookup = useCallback(async (): Promise<PublicLookupStatus | null> => {
    if (!services.eventApi || !isBackendSyncedEvent(activeWedding)) return null;
    try {
      const expectedRev =
        latestRevisionByWeddingRef.current.get(activeWedding.id) ?? activeWedding.revision ?? 1;
      const status = await services.eventApi.revokePublicLookup(activeWedding.id, expectedRev);
      recordBackendRevision(activeWedding.id, status.revision);
      setWeddings((prev) =>
        prev.map((w) =>
          w.id === activeWedding.id
            ? {
                ...w,
                revision: status.revision,
                publicLookupEnabled: status.publicLookupEnabled,
              }
            : w
        )
      );
      pushToast({
        type: 'info',
        title: 'Public lookup token revoked',
        description: 'Previous guest lookup links no longer work.',
      });
      return status;
    } catch (err) {
      handleBackendSyncError(err, 'Could not revoke public lookup', activeWedding.id);
      return null;
    }
  }, [activeWedding, handleBackendSyncError, isBackendSyncedEvent, pushToast, recordBackendRevision, services.eventApi]);

  const findPublicSeat = useCallback(
    async (token: string, guestName: string): Promise<PublicFindResult> => {
      if (!services.eventApi) {
        throw new BaithakApiError(
          'Public guest lookup requires a configured backend API.',
          'NOT_FOUND'
        );
      }
      return services.eventApi.findPublicSeat(token, guestName);
    },
    [services.eventApi]
  );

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

  const syncVenueToBackend = useCallback(
    (weddingId: string, nextVenue: Venue) => {
      if (!services.eventApi || !authTokenRef.current) return;
      const eventApi = services.eventApi;
      enqueueBackendSync(weddingId, 'Venue sync failed', async (expectedRevision) => {
        const saved = await eventApi.saveVenue(weddingId, nextVenue, expectedRevision);
        recordBackendRevision(weddingId, saved.revision);
        setWeddings((prev) =>
          prev.map((w) =>
            w.id === weddingId
              ? {
                  ...w,
                  revision: saved.revision,
                  venue: saved.venue,
                }
              : w
          )
        );
      });
    },
    [enqueueBackendSync, recordBackendRevision, services.eventApi]
  );

  const syncGuestsToBackend = useCallback(
    (
      weddingId: string,
      nextGuests: Guest[],
      importId?: string,
      nextHouseholds?: Household[]
    ) => {
      if (!services.eventApi || !authTokenRef.current) return;
      const eventApi = services.eventApi;
      enqueueBackendSync(weddingId, 'Guest sync failed', async (expectedRevision) => {
        const res = await eventApi.syncHouseholdsAndGuests(
          weddingId,
          nextGuests,
          expectedRevision,
          importId,
          nextHouseholds
        );
        recordBackendRevision(weddingId, res.revision);
        setWeddings((prev) =>
          prev.map((w) =>
            w.id === weddingId
              ? {
                  ...w,
                  revision: res.revision,
                  households: res.households,
                  guests: res.guests.map((rg) => {
                    const localMatch = w.guests.find((lg) => lg.id === rg.id);
                    return {
                      ...rg,
                      assignmentReason: localMatch?.assignmentReason ?? rg.assignmentReason,
                    };
                  }),
                }
              : w
          )
        );
      });
    },
    [enqueueBackendSync, recordBackendRevision, services.eventApi]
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
      if (services.backendConfigured && services.eventApi && authTokenRef.current) {
        const eventApi = services.eventApi;
        void (async () => {
          setIsSyncingBackend(true);
          try {
            const created = await eventApi.createEvent({
              name: payload.eventTitle.trim() || `${payload.coupleNames.trim()} Reception`,
              coupleNames: payload.coupleNames.trim(),
              eventDate: payload.eventDate.trim() || 'December 2026',
              city: payload.city.trim() || 'Udaipur, Rajasthan',
            });
            const initialVenue: Venue = {
              name: payload.venueName.trim(),
              location: payload.city.trim(),
              totalCapacity: 16,
              ceremonyType: 'Heritage Courtyard Banquet',
              heroImage: '/src/assets/images/venue_sangeet_pavilion_1797432715155.jpg',
              notes: 'Configure seating areas and banquet tables in Venue Management.',
              areas: [
                {
                  id: `${created.id}-area-1`,
                  name: 'Main Pavilion',
                  description: 'Primary reception seating overlooking the mandap.',
                  maxCapacity: 32,
                  isStepFree: true,
                  ambience: 'Covered Pavilion',
                },
              ],
              tables: [
                {
                  id: `${created.id}-tbl-1`,
                  name: 'Table 01 · Host Royal',
                  areaId: `${created.id}-area-1`,
                  capacity: 8,
                  shape: 'royal',
                  proximity: 'Near Stage',
                  stepFree: true,
                  vipReserved: true,
                  gridPos: { col: 1, row: 1 },
                },
                {
                  id: `${created.id}-tbl-2`,
                  name: 'Table 02 · Courtyard',
                  areaId: `${created.id}-area-1`,
                  capacity: 8,
                  shape: 'round',
                  proximity: 'Central Courtyard',
                  stepFree: true,
                  vipReserved: false,
                  gridPos: { col: 3, row: 1 },
                },
              ],
            };
            const withVenue = await eventApi.saveVenue(
              created.id,
              initialVenue,
              created.revision ?? 1
            );
            recordBackendRevision(withVenue.id, withVenue.revision);
            setWeddings((prev) => [withVenue, ...prev.filter((w) => w.ownerSub)]);
            setActiveWeddingId(withVenue.id);
            setRepairProposal(null);
            setApiError(null);
            setActiveSection('dashboard');
            pushToast({
              type: 'success',
              title: 'Celebration saved to backend',
              description: `${withVenue.coupleNames} is ready.`,
            });
          } catch (err) {
            handleBackendSyncError(err, 'Could not create celebration');
          } finally {
            setIsSyncingBackend(false);
          }
        })();
        return;
      }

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
            weight: 1.0,
            guestIds: [],
          },
          {
            id: `${id}-rule-2`,
            type: 'accessibility_priority',
            title: 'Respect Step-Free & Wheelchair Access',
            description: 'Assign mobility-priority guests exclusively to step-free tables.',
            enabled: true,
            priority: 'Required',
            weight: 1.0,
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
    [handleBackendSyncError, pushToast, recordBackendRevision, services.backendConfigured, services.eventApi]
  );

  const deleteWedding = useCallback(
    async (weddingId: string) => {
      const target = weddingsRef.current.find((w) => w.id === weddingId);
      if (!target) return;

      const shouldDeleteRemote = isBackendSyncedEvent(target);
      if (shouldDeleteRemote && services.eventApi) {
        setIsSyncingBackend(true);
        setApiError(null);
        try {
          await (syncChainByWeddingRef.current.get(weddingId) ?? Promise.resolve()).catch(
            () => {}
          );
          await services.eventApi.deleteEvent(weddingId);
        } catch (err) {
          handleBackendSyncError(err, 'Could not delete celebration', weddingId);
          setIsSyncingBackend(false);
          return;
        } finally {
          setIsSyncingBackend(false);
        }
      }

      syncChainByWeddingRef.current.delete(weddingId);
      latestRevisionByWeddingRef.current.delete(weddingId);

      const remaining = weddingsRef.current.filter((w) => w.id !== weddingId);
      if (remaining.length > 0) {
        setWeddings(remaining);
        if (activeWeddingId === weddingId) {
          setActiveWeddingId(remaining[0].id);
        }
      } else {
        const emptyId = createId('wed');
        const emptyWedding: WeddingProject = {
          id: emptyId,
          coupleNames: 'New Celebration',
          eventTitle: 'Create or configure your celebration',
          eventDate: 'December 2026',
          city: 'Udaipur, Rajasthan',
          plannerName: 'Anjali Deshmukh',
          plannerRole: 'Lead Celebration Director',
          venue: {
            name: 'Configured Venue',
            location: 'Udaipur, Rajasthan',
            totalCapacity: 0,
            ceremonyType: 'Heritage Courtyard Banquet',
            heroImage: '/src/assets/images/hero_udaipur_courtyard_1797432715393.jpg',
            notes: 'Add seating areas and tables or create a new celebration from My Celebrations.',
            areas: [],
            tables: [],
            zoneGrid: {},
          },
          households: [],
          guests: [],
          rules: [],
          lastSolverRun: null,
          activities: [],
          versions: [],
        };
        setWeddings([emptyWedding]);
        setActiveWeddingId(emptyId);
      }

      setRepairProposal(null);
      setApiError(null);
      pushToast({
        type: 'info',
        title: `Deleted ${target.coupleNames}`,
        description: shouldDeleteRemote
          ? 'Permanently removed event, guests, rules, plan versions, and public lookup tokens.'
          : 'Removed celebration from local workspace.',
      });
    },
    [activeWeddingId, handleBackendSyncError, isBackendSyncedEvent, pushToast, services.eventApi]
  );

  const resetDemoData = useCallback(() => {
    latestRevisionByWeddingRef.current.clear();
    syncChainByWeddingRef.current.clear();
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
      const targetId = activeWedding.id;
      const nextVenue: Venue = { ...activeWedding.venue, ...patch };
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({ type: 'success', title: 'Venue details saved' });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const addArea = useCallback(
    (area: Omit<SeatingArea, 'id'>) => {
      const id = createId('area');
      const targetId = activeWedding.id;
      const nextVenue: Venue = {
        ...activeWedding.venue,
        areas: [...activeWedding.venue.areas, { ...area, id }],
      };
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({ type: 'success', title: `Added ${area.name}` });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const updateArea = useCallback(
    (areaId: string, patch: Partial<SeatingArea>) => {
      const targetId = activeWedding.id;
      const nextVenue: Venue = {
        ...activeWedding.venue,
        areas: activeWedding.venue.areas.map((a) => (a.id === areaId ? { ...a, ...patch } : a)),
      };
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({ type: 'success', title: 'Seating area updated' });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const deleteArea = useCallback(
    (areaId: string) => {
      const area = activeWedding.venue.areas.find((a) => a.id === areaId);
      const removedTableIds = new Set(
        activeWedding.venue.tables.filter((t) => t.areaId === areaId).map((t) => t.id)
      );
      const targetId = activeWedding.id;
      const nextVenue: Venue = {
        ...activeWedding.venue,
        areas: activeWedding.venue.areas.filter((a) => a.id !== areaId),
        tables: activeWedding.venue.tables.filter((t) => t.areaId !== areaId),
      };
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({ type: 'info', title: 'Seating area removed' });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const addTable = useCallback(
    (table: Omit<SeatingTable, 'id'>) => {
      const id = createId('tbl');
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

      let resolvedPos = table.gridPos;
      if (!resolvedPos) {
        const occupied = resolveTableGridPositions(activeWedding.venue.tables);
        outer: for (let r = 0; r < GRID_ROWS; r++) {
          for (let c = 0; c < GRID_COLS; c++) {
            if (!occupied.has(`${r}-${c}`)) {
              resolvedPos = { col: c, row: r };
              break outer;
            }
          }
        }
      }
      const nextTable: SeatingTable = { ...table, id, gridPos: resolvedPos };
      const nextVenue: Venue = {
        ...activeWedding.venue,
        tables: [...activeWedding.venue.tables, nextTable],
      };

      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: {
            ...w.venue,
            tables: [...w.venue.tables, nextTable],
          },
        }),
        {
          action: 'Table Added',
          detail: `Configured ${table.name} (${table.capacity} seats).`,
          section: 'venue',
        }
      );
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({ type: 'success', title: `Added ${table.name}` });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const updateTable = useCallback(
    (tableId: string, patch: Partial<SeatingTable>) => {
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const nextVenue: Venue = {
        ...activeWedding.venue,
        tables: activeWedding.venue.tables.map((t) => (t.id === tableId ? { ...t, ...patch } : t)),
      };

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
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({ type: 'success', title: 'Table settings saved' });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const deleteTable = useCallback(
    (tableId: string) => {
      const table = activeWedding.venue.tables.find((t) => t.id === tableId);
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const nextVenue: Venue = {
        ...activeWedding.venue,
        tables: activeWedding.venue.tables.filter((t) => t.id !== tableId),
      };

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
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({ type: 'info', title: 'Table removed' });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const paintZoneCell = useCallback(
    (cellKey: string, zone: ThermalZone) => {
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

      mutateActiveWedding((w) => {
        const nextGrid = { ...(w.venue.zoneGrid ?? {}) };
        nextGrid[cellKey] = zone;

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

      if (shouldSync) {
        if (zoneSyncTimerRef.current !== null) {
          window.clearTimeout(zoneSyncTimerRef.current);
        }
        zoneSyncTimerRef.current = window.setTimeout(() => {
          zoneSyncTimerRef.current = null;
          const latest = weddingsRef.current.find((w) => w.id === targetId);
          if (latest && latest.ownerSub) {
            syncVenueToBackend(targetId, latest.venue);
          }
        }, 450);
      }
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, syncVenueToBackend]
  );

  const paintTableZone = useCallback(
    (tableId: string, zone: ThermalZone) => {
      const targetTable = activeWedding.venue.tables.find((t) => t.id === tableId);
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

      let syncedVenue: Venue | null = null;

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
            const pos =
              resolvedPos ?? { col: (idx * 2) % GRID_COLS, row: Math.floor((idx * 2) / GRID_COLS) };
            nextGrid[`${pos.row}-${pos.col}`] = zone;
            return { ...t, thermalZone: zone, gridPos: pos };
          });
          syncedVenue = {
            ...w.venue,
            zoneGrid: nextGrid,
            tables: nextTables,
          };
          return {
            ...w,
            venue: syncedVenue,
          };
        },
        {
          action: 'Zone Comfort Updated',
          detail: `Set ${targetTable?.name ?? 'table'} to ${zone} zone.`,
          section: 'venue',
        }
      );
      if (shouldSync && syncedVenue) {
        syncVenueToBackend(targetId, syncedVenue);
      }
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, syncVenueToBackend]
  );

  const moveTableGridPos = useCallback(
    (tableId: string, col: number, row: number) => {
      const clampedCol = Math.max(0, Math.min(GRID_COLS - 1, col));
      const clampedRow = Math.max(0, Math.min(GRID_ROWS - 1, row));
      const targetTable = activeWedding.venue.tables.find((t) => t.id === tableId);
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

      const cellZone = activeWedding.venue.zoneGrid?.[`${clampedRow}-${clampedCol}`];
      const nextVenue: Venue = {
        ...activeWedding.venue,
        tables: activeWedding.venue.tables.map((t) =>
          t.id === tableId
            ? {
                ...t,
                gridPos: { col: clampedCol, row: clampedRow },
                thermalZone: cellZone ?? t.thermalZone ?? 'neutral',
              }
            : t
        ),
      };

      mutateActiveWedding(
        (w) => ({
          ...w,
          venue: {
            ...w.venue,
            tables: nextVenue.tables,
          },
        }),
        {
          action: 'Table Repositioned',
          detail: `Moved ${targetTable?.name ?? 'table'} on venue floor grid.`,
          section: 'venue',
        }
      );
      if (shouldSync) syncVenueToBackend(targetId, nextVenue);
      pushToast({
        type: 'success',
        title: 'Table position updated',
        description: targetTable?.name,
      });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]
  );

  const resetVenueZones = useCallback(() => {
    const targetId = activeWedding.id;
    const shouldSync = isBackendSyncedEvent(activeWedding);
    const nextVenue: Venue = {
      ...activeWedding.venue,
      zoneGrid: {},
      tables: activeWedding.venue.tables.map((t) => ({ ...t, thermalZone: 'neutral' })),
    };

    mutateActiveWedding(
      (w) => ({
        ...w,
        venue: nextVenue,
      }),
      {
        action: 'Venue Zones Reset',
        detail: 'Reset all painted floor zones and tables to balanced Neutral.',
        section: 'venue',
      }
    );
    if (shouldSync) syncVenueToBackend(targetId, nextVenue);
    pushToast({
      type: 'info',
      title: 'Venue zones reset',
      description: 'All floor cells and tables restored to Neutral.',
    });
  }, [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncVenueToBackend]);

  // Guest CRUD
  const addGuest = useCallback(
    (guest: Omit<Guest, 'id'>) => {
      const id = createId('g');
      const newGuest: Guest = { ...guest, id };
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const nextGuests = [newGuest, ...activeWedding.guests];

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
      if (shouldSync) syncGuestsToBackend(targetId, nextGuests, undefined, activeWedding.households);
      pushToast({ type: 'success', title: `${guest.fullName} added to guest list` });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncGuestsToBackend]
  );

  const importGuests = useCallback(
    (guestsToImport: Omit<Guest, 'id'>[], fileName?: string) => {
      if (guestsToImport.length === 0) return;
      const stamp = Date.now();
      const newGuests: Guest[] = guestsToImport.map((g, idx) => ({
        ...g,
        id: `g-imp-${stamp}-${idx}`,
      }));
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const nextGuests = [...newGuests, ...activeWedding.guests];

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
      if (shouldSync) {
        syncGuestsToBackend(targetId, nextGuests, `imp-${stamp}`, activeWedding.households);
      }
      pushToast({
        type: 'success',
        title: `Imported ${newGuests.length} guest(s)`,
        description: fileName ? `Source: ${fileName}` : 'Added to guest directory.',
      });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, services.versionApi.kind, syncGuestsToBackend]
  );

  const updateGuest = useCallback(
    (guestId: string, patch: Partial<Guest>) => {
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const nextGuests = activeWedding.guests.map((g) => {
        if (g.id !== guestId) return g;
        const next = { ...g, ...patch };
        if (next.rsvpStatus === 'Declined' || !next.assignedTableId) {
          next.assignedTableId = null;
          next.lockedSeat = false;
        }
        return next;
      });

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
      if (shouldSync) syncGuestsToBackend(targetId, nextGuests, undefined, activeWedding.households);
      pushToast({ type: 'success', title: 'Guest details updated' });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncGuestsToBackend]
  );

  const deleteGuest = useCallback(
    (guestId: string) => {
      const guest = activeWedding.guests.find((g) => g.id === guestId);
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync && services.eventApi) {
        const eventApi = services.eventApi;
        enqueueBackendSync(targetId, 'Could not remove guest', async (expectedRevision) => {
          const res = await eventApi.deleteGuest(targetId, guestId, expectedRevision);
          recordBackendRevision(targetId, res.revision);
          setWeddings((prev) =>
            prev.map((w) =>
              w.id === targetId
                ? { ...w, revision: res.revision, households: res.households, guests: res.guests }
                : w
            )
          );
        });
      }
      pushToast({ type: 'info', title: `${guest?.fullName ?? 'Guest'} removed` });
    },
    [activeWedding, enqueueBackendSync, isBackendSyncedEvent, mutateActiveWedding, pushToast, recordBackendRevision, services.eventApi]
  );

  const assignGuestToTable = useCallback(
    (
      guestId: string,
      tableId: string | null,
      reason?: string,
      _options?: { preventInvalid?: boolean }
    ): boolean => {
      const guest = activeWedding.guests.find((g) => g.id === guestId);
      if (!guest) return false;

      const check = validateManualPlacement(activeWedding, guestId, tableId);
      if (!check.valid) {
        pushToast({
          type: 'warning',
          title: 'Placement blocked by hard constraint',
          description: check.reason,
        });
        return false;
      }

      const table = tableId ? activeWedding.venue.tables.find((t) => t.id === tableId) : null;
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const previousGuests = activeWedding.guests;
      const preMoveAssignments = buildAssignmentsRecord(previousGuests);

      const nextGuests = activeWedding.guests.map((g) =>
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
      );

      mutateActiveWedding(
        (w) => ({
          ...w,
          guests: nextGuests,
        }),
        {
          action: tableId ? 'Seat Reassigned' : 'Guest Unassigned',
          detail: tableId
            ? `Seated ${guest.fullName} at ${table?.name ?? 'table'}.`
            : `Returned ${guest.fullName} to unassigned list.`,
          section: 'seating-plan',
        }
      );

      if (shouldSync && services.eventApi) {
        const eventApi = services.eventApi;
        enqueueBackendSync(targetId, 'Placement sync failed', async (expectedRevision) => {
          const authCheck = await eventApi.validatePlacement(targetId, {
            guestId,
            targetTableId: tableId,
            mode: 'respect_locks',
            currentGuestAssignments: preMoveAssignments,
          });
          if (!authCheck.isValid) {
            setWeddings((prev) =>
              prev.map((w) => (w.id === targetId ? { ...w, guests: previousGuests } : w))
            );
            const errText = authCheck.reason || 'Placement rejected by backend constraint validator.';
            setApiError(errText);
            pushToast({
              type: 'warning',
              title: 'Placement rejected by server validator',
              description: errText,
            });
            return;
          }

          const latestHh = weddingsRef.current.find((w) => w.id === targetId)?.households;
          const res = await eventApi.syncHouseholdsAndGuests(
            targetId,
            nextGuests,
            expectedRevision,
            undefined,
            latestHh
          );
          recordBackendRevision(targetId, res.revision);
          setWeddings((prev) =>
            prev.map((w) =>
              w.id === targetId
                ? {
                    ...w,
                    revision: res.revision,
                    households: res.households,
                    guests: res.guests.map((rg) => {
                      const localMatch = nextGuests.find((lg) => lg.id === rg.id);
                      return {
                        ...rg,
                        assignmentReason: localMatch?.assignmentReason ?? rg.assignmentReason,
                      };
                    }),
                  }
                : w
            )
          );
        });
      }

      pushToast({
        type: 'success',
        title: tableId ? `Seated at ${table?.name ?? 'table'}` : 'Moved to unassigned',
        description: guest.fullName,
      });
      return true;
    },
    [
      activeWedding,
      enqueueBackendSync,
      isBackendSyncedEvent,
      mutateActiveWedding,
      pushToast,
      recordBackendRevision,
      services.eventApi,
    ]
  );

  const swapGuests = useCallback(
    (guestAId: string, guestBId: string, _options?: { preventInvalid?: boolean }): boolean => {
      const guestA = activeWedding.guests.find((g) => g.id === guestAId);
      const guestB = activeWedding.guests.find((g) => g.id === guestBId);
      if (!guestA || !guestB) return false;

      const check = validateManualSwap(activeWedding, guestAId, guestBId);
      if (!check.valid) {
        pushToast({
          type: 'warning',
          title: 'Seat swap blocked by hard constraint',
          description: check.reason,
        });
        return false;
      }

      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const previousGuests = activeWedding.guests;
      const preSwapAssignments = buildAssignmentsRecord(previousGuests);

      const nextGuests = activeWedding.guests.map((g) => {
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
      });

      mutateActiveWedding(
        (w) => ({
          ...w,
          guests: nextGuests,
        }),
        {
          action: 'Guests Swapped',
          detail: `Swapped ${guestA.fullName} and ${guestB.fullName}.`,
          section: 'seating-plan',
        }
      );

      if (shouldSync && services.eventApi) {
        const eventApi = services.eventApi;
        enqueueBackendSync(targetId, 'Swap sync failed', async (expectedRevision) => {
          const authCheck = await eventApi.validatePlacement(targetId, {
            guestId: guestAId,
            targetTableId: null,
            swapWithGuestId: guestBId,
            mode: 'respect_locks',
            currentGuestAssignments: preSwapAssignments,
          });
          if (!authCheck.isValid) {
            setWeddings((prev) =>
              prev.map((w) => (w.id === targetId ? { ...w, guests: previousGuests } : w))
            );
            const errText = authCheck.reason || 'Seat swap rejected by backend constraint validator.';
            setApiError(errText);
            pushToast({
              type: 'warning',
              title: 'Seat swap rejected by server validator',
              description: errText,
            });
            return;
          }

          const latestHh = weddingsRef.current.find((w) => w.id === targetId)?.households;
          const res = await eventApi.syncHouseholdsAndGuests(
            targetId,
            nextGuests,
            expectedRevision,
            undefined,
            latestHh
          );
          recordBackendRevision(targetId, res.revision);
          setWeddings((prev) =>
            prev.map((w) =>
              w.id === targetId
                ? {
                    ...w,
                    revision: res.revision,
                    households: res.households,
                    guests: res.guests.map((rg) => {
                      const localMatch = nextGuests.find((lg) => lg.id === rg.id);
                      return {
                        ...rg,
                        assignmentReason: localMatch?.assignmentReason ?? rg.assignmentReason,
                      };
                    }),
                  }
                : w
            )
          );
        });
      }

      pushToast({
        type: 'success',
        title: 'Seats swapped',
        description: `${guestA.fullName} ↔ ${guestB.fullName}`,
      });
      return true;
    },
    [
      activeWedding,
      enqueueBackendSync,
      isBackendSyncedEvent,
      mutateActiveWedding,
      pushToast,
      recordBackendRevision,
      services.eventApi,
    ]
  );

  const toggleGuestLock = useCallback(
    (guestId: string) => {
      const guest = activeWedding.guests.find((g) => g.id === guestId);
      if (!guest) return;
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const nextGuests = activeWedding.guests.map((g) =>
        g.id === guestId ? { ...g, lockedSeat: !g.lockedSeat } : g
      );

      mutateActiveWedding((w) => ({
        ...w,
        guests: nextGuests,
      }));
      if (shouldSync) syncGuestsToBackend(targetId, nextGuests, undefined, activeWedding.households);
      pushToast({
        type: 'info',
        title: guest.lockedSeat ? 'Seat unlocked' : 'Seat locked',
        description: `${guest.fullName} ${
          guest.lockedSeat
            ? 'can now be moved by the solver.'
            : 'will remain pinned during solver runs.'
        }`,
      });
    },
    [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncGuestsToBackend]
  );

  const pinTargetToTable = useCallback(
    (
      targetType: 'household' | 'guest',
      targetId: string,
      tableId: string | null
    ): boolean => {
      if (tableId !== null && !activeWedding.venue.tables.some((t) => t.id === tableId)) {
        pushToast({
          type: 'warning',
          title: 'Invalid table selected',
          description: 'The selected banquet table does not exist in this venue.',
        });
        return false;
      }

      const targetWeddingId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);
      const table = tableId
        ? activeWedding.venue.tables.find((t) => t.id === tableId) ?? null
        : null;

      let affectedHouseholdId: string | null = null;
      let shouldUpdateHouseholdPin = false;
      let affectedGuestIds: Set<string> = new Set();

      if (targetType === 'household') {
        const hh = (activeWedding.households ?? []).find((h) => h.id === targetId);
        if (!hh) {
          const matchedGuests = activeWedding.guests.filter(
            (g) => (g.familyGroup || g.fullName) === targetId
          );
          if (matchedGuests.length === 0) return false;
          affectedGuestIds = new Set(matchedGuests.map((g) => g.id));
          affectedHouseholdId = matchedGuests[0].householdId ?? null;
          shouldUpdateHouseholdPin = Boolean(affectedHouseholdId);
        } else {
          affectedHouseholdId = hh.id;
          shouldUpdateHouseholdPin = true;
          affectedGuestIds = new Set([
            ...hh.guestIds,
            ...activeWedding.guests.filter((g) => g.householdId === hh.id).map((g) => g.id),
          ]);
        }
      } else {
        const guest = activeWedding.guests.find((g) => g.id === targetId);
        if (!guest) return false;
        if (guest.rsvpStatus === 'Declined' && tableId !== null) {
          pushToast({
            type: 'warning',
            title: 'Cannot pin declined guest',
            description: `${guest.fullName} has declined the RSVP.`,
          });
          return false;
        }
        affectedHouseholdId = guest.householdId ?? null;
        if (affectedHouseholdId) {
          const hh = (activeWedding.households ?? []).find((h) => h.id === affectedHouseholdId);
          if (hh && hh.enforceIntegrity) {
            shouldUpdateHouseholdPin = true;
            affectedGuestIds = new Set([
              ...hh.guestIds,
              ...activeWedding.guests.filter((g) => g.householdId === hh.id).map((g) => g.id),
            ]);
          } else {
            shouldUpdateHouseholdPin = hh ? hh.guestIds.length <= 1 : false;
            affectedGuestIds = new Set([guest.id]);
          }
        } else {
          affectedGuestIds = new Set([guest.id]);
        }
      }

      if (table) {
        const movingGuests = activeWedding.guests.filter(
          (g) => affectedGuestIds.has(g.id) && isGuestActiveForSeating(g)
        );
        const alreadyAtTable = activeWedding.guests.filter(
          (g) =>
            isGuestActiveForSeating(g) &&
            g.assignedTableId === table.id &&
            !affectedGuestIds.has(g.id)
        );
        const movingUnits = movingGuests.reduce((acc, g) => acc + getGuestSeatUnits(g), 0);
        const seatedUnits = alreadyAtTable.reduce((acc, g) => acc + getGuestSeatUnits(g), 0);
        if (seatedUnits + movingUnits > table.capacity) {
          pushToast({
            type: 'warning',
            title: 'Cannot pin to table (capacity)',
            description: `${table.name} needs ${movingUnits} seat unit(s), only ${Math.max(
              0,
              table.capacity - seatedUnits
            )} remaining.`,
          });
          return false;
        }

        const movingWc = movingGuests.filter((g) => g.accessibility === 'Wheelchair Access').length;
        const seatedWc = alreadyAtTable.filter((g) => g.accessibility === 'Wheelchair Access').length;
        const tableWcCap = getTableWheelchairCapacity(table);
        if (seatedWc + movingWc > tableWcCap) {
          pushToast({
            type: 'warning',
            title: 'Wheelchair clearance exceeded',
            description: `${table.name} supports at most ${tableWcCap} wheelchair space(s).`,
          });
          return false;
        }

        if (movingGuests.some(needsStepFree) && !table.stepFree) {
          pushToast({
            type: 'warning',
            title: 'Step-free table required',
            description: `${table.name} is not step-free for mobility-assisted guests.`,
          });
          return false;
        }
        if (
          movingGuests.some((g) => g.coldSensitive) &&
          (table.thermalZone ?? 'neutral') === 'draughty'
        ) {
          pushToast({
            type: 'warning',
            title: 'Draughty zone conflict',
            description: `${table.name} is marked draughty and cannot seat cold-sensitive guests.`,
          });
          return false;
        }

        const sepRules = activeWedding.rules.filter(
          (r) => r.enabled && r.type === 'separate' && r.priority === 'Required'
        );
        for (const r of sepRules) {
          const ruleGuests = new Set(resolveRuleGuestIds(r, activeWedding, true));
          const movingInRule = movingGuests.filter((g) => ruleGuests.has(g.id));
          if (movingInRule.length === 0) continue;
          const peersInRule = alreadyAtTable.filter((g) => ruleGuests.has(g.id));
          if (peersInRule.length > 0 || movingInRule.length > 1) {
            pushToast({
              type: 'warning',
              title: 'Separation rule conflict',
              description: `Pinning to ${table.name} violates "${r.title}".`,
            });
            return false;
          }
        }
      }

      const nextHouseholds = (activeWedding.households ?? []).map((h) =>
        shouldUpdateHouseholdPin && h.id === affectedHouseholdId
          ? { ...h, pinnedTableId: tableId }
          : h
      );
      const nextGuests = activeWedding.guests.map((g) => {
        if (!affectedGuestIds.has(g.id)) return g;
        if (tableId === null) {
          return {
            ...g,
            pinnedTableId: null,
            lockedSeat: false,
            assignmentReason: 'Pin removed by organiser',
          };
        }
        return {
          ...g,
          pinnedTableId: tableId,
          assignedTableId: tableId,
          lockedSeat: true,
          assignmentReason: `Pinned to ${table?.name ?? tableId}`,
        };
      });

      mutateActiveWedding(
        (w) => ({
          ...w,
          households: nextHouseholds,
          guests: nextGuests,
        }),
        {
          action: tableId ? 'Table Pin Applied' : 'Table Pin Removed',
          detail: tableId
            ? `Pinned ${affectedGuestIds.size} guest(s) to ${table?.name ?? tableId}.`
            : `Cleared table pin for ${affectedGuestIds.size} guest(s).`,
          section: 'rules',
        }
      );

      if (shouldSync && services.eventApi) {
        const eventApi = services.eventApi;
        const hhExists =
          shouldUpdateHouseholdPin &&
          affectedHouseholdId &&
          (activeWedding.households ?? []).some((h) => h.id === affectedHouseholdId);
        if (hhExists && affectedHouseholdId) {
          const hhGuests = nextGuests.filter((g) => g.householdId === affectedHouseholdId);
          enqueueBackendSync(targetWeddingId, 'Pin update failed', async (expectedRevision) => {
            const res = await eventApi.updateHouseholdPin(
              targetWeddingId,
              affectedHouseholdId!,
              tableId,
              expectedRevision,
              hhGuests
            );
            recordBackendRevision(targetWeddingId, res.revision);
            setWeddings((prev) =>
              prev.map((w) =>
                w.id === targetWeddingId
                  ? { ...w, revision: res.revision, households: res.households, guests: res.guests }
                  : w
              )
            );
          });
        } else {
          syncGuestsToBackend(targetWeddingId, nextGuests, undefined, nextHouseholds);
        }
      }

      pushToast({
        type: 'success',
        title: tableId ? `Pinned to ${table?.name}` : 'Table pin cleared',
      });
      return true;
    },
    [
      activeWedding,
      enqueueBackendSync,
      isBackendSyncedEvent,
      mutateActiveWedding,
      pushToast,
      recordBackendRevision,
      services.eventApi,
      syncGuestsToBackend,
    ]
  );

  const clearAllUnlockedAssignments = useCallback(() => {
    const targetId = activeWedding.id;
    const shouldSync = isBackendSyncedEvent(activeWedding);
    const nextGuests = activeWedding.guests.map((g) =>
      g.lockedSeat ? g : { ...g, assignedTableId: null, assignmentReason: undefined }
    );

    mutateActiveWedding(
      (w) => ({
        ...w,
        guests: nextGuests,
      }),
      {
        action: 'Unlocked Seats Cleared',
        detail: 'Cleared all unlocked table assignments while preserving pinned VIP seats.',
        section: 'seating-plan',
      }
    );
    if (shouldSync) syncGuestsToBackend(targetId, nextGuests, undefined, activeWedding.households);
    pushToast({
      type: 'info',
      title: 'Unlocked seats cleared',
      description: 'Locked seats were preserved.',
    });
  }, [activeWedding, isBackendSyncedEvent, mutateActiveWedding, pushToast, syncGuestsToBackend]);

  // Rules CRUD
  const addRule = useCallback(
    (rule: Omit<SeatingRule, 'id'>) => {
      const id = createId('rule');
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync && services.eventApi) {
        const eventApi = services.eventApi;
        enqueueBackendSync(targetId, 'Rule sync failed', async (expectedRevision) => {
          const res = await eventApi.addRule(targetId, { ...rule, id }, expectedRevision);
          recordBackendRevision(targetId, res.revision);
          setWeddings((prev) =>
            prev.map((w) =>
              w.id === targetId ? { ...w, revision: res.revision, rules: res.rules } : w
            )
          );
        });
      }
      pushToast({ type: 'success', title: 'Seating rule added' });
    },
    [activeWedding, enqueueBackendSync, isBackendSyncedEvent, mutateActiveWedding, pushToast, recordBackendRevision, services.eventApi]
  );

  const updateRule = useCallback(
    (ruleId: string, patch: Partial<SeatingRule>) => {
      const existing = activeWedding.rules.find((r) => r.id === ruleId);
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

      setRepairProposal(null);
      mutateActiveWedding((w) => ({
        ...w,
        rules: w.rules.map((r) => (r.id === ruleId ? { ...r, ...patch } : r)),
      }));
      if (shouldSync && services.eventApi && existing) {
        const eventApi = services.eventApi;
        const mergedRule: SeatingRule = { ...existing, ...patch };
        enqueueBackendSync(targetId, 'Rule update failed', async (expectedRevision) => {
          const res = await eventApi.updateRule(targetId, mergedRule, expectedRevision);
          recordBackendRevision(targetId, res.revision);
          setWeddings((prev) =>
            prev.map((w) =>
              w.id === targetId ? { ...w, revision: res.revision, rules: res.rules } : w
            )
          );
        });
      }
      pushToast({ type: 'success', title: 'Seating rule updated' });
    },
    [activeWedding, enqueueBackendSync, isBackendSyncedEvent, mutateActiveWedding, pushToast, recordBackendRevision, services.eventApi]
  );

  const toggleRule = useCallback(
    (ruleId: string) => {
      const target = activeWedding.rules.find((r) => r.id === ruleId);
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync && services.eventApi && target) {
        const eventApi = services.eventApi;
        const toggledRule: SeatingRule = { ...target, enabled: !target.enabled };
        enqueueBackendSync(targetId, 'Rule toggle failed', async (expectedRevision) => {
          const res = await eventApi.updateRule(targetId, toggledRule, expectedRevision);
          recordBackendRevision(targetId, res.revision);
          setWeddings((prev) =>
            prev.map((w) =>
              w.id === targetId ? { ...w, revision: res.revision, rules: res.rules } : w
            )
          );
        });
      }
    },
    [activeWedding, enqueueBackendSync, isBackendSyncedEvent, mutateActiveWedding, recordBackendRevision, services.eventApi]
  );

  const deleteRule = useCallback(
    (ruleId: string) => {
      const target = activeWedding.rules.find((r) => r.id === ruleId);
      const targetId = activeWedding.id;
      const shouldSync = isBackendSyncedEvent(activeWedding);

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
      if (shouldSync && services.eventApi) {
        const eventApi = services.eventApi;
        enqueueBackendSync(targetId, 'Rule delete failed', async (expectedRevision) => {
          const res = await eventApi.deleteRule(targetId, ruleId, expectedRevision);
          recordBackendRevision(targetId, res.revision);
          setWeddings((prev) =>
            prev.map((w) =>
              w.id === targetId ? { ...w, revision: res.revision, rules: res.rules } : w
            )
          );
        });
      }
      pushToast({ type: 'info', title: 'Seating rule deleted' });
    },
    [activeWedding, enqueueBackendSync, isBackendSyncedEvent, mutateActiveWedding, pushToast, recordBackendRevision, services.eventApi]
  );

  // Solver execution
  const executeSolver = useCallback(
    async (mode: 'respect_locks' | 'full_reoptimize') => {
      const targetWedding = activeWedding;
      const syncedRev =
        latestRevisionByWeddingRef.current.get(targetWedding.id) ?? targetWedding.revision;
      setIsSolving(true);
      setApiError(null);
      try {
        if (services.solverApi.kind === 'local-adapter') {
          await new Promise((resolve) => setTimeout(resolve, 260));
        } else {
          await (syncChainByWeddingRef.current.get(targetWedding.id) ?? Promise.resolve()).catch(
            () => {}
          );
        }
        const latestWedding =
          weddingsRef.current.find((w) => w.id === targetWedding.id) ?? targetWedding;
        const result = await services.solverApi.solveSeating({
          wedding: {
            ...latestWedding,
            revision:
              latestRevisionByWeddingRef.current.get(latestWedding.id) ??
              syncedRev ??
              latestWedding.revision,
          },
          mode,
        });

        recordBackendRevision(targetWedding.id, result.revision);
        mutateWeddingById(
          targetWedding.id,
          (w) => {
            const existingVersions = w.versions ?? [];
            if (result.versionSnapshot) {
              const nextVersions = [
                ...existingVersions.filter((v) => v.id !== result.versionSnapshot!.id),
                result.versionSnapshot,
              ].slice(-25);
              return {
                ...w,
                revision: result.revision ?? w.revision,
                guests: result.updatedGuests,
                lastSolverRun: result.summary,
                versions: nextVersions,
              };
            }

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
              result.adapterOrigin,
              result.summary.softScore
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
    [activeWedding, mutateWeddingById, pushToast, recordBackendRevision, services.solverApi, services.versionApi.kind]
  );

  // Repair Mode
  const generateRepairProposal = useCallback(
    async (
      mode: 'respect_locks' | 'full_reoptimize' = 'respect_locks',
      baselineVersionId?: string
    ) => {
      const targetWedding = activeWedding;
      setIsGeneratingRepair(true);
      setApiError(null);
      try {
        await (syncChainByWeddingRef.current.get(targetWedding.id) ?? Promise.resolve()).catch(
          () => {}
        );
        const latestWedding =
          weddingsRef.current.find((w) => w.id === targetWedding.id) ?? targetWedding;
        const baselineVersion = baselineVersionId
          ? (latestWedding.versions ?? []).find((v) => v.id === baselineVersionId) ?? null
          : null;
        const proposal = await services.repairApi.generateRepairProposal({
          wedding: {
            ...latestWedding,
            revision:
              latestRevisionByWeddingRef.current.get(latestWedding.id) ?? latestWedding.revision,
          },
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
    const targetId = activeWedding.id;
    const shouldSyncBackend =
      isBackendSyncedEvent(activeWedding) && applied.adapterOrigin === 'backend-api';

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

    if (shouldSyncBackend && services.eventApi) {
      const eventApi = services.eventApi;
      enqueueBackendSync(targetId, 'Could not save repaired plan', async (expectedRevision) => {
        const latest = weddingsRef.current.find((w) => w.id === targetId) ?? activeWedding;
        await services.repairApi.generateRepairProposal({
          wedding: { ...latest, revision: expectedRevision },
          mode: applied.mode,
          apply: true,
        });
        const fresh = await eventApi.getEvent(targetId);
        recordBackendRevision(fresh.id, fresh.revision);
        setWeddings((prev) => prev.map((w) => (w.id === fresh.id ? fresh : w)));
      });
    }

    setRepairProposal(null);
    pushToast({
      type: 'success',
      title: 'Repaired seating plan applied',
      description: 'Saved as a new version snapshot in Version History.',
    });
  }, [
    activeWedding,
    enqueueBackendSync,
    isBackendSyncedEvent,
    mutateActiveWedding,
    pushToast,
    recordBackendRevision,
    repairProposal,
    services.eventApi,
    services.repairApi,
    services.versionApi.kind,
  ]);

  const discardRepairProposal = useCallback(() => {
    setRepairProposal(null);
    pushToast({
      type: 'info',
      title: 'Repair preview discarded',
      description: 'Live seating assignments remain unchanged.',
    });
  }, [pushToast]);

  // Version History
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
        await (syncChainByWeddingRef.current.get(targetWedding.id) ?? Promise.resolve()).catch(
          () => {}
        );
        const latestWedding =
          weddingsRef.current.find((w) => w.id === targetWedding.id) ?? targetWedding;
        const { version, restoredGuests, revision } = await services.versionApi.restoreVersion({
          wedding: {
            ...latestWedding,
            revision:
              latestRevisionByWeddingRef.current.get(latestWedding.id) ?? latestWedding.revision,
          },
          versionId,
        });

        recordBackendRevision(targetWedding.id, revision);
        mutateWeddingById(
          targetWedding.id,
          (w) => {
            const existing = w.versions ?? [];
            if (services.versionApi.kind === 'backend-api') {
              return {
                ...w,
                revision: revision ?? w.revision,
                guests: restoredGuests,
                versions: [...existing.filter((v) => v.id !== version.id), version].slice(-25),
              };
            }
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
    [activeWedding, mutateWeddingById, pushToast, recordBackendRevision, services.versionApi]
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
    authSession,
    isAuthenticating,
    isSyncingBackend,
    loginWithBackend,
    registerWithBackend,
    confirmWithBackend,
    logoutFromBackend,
    refreshEventsFromBackend,
    enablePublicLookup,
    revokePublicLookup,
    findPublicSeat,
    navigateTo,
    navigateBack,
    selectWedding,
    createWedding,
    deleteWedding,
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
    pinTargetToTable,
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