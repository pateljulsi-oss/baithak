import {
  Guest,
  Household,
  RepairProposal,
  RuleType,
  SeatingArea,
  SeatingRule,
  SeatingTable,
  SeatingVersion,
  SoftScoreBreakdown,
  SolverRunSummary,
  Venue,
  WeddingProject,
} from '../types/baithak';
import { computeRepairDiff } from './baithakContracts';

const DEFAULT_HERO_IMAGE = '/src/assets/images/hero_udaipur_courtyard_1797432715393.jpg';

export interface BackendGuest {
  id: string;
  full_name: string;
  title?: string | null;
  category: Guest['category'];
  household_id?: string | null;
  family_group: string;
  wedding_side?: string | null;
  age_group: Guest['ageGroup'];
  cold_sensitive: boolean;
  is_vip: boolean;
  rsvp_status: Guest['rsvpStatus'];
  dietary: string;
  accessibility: Guest['accessibility'];
  seat_units?: number | null;
  companion_guest_id?: string | null;
  seating_preference: Guest['seatingPreference'];
  notes?: string | null;
  assigned_table_id?: string | null;
  locked_seat: boolean;
}

export interface BackendHousehold {
  id: string;
  name: string;
  guest_ids: string[];
  enforce_integrity: boolean;
  pinned_table_id?: string | null;
  is_vip: boolean;
  importance_weight?: number;
  notes?: string;
}

export interface BackendTable {
  id: string;
  name: string;
  area_id: string;
  capacity: number;
  shape: SeatingTable['shape'];
  proximity: SeatingTable['proximity'];
  step_free: boolean;
  vip_reserved: boolean;
  thermal_zone: NonNullable<SeatingTable['thermalZone']>;
  near_heater?: boolean;
  x?: number;
  y?: number;
  grid_pos?: { col: number; row: number } | null;
  wheelchair_capacity?: number | null;
}

export interface BackendArea {
  id: string;
  name: string;
  description: string;
  max_capacity: number;
  is_step_free: boolean;
  ambience: SeatingArea['ambience'];
}

export interface BackendVenue {
  name: string;
  location: string;
  total_capacity: number;
  ceremony_type: string;
  notes: string;
  areas: BackendArea[];
  tables: BackendTable[];
  zone_grid: Record<string, NonNullable<SeatingTable['thermalZone']>>;
}

export interface BackendRule {
  id: string;
  type: RuleType | string;
  title: string;
  description: string;
  enabled: boolean;
  priority: 'Required' | 'Preferred';
  weight?: number;
  guest_ids: string[];
  household_ids: string[];
  target_proximity?: SeatingTable['proximity'] | null;
  target_area_id?: string | null;
  min_distance?: number | null;
}

export interface BackendSoftScoreBreakdown {
  total_score?: number | null;
  warmth_score?: number | null;
  heater_proximity_score?: number | null;
  vip_stage_score?: number | null;
  social_preference_score?: number | null;
  preferred_area_score?: number | null;
  keep_apart_distance_score?: number | null;
  balance_score?: number | null;
  disruption_penalty?: number | null;
}

export interface BackendPlan {
  plan_id: string;
  event_id: string;
  version: number;
  parent_plan_id?: string | null;
  parent_version?: number | null;
  created_at: string;
  mode: 'respect_locks' | 'full_reoptimize';
  status: 'VALID' | 'INFEASIBLE' | 'TIMEOUT' | 'INVALID_INPUT';
  seed: number;
  runtime_ms: number;
  household_assignments: Record<string, string | null>;
  guest_assignments: Record<string, string | null>;
  validation_report: {
    is_valid: boolean;
    hard_violations: Array<{ id: string; title: string; detail: string }>;
    summary: string;
  };
  soft_score?: BackendSoftScoreBreakdown | null;
  explanations: Array<{
    household_id: string;
    household_name: string;
    assigned_table_id?: string | null;
    assigned_table_name?: string | null;
    guest_ids: string[];
    reasons: string[];
    warnings: string[];
  }>;
  assigned_guests_count: number;
  unassigned_entities: Array<{ entity_id: string; name: string; reason: string }>;
  diagnostics: string[];
  label: string;
  source: 'solver' | 'repair' | 'manual' | 'restore';
}

export interface BackendEvent {
  id: string;
  owner_sub: string;
  name: string;
  event_date: string;
  city: string;
  couple_names: string;
  revision: number;
  venue: BackendVenue | null;
  households: BackendHousehold[];
  guests: BackendGuest[];
  rules: BackendRule[];
  latest_plan_version: number;
  public_lookup_enabled?: boolean;
}

function readNum(val: number | null | undefined): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

export function fromBackendSoftScore(
  raw?: BackendSoftScoreBreakdown | null
): SoftScoreBreakdown | undefined {
  if (!raw || typeof raw !== 'object') return undefined;

  const mapped: SoftScoreBreakdown = {
    totalScore: readNum(raw.total_score),
    warmthScore: readNum(raw.warmth_score),
    heaterProximityScore: readNum(raw.heater_proximity_score),
    vipStageScore: readNum(raw.vip_stage_score),
    socialPreferenceScore: readNum(raw.social_preference_score),
    preferredAreaScore: readNum(raw.preferred_area_score),
    keepApartDistanceScore: readNum(raw.keep_apart_distance_score),
    balanceScore: readNum(raw.balance_score),
    disruptionPenalty: readNum(raw.disruption_penalty),
  };

  const hasAny = Object.values(mapped).some((v) => v !== undefined);
  if (!hasAny) return undefined;

  return mapped;
}

export function toBackendVenue(venue: Venue): BackendVenue {
  return {
    name: venue.name || 'Celebration Venue',
    location: venue.location || '',
    total_capacity: venue.totalCapacity || 0,
    ceremony_type: venue.ceremonyType || 'Heritage Courtyard Banquet',
    notes: venue.notes || '',
    areas: venue.areas.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description || '',
      max_capacity: Math.max(1, a.maxCapacity),
      is_step_free: a.isStepFree,
      ambience: a.ambience,
    })),
    tables: venue.tables.map((t) => ({
      id: t.id,
      name: t.name,
      area_id: t.areaId,
      capacity: t.capacity,
      shape: t.shape,
      proximity: t.proximity,
      step_free: t.stepFree,
      vip_reserved: t.vipReserved,
      thermal_zone: t.thermalZone ?? 'neutral',
      near_heater: Boolean(t.nearHeater),
      x: t.gridPos ? t.gridPos.col : 0,
      y: t.gridPos ? t.gridPos.row : 0,
      grid_pos: t.gridPos ?? null,
      wheelchair_capacity: t.stepFree ? (t.wheelchairCapacity ?? 2) : 0,
    })),
    zone_grid: venue.zoneGrid ?? {},
  };
}

export function fromBackendVenue(v: BackendVenue | null, fallbackHero = DEFAULT_HERO_IMAGE): Venue {
  if (!v) {
    return {
      name: 'Configured Venue',
      location: '',
      totalCapacity: 0,
      ceremonyType: 'Heritage Courtyard Banquet',
      heroImage: fallbackHero,
      notes: '',
      areas: [],
      tables: [],
      zoneGrid: {},
    };
  }
  return {
    name: v.name,
    location: v.location,
    totalCapacity: v.total_capacity,
    ceremonyType: v.ceremony_type,
    heroImage: fallbackHero,
    notes: v.notes,
    areas: v.areas.map((a) => ({
      id: a.id,
      name: a.name,
      description: a.description,
      maxCapacity: a.max_capacity,
      isStepFree: a.is_step_free,
      ambience: a.ambience,
    })),
    tables: v.tables.map((t) => ({
      id: t.id,
      name: t.name,
      areaId: t.area_id,
      capacity: t.capacity,
      shape: t.shape,
      proximity: t.proximity,
      stepFree: t.step_free,
      vipReserved: t.vip_reserved,
      thermalZone: t.thermal_zone,
      nearHeater: t.near_heater,
      wheelchairCapacity: t.wheelchair_capacity ?? undefined,
      gridPos: t.grid_pos ?? undefined,
    })),
    zoneGrid: v.zone_grid ?? {},
  };
}

export function toBackendGuestInput(g: Guest) {
  return {
    id: g.id,
    full_name: g.fullName,
    title: g.title ?? null,
    category: g.category,
    household_id: g.householdId ?? `hh-${g.id}`,
    family_group: g.familyGroup || 'Individual Guest',
    wedding_side: g.weddingSide ?? null,
    age_group: g.ageGroup,
    cold_sensitive: Boolean(g.coldSensitive),
    is_vip: Boolean(g.isVip),
    rsvp_status: g.rsvpStatus,
    dietary: g.dietary,
    accessibility: g.accessibility,
    seat_units: g.seatUnits,
    companion_guest_id: g.companionGuestId ?? null,
    seating_preference: g.seatingPreference,
    notes: g.notes ?? null,
    assigned_table_id: g.assignedTableId,
    locked_seat: g.lockedSeat,
  };
}

export function toBackendHouseholdsPayload(guests: Guest[], existingHouseholds: Household[] = []) {
  const existingById = new Map(existingHouseholds.map((h) => [h.id, h]));
  const byHousehold = new Map<string, { name: string; guests: Guest[] }>();
  for (const g of guests) {
    // Explicit householdId only; never auto-merge unrelated guests by familyGroup string
    const hhId = g.householdId ?? `hh-${g.id}`;
    const existing = byHousehold.get(hhId);
    if (existing) {
      existing.guests.push(g);
    } else {
      byHousehold.set(hhId, {
        name:
          existingById.get(hhId)?.name ??
          (g.familyGroup?.trim() ? `${g.familyGroup.trim()} (${hhId})` : `${g.fullName} Household`),
        guests: [g],
      });
    }
  }
  return Array.from(byHousehold.entries()).map(([id, entry]) => {
    const existingHh = existingById.get(id);
    const guestPin =
      entry.guests.length === 1
        ? entry.guests[0]?.pinnedTableId ?? null
        : entry.guests.every((g) => g.pinnedTableId && g.pinnedTableId === entry.guests[0].pinnedTableId)
        ? entry.guests[0]?.pinnedTableId ?? null
        : null;
    const pinnedTableId = existingHh ? (existingHh.pinnedTableId ?? null) : guestPin;
    return {
      id,
      name: entry.name,
      enforce_integrity: existingHh?.enforceIntegrity ?? true,
      pinned_table_id: pinnedTableId,
      is_vip: existingHh?.isVip ?? entry.guests.some((g) => g.isVip),
      importance_weight: existingHh?.importanceWeight ?? 1.0,
      notes: existingHh?.notes ?? '',
      guests: entry.guests.map(toBackendGuestInput),
    };
  });
}

export function fromBackendHousehold(h: BackendHousehold): Household {
  return {
    id: h.id,
    name: h.name,
    guestIds: h.guest_ids ?? [],
    enforceIntegrity: h.enforce_integrity,
    pinnedTableId: h.pinned_table_id ?? null,
    isVip: h.is_vip,
    importanceWeight: h.importance_weight ?? 1.0,
    notes: h.notes ?? '',
  };
}

export function fromBackendGuest(g: BackendGuest, pinnedTableId?: string | null): Guest {
  const resolvedPin =
    pinnedTableId ?? (g.locked_seat && g.assigned_table_id ? g.assigned_table_id : null);
  return {
    id: g.id,
    fullName: g.full_name,
    title: g.title ?? undefined,
    category: g.category,
    householdId: g.household_id ?? undefined,
    familyGroup: g.family_group,
    weddingSide: g.wedding_side ?? undefined,
    ageGroup: g.age_group,
    coldSensitive: g.cold_sensitive,
    seatUnits: g.seat_units ?? undefined,
    companionGuestId: g.companion_guest_id ?? null,
    isVip: g.is_vip,
    rsvpStatus: g.rsvp_status,
    dietary: (g.dietary || 'Vegetarian') as Guest['dietary'],
    accessibility: g.accessibility,
    seatingPreference: g.seating_preference,
    notes: g.notes ?? undefined,
    assignedTableId: g.assigned_table_id ?? null,
    lockedSeat: g.locked_seat,
    pinnedTableId: resolvedPin,
  };
}

const VALID_BACKEND_RULE_TYPES: ReadonlySet<RuleType> = new Set<RuleType>([
  'keep_family_together',
  'keep_together',
  'separate',
  'elderly_priority',
  'accessibility_priority',
  'prefer_stage_zone',
  'keep_household_together',
  'companion_required',
  'cold_sensitive_away_from_draughty',
  'prefer_warm_seating',
  'prefer_heater_proximity',
  'vip_stage_proximity',
  'prefer_area',
  'balanced_composition',
]);

export function fromBackendRule(r: BackendRule): SeatingRule {
  if (!VALID_BACKEND_RULE_TYPES.has(r.type as RuleType)) {
    throw new Error(`Unsupported backend rule type received: ${r.type}`);
  }
  return {
    id: r.id,
    type: r.type as RuleType,
    title: r.title,
    description: r.description,
    enabled: r.enabled,
    priority: r.priority,
    weight: typeof r.weight === 'number' && Number.isFinite(r.weight) ? r.weight : 1.0,
    guestIds: r.guest_ids ?? [],
    householdIds: r.household_ids ?? [],
    targetProximity: r.target_proximity ?? undefined,
    targetAreaId: r.target_area_id ?? null,
    minDistance: r.min_distance ?? null,
  };
}

export function toBackendRulePayload(
  rule: Omit<SeatingRule, 'id'> & { id?: string },
  expectedRevision: number
) {
  const clampedWeight =
    typeof rule.weight === 'number' && Number.isFinite(rule.weight)
      ? Math.max(0, Math.min(100, rule.weight))
      : 1.0;

  return {
    expected_revision: expectedRevision,
    ...(rule.id ? { id: rule.id } : {}),
    type: rule.type,
    title: rule.title,
    description: rule.description,
    enabled: rule.enabled,
    priority: rule.priority,
    weight: clampedWeight,
    guest_ids: rule.guestIds,
    household_ids: rule.householdIds ?? [],
    target_proximity: rule.targetProximity ?? null,
    target_area_id: rule.targetAreaId ?? null,
    min_distance: rule.minDistance ?? null,
  };
}

export function applyBackendPlanToGuests(
  plan: BackendPlan,
  guests: Guest[],
  households: Household[] = []
): Guest[] {
  const reasonByGuestId = new Map<string, string>();
  for (const exp of plan.explanations ?? []) {
    const joined = exp.reasons.join(' · ');
    for (const gid of exp.guest_ids ?? []) {
      if (joined) reasonByGuestId.set(gid, joined);
    }
  }
  const hhPinById = new Map(households.map((h) => [h.id, h.pinnedTableId ?? null]));

  return guests.map((g) => {
    if (g.rsvpStatus === 'Declined') {
      return {
        ...g,
        assignedTableId: null,
        lockedSeat: false,
        pinnedTableId: null,
        assignmentReason: 'RSVP Declined — excluded from table allocation.',
      };
    }

    const hhPin = g.householdId ? hhPinById.get(g.householdId) ?? null : null;
    if (hhPin) {
      return {
        ...g,
        pinnedTableId: hhPin,
        assignedTableId: hhPin,
        lockedSeat: true,
        assignmentReason: reasonByGuestId.get(g.id) ?? g.assignmentReason ?? 'Pinned household table',
      };
    }

    if (plan.mode === 'respect_locks' && g.lockedSeat && g.assignedTableId) {
      return {
        ...g,
        assignedTableId: g.assignedTableId,
        pinnedTableId: g.pinnedTableId ?? g.assignedTableId,
        assignmentReason: reasonByGuestId.get(g.id) ?? g.assignmentReason,
      };
    }

    const tableId = plan.guest_assignments?.[g.id] ?? null;
    return {
      ...g,
      assignedTableId: tableId,
      assignmentReason: reasonByGuestId.get(g.id) ?? g.assignmentReason,
    };
  });
}

export function fromBackendPlanToVersion(
  plan: BackendPlan,
  guests: Guest[],
  venue: Venue
): SeatingVersion {
  const tablesMap = new Map(venue.tables.map((t) => [t.id, t]));
  const reasonMap = new Map<string, string>();
  for (const exp of plan.explanations ?? []) {
    const reason = exp.reasons.join(' · ');
    for (const gid of exp.guest_ids ?? []) {
      reasonMap.set(gid, reason);
    }
  }

  const seatedCount = Object.values(plan.guest_assignments ?? {}).filter(Boolean).length;
  const activeCount = guests.filter((g) => g.rsvpStatus !== 'Declined').length;

  return {
    id: plan.plan_id,
    backendPlanId: plan.plan_id,
    versionNumber: plan.version,
    label: plan.label || `Plan v${plan.version}`,
    createdAt: plan.created_at,
    source: plan.source,
    adapterOrigin: 'backend-api',
    guestAssignments: guests.map((g) => {
      const tid = plan.guest_assignments?.[g.id] ?? null;
      return {
        guestId: g.id,
        guestName: g.fullName,
        familyGroup: g.familyGroup,
        assignedTableId: tid,
        assignedTableName: tid ? tablesMap.get(tid)?.name ?? null : null,
        lockedSeat: g.lockedSeat,
        assignmentReason: reasonMap.get(g.id),
      };
    }),
    summary: {
      seatedCount,
      unassignedCount: Math.max(0, activeCount - seatedCount),
      conflictCount: plan.validation_report?.hard_violations?.length ?? 0,
      totalGuests: guests.length,
    },
    softScore: fromBackendSoftScore(plan.soft_score),
  };
}

export function fromBackendPlanToSummary(
  plan: BackendPlan,
  rulesEvaluatedCount: number
): SolverRunSummary {
  return {
    ranAt: new Date(plan.created_at).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    }),
    mode: plan.mode,
    assignedCount: plan.assigned_guests_count,
    unassignedCount: plan.unassigned_entities?.length ?? 0,
    conflictCount: plan.validation_report?.hard_violations?.length ?? 0,
    rulesEvaluated: rulesEvaluatedCount,
    rulesSatisfied: plan.validation_report?.is_valid ? rulesEvaluatedCount : 0,
    solverStatus: plan.status,
    runtimeMs: readNum(plan.runtime_ms),
    softScore: fromBackendSoftScore(plan.soft_score),
    notes:
      plan.status === 'VALID'
        ? `Backend verified VALID plan (seed=${plan.seed}, ${plan.runtime_ms}ms) with 0 hard violations.`
        : `Backend status ${plan.status}: ${plan.diagnostics.join('; ')}`,
  };
}

export function fromBackendEvent(
  ev: BackendEvent,
  plans: BackendPlan[] = [],
  existingHero?: string
): WeddingProject {
  const venue = fromBackendVenue(ev.venue, existingHero ?? DEFAULT_HERO_IMAGE);
  const households = (ev.households ?? []).map(fromBackendHousehold);
  const hhPinById = new Map(households.map((h) => [h.id, h.pinnedTableId ?? null]));
  const rawGuests = (ev.guests ?? []).map((g) =>
    fromBackendGuest(g, g.household_id ? hhPinById.get(g.household_id) ?? null : null)
  );
  const sortedPlans = [...plans].sort((a, b) => b.version - a.version);
  const latestValid = sortedPlans.find((p) => p.status === 'VALID') ?? sortedPlans[0];
  const guests = latestValid
    ? applyBackendPlanToGuests(latestValid, rawGuests, households)
    : rawGuests;
  const rules = (ev.rules ?? []).map(fromBackendRule);
  const versions = sortedPlans.map((p) => fromBackendPlanToVersion(p, guests, venue));

  return {
    id: ev.id,
    revision: ev.revision,
    ownerSub: ev.owner_sub,
    publicLookupEnabled: ev.public_lookup_enabled,
    coupleNames: ev.couple_names || ev.name,
    eventTitle: ev.name,
    eventDate: ev.event_date || 'December 2026',
    city: ev.city || 'Udaipur, Rajasthan',
    plannerName: 'Authenticated Organiser',
    plannerRole: 'Backend Synced Workspace',
    venue,
    households,
    guests,
    rules,
    lastSolverRun: latestValid ? fromBackendPlanToSummary(latestValid, rules.length) : null,
    activities: [],
    versions,
  };
}

export function fromBackendRepairToProposal(
  wedding: WeddingProject,
  apiResp: {
    proposal: {
      repair_id: string;
      status: string;
      notes: string;
      previous_version?: number | null;
      hard_violations_before: number;
      hard_violations_after: number;
      soft_score_before?: number;
      soft_score_after?: number;
      disruption_score?: number;
    };
    new_plan?: BackendPlan | null;
  },
  mode: 'respect_locks' | 'full_reoptimize'
): RepairProposal {
  const previousGuests = wedding.guests;
  const proposedGuests = apiResp.new_plan
    ? applyBackendPlanToGuests(apiResp.new_plan, wedding.guests, wedding.households ?? [])
    : wedding.guests;

  return computeRepairDiff(
    wedding,
    previousGuests,
    proposedGuests,
    mode,
    apiResp.proposal.previous_version
      ? `Backend Plan v${apiResp.proposal.previous_version}`
      : 'Latest Approved Plan',
    'backend-api',
    'Generated by Baithak FastAPI Repair Engine.',
    apiResp.proposal.notes,
    {
      softScoreBefore: readNum(apiResp.proposal.soft_score_before),
      softScoreAfter:
        readNum(apiResp.proposal.soft_score_after) ??
        readNum(apiResp.new_plan?.soft_score?.total_score),
      disruptionScore: readNum(apiResp.proposal.disruption_score),
    }
  );
}