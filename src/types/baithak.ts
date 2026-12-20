export type NavSection =
  | 'dashboard'
  | 'venue'
  | 'guests'
  | 'rules'
  | 'solver'
  | 'seating-plan'
  | 'repair-review'
  | 'share-export';

export type RSVPStatus = 'Confirmed' | 'Pending' | 'Declined';

export type GuestCategory =
  | 'Bride Family'
  | 'Groom Family'
  | 'Close Friends'
  | 'Elders & Dignitaries'
  | 'Extended Relatives';

export type DietaryRequirement =
  | 'None'
  | 'Vegetarian'
  | 'Jain (No Root/Onion/Garlic)'
  | 'Vegan'
  | 'Gluten-Free'
  | 'Nut Allergy'
  | 'Diabetic-Friendly';

export type AccessibilityNeed =
  | 'None'
  | 'Wheelchair Access'
  | 'Step-Free Seating'
  | 'Hearing Assistance (Near Stage)'
  | 'Quiet Corner (Low Sound)';

export type SeatingPreference =
  | 'No Preference'
  | 'Near Mandap / Stage'
  | 'Quiet Courtyard Zone'
  | 'Near Family Elders'
  | 'Aisle Access';

export interface Guest {
  id: string;
  fullName: string;
  title?: string;
  email?: string;
  phone?: string;
  category: GuestCategory;
  householdId?: string;
  familyGroup: string;
  weddingSide?: string;
  ageGroup: 'Elder (65+)' | 'Adult' | 'Young Adult' | 'Child';
  coldSensitive?: boolean;
  seatUnits?: number;
  companionGuestId?: string | null;
  isVip?: boolean;
  rsvpStatus: RSVPStatus;
  dietary: DietaryRequirement;
  accessibility: AccessibilityNeed;
  seatingPreference: SeatingPreference;
  notes?: string;
  assignedTableId: string | null;
  lockedSeat: boolean;
  pinnedTableId?: string | null;
  assignmentReason?: string;
}

export interface Household {
  id: string;
  name: string;
  guestIds: string[];
  enforceIntegrity: boolean;
  pinnedTableId?: string | null;
  isVip: boolean;
  importanceWeight: number;
  notes?: string;
}

export type TableShape = 'round' | 'rectangular' | 'royal';

export type ZoneProximity = 'Near Stage' | 'Central Courtyard' | 'Quiet Pavilion' | 'Terrace Edge';

export type ThermalZone = 'warm' | 'neutral' | 'draughty';

export interface TableGridPosition {
  col: number;
  row: number;
}

export interface SeatingTable {
  id: string;
  name: string;
  areaId: string;
  capacity: number;
  shape: TableShape;
  proximity: ZoneProximity;
  stepFree: boolean;
  vipReserved: boolean;
  thermalZone?: ThermalZone;
  gridPos?: TableGridPosition;
  wheelchairCapacity?: number;
  nearHeater?: boolean;
}

export interface SeatingArea {
  id: string;
  name: string;
  description: string;
  maxCapacity: number;
  isStepFree: boolean;
  ambience: 'Open Courtyard' | 'Covered Pavilion' | 'Heritage Hall' | 'Garden Lawn';
}

export interface Venue {
  name: string;
  location: string;
  totalCapacity: number;
  ceremonyType: string;
  heroImage: string;
  notes: string;
  areas: SeatingArea[];
  tables: SeatingTable[];
  zoneGrid?: Record<string, ThermalZone>;
}

export type RuleType =
  | 'keep_family_together'
  | 'keep_together'
  | 'separate'
  | 'elderly_priority'
  | 'accessibility_priority'
  | 'prefer_stage_zone'
  | 'keep_household_together'
  | 'companion_required'
  | 'cold_sensitive_away_from_draughty'
  | 'prefer_warm_seating'
  | 'prefer_heater_proximity'
  | 'vip_stage_proximity'
  | 'prefer_area'
  | 'balanced_composition';

export interface SeatingRule {
  id: string;
  type: RuleType;
  title: string;
  description: string;
  enabled: boolean;
  priority: 'Required' | 'Preferred';
  weight?: number;
  guestIds: string[];
  householdIds?: string[];
  targetProximity?: ZoneProximity;
  targetAreaId?: string | null;
  minDistance?: number | null;
}

export interface ConflictItem {
  id: string;
  severity: 'High' | 'Medium';
  type:
    | 'separation_violation'
    | 'keep_together_split'
    | 'family_split'
    | 'accessibility_mismatch'
    | 'capacity_exceeded'
    | 'elderly_placement';
  title: string;
  detail: string;
  ruleId?: string;
  tableId?: string;
  guestIds: string[];
}

export interface ActivityItem {
  id: string;
  timestamp: string;
  action: string;
  detail: string;
  section: NavSection;
}

export interface SoftScoreBreakdown {
  totalScore?: number;
  warmthScore?: number;
  heaterProximityScore?: number;
  vipStageScore?: number;
  socialPreferenceScore?: number;
  preferredAreaScore?: number;
  keepApartDistanceScore?: number;
  balanceScore?: number;
  disruptionPenalty?: number;
}

export interface SolverRunSummary {
  ranAt: string;
  mode: 'respect_locks' | 'full_reoptimize';
  assignedCount: number;
  unassignedCount: number;
  conflictCount: number;
  rulesEvaluated: number;
  rulesSatisfied: number;
  notes: string;
  solverStatus?: 'VALID' | 'INFEASIBLE' | 'TIMEOUT' | 'INVALID_INPUT';
  runtimeMs?: number;
  softScore?: SoftScoreBreakdown;
}

export interface SeatingVersionAssignment {
  guestId: string;
  guestName: string;
  familyGroup: string;
  assignedTableId: string | null;
  assignedTableName: string | null;
  lockedSeat: boolean;
  assignmentReason?: string;
}

export interface SeatingVersion {
  id: string;
  backendPlanId?: string;
  versionNumber: number;
  label: string;
  createdAt: string;
  source: 'manual' | 'solver' | 'repair' | 'restore' | 'import';
  adapterOrigin: 'local-adapter' | 'backend-api';
  guestAssignments: SeatingVersionAssignment[];
  summary: {
    seatedCount: number;
    unassignedCount: number;
    conflictCount: number;
    totalGuests: number;
  };
  softScore?: SoftScoreBreakdown;
}

export interface MovedGuestRecord {
  guestId: string;
  guestName: string;
  familyGroup: string;
  fromTableId: string | null;
  fromTableName: string | null;
  toTableId: string | null;
  toTableName: string | null;
  reason?: string;
}

export interface RepairGuestDelta {
  guestId: string;
  guestName: string;
  familyGroup: string;
  tableId: string | null;
  tableName: string | null;
  reason?: string;
}

export interface RepairProposal {
  id: string;
  generatedAt: string;
  mode: 'respect_locks' | 'full_reoptimize';
  adapterOrigin: 'local-adapter' | 'backend-api';
  adapterNotice: string;
  baselineLabel: string;
  previousGuests: Guest[];
  proposedGuests: Guest[];
  movedGuests: MovedGuestRecord[];
  addedGuests: RepairGuestDelta[];
  removedGuests: RepairGuestDelta[];
  unchangedCount: number;
  conflictsBefore: number;
  conflictsAfter: number;
  unassignedBefore: number;
  unassignedAfter: number;
  rulesSatisfiedBefore: number;
  rulesSatisfiedAfter: number;
  rulesEvaluated: number;
  softScoreBefore?: number;
  softScoreAfter?: number;
  disruptionScore?: number;
  notes: string;
}

export interface AuthSession {
  accessToken: string;
  email: string;
  organiserSub: string;
}

export interface WeddingProject {
  id: string;
  revision?: number;
  ownerSub?: string;
  publicLookupEnabled?: boolean;
  coupleNames: string;
  eventTitle: string;
  eventDate: string;
  city: string;
  plannerName: string;
  plannerRole: string;
  venue: Venue;
  households?: Household[];
  guests: Guest[];
  rules: SeatingRule[];
  lastSolverRun: SolverRunSummary | null;
  activities: ActivityItem[];
  versions?: SeatingVersion[];
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'info' | 'warning' | 'error';
  title: string;
  description?: string;
}