import { describe, expect, it } from 'vitest';
import {
  applyBackendPlanToGuests,
  BackendGuest,
  BackendHousehold,
  BackendPlan,
  BackendRule,
  fromBackendGuest,
  fromBackendHousehold,
  fromBackendRule,
  toBackendGuestInput,
  toBackendHouseholdsPayload,
  toBackendRulePayload,
} from '../baithakMappers';
import { Guest, Household, SeatingRule } from '../../types/baithak';

describe('baithakMappers', () => {
  it('converts Guest between backend snake_case and frontend camelCase cleanly', () => {
    const backendGuest: BackendGuest = {
      id: 'g-1',
      full_name: 'Dadi Gayatri',
      title: 'Paternal Grandmother',
      category: 'Elders & Dignitaries',
      household_id: 'hh-1',
      family_group: 'Singhania',
      wedding_side: 'Bride',
      age_group: 'Elder (65+)',
      cold_sensitive: true,
      is_vip: true,
      rsvp_status: 'Confirmed',
      dietary: 'Jain (No Root/Onion/Garlic)',
      accessibility: 'Wheelchair Access',
      seat_units: 2,
      companion_guest_id: 'g-2',
      seating_preference: 'Near Mandap / Stage',
      notes: 'Needs wide aisle',
      assigned_table_id: 'tbl-1',
      locked_seat: true,
    };

    const mapped = fromBackendGuest(backendGuest);
    expect(mapped).toMatchObject({
      id: 'g-1',
      fullName: 'Dadi Gayatri',
      title: 'Paternal Grandmother',
      category: 'Elders & Dignitaries',
      householdId: 'hh-1',
      familyGroup: 'Singhania',
      weddingSide: 'Bride',
      ageGroup: 'Elder (65+)',
      coldSensitive: true,
      isVip: true,
      rsvpStatus: 'Confirmed',
      dietary: 'Jain (No Root/Onion/Garlic)',
      accessibility: 'Wheelchair Access',
      seatUnits: 2,
      companionGuestId: 'g-2',
      seatingPreference: 'Near Mandap / Stage',
      notes: 'Needs wide aisle',
      assignedTableId: 'tbl-1',
      lockedSeat: true,
      pinnedTableId: 'tbl-1',
    });

    const roundTrip = toBackendGuestInput(mapped);
    expect(roundTrip).toMatchObject({
      id: 'g-1',
      full_name: 'Dadi Gayatri',
      household_id: 'hh-1',
      family_group: 'Singhania',
      wedding_side: 'Bride',
      cold_sensitive: true,
      is_vip: true,
      rsvp_status: 'Confirmed',
      seat_units: 2,
      companion_guest_id: 'g-2',
      assigned_table_id: 'tbl-1',
      locked_seat: true,
    });
  });

  it('converts explicit Households without auto-merging guests by familyGroup string', () => {
    const backendHh: BackendHousehold = {
      id: 'hh-core',
      name: 'Singhania Core',
      guest_ids: ['g-1', 'g-2'],
      enforce_integrity: true,
      pinned_table_id: 'tbl-1',
      is_vip: true,
      importance_weight: 5.0,
      notes: 'Host parents',
    };

    const mappedHh = fromBackendHousehold(backendHh);
    expect(mappedHh).toEqual<Household>({
      id: 'hh-core',
      name: 'Singhania Core',
      guestIds: ['g-1', 'g-2'],
      enforceIntegrity: true,
      pinnedTableId: 'tbl-1',
      isVip: true,
      importanceWeight: 5.0,
      notes: 'Host parents',
    });

    const guests: Guest[] = [
      {
        id: 'g-1',
        fullName: 'Rajendra Singhania',
        category: 'Bride Family',
        familyGroup: 'Singhania',
        ageGroup: 'Elder (65+)',
        rsvpStatus: 'Confirmed',
        dietary: 'Vegetarian',
        accessibility: 'None',
        seatingPreference: 'Near Mandap / Stage',
        assignedTableId: 'tbl-1',
        lockedSeat: true,
      },
      {
        id: 'g-2',
        fullName: 'Cousin Vikram',
        category: 'Extended Relatives',
        familyGroup: 'Singhania',
        ageGroup: 'Adult',
        rsvpStatus: 'Confirmed',
        dietary: 'Vegetarian',
        accessibility: 'None',
        seatingPreference: 'No Preference',
        assignedTableId: null,
        lockedSeat: false,
      },
    ];

    const payload = toBackendHouseholdsPayload(guests);
    expect(payload).toHaveLength(2);
    expect(payload[0].id).toBe('hh-g-1');
    expect(payload[1].id).toBe('hh-g-2');
    expect(payload[0].guests).toHaveLength(1);
    expect(payload[1].guests).toHaveLength(1);
  });

  it('converts SeatingRules, clamps weights, and rejects unknown rule types', () => {
    const backendRule: BackendRule = {
      id: 'rule-1',
      type: 'prefer_area',
      title: 'Elders in Baradari',
      description: 'Calm courtyard pavilion',
      enabled: true,
      priority: 'Preferred',
      weight: 4.5,
      guest_ids: ['g-1'],
      household_ids: ['hh-1'],
      target_proximity: 'Quiet Pavilion',
      target_area_id: 'area-baradari',
      min_distance: 2.5,
    };

    const mapped = fromBackendRule(backendRule);
    expect(mapped).toEqual<SeatingRule>({
      id: 'rule-1',
      type: 'prefer_area',
      title: 'Elders in Baradari',
      description: 'Calm courtyard pavilion',
      enabled: true,
      priority: 'Preferred',
      weight: 4.5,
      guestIds: ['g-1'],
      householdIds: ['hh-1'],
      targetProximity: 'Quiet Pavilion',
      targetAreaId: 'area-baradari',
      minDistance: 2.5,
    });

    const out = toBackendRulePayload({ ...mapped, weight: 250 }, 7);
    expect(out).toMatchObject({
      expected_revision: 7,
      id: 'rule-1',
      type: 'prefer_area',
      weight: 100,
      guest_ids: ['g-1'],
      household_ids: ['hh-1'],
      target_area_id: 'area-baradari',
      min_distance: 2.5,
    });

    expect(() =>
      fromBackendRule({ ...backendRule, type: 'unknown_future_rule' })
    ).toThrow(/Unsupported backend rule type/i);
  });

  it('applies backend plan assignments and keeps declined guests unseated', () => {
    const guests: Guest[] = [
      {
        id: 'g-1',
        fullName: 'Active Guest',
        category: 'Bride Family',
        householdId: 'hh-1',
        familyGroup: 'Core',
        ageGroup: 'Adult',
        rsvpStatus: 'Confirmed',
        dietary: 'Vegetarian',
        accessibility: 'None',
        seatingPreference: 'No Preference',
        assignedTableId: null,
        lockedSeat: false,
      },
      {
        id: 'g-2',
        fullName: 'Declined Guest',
        category: 'Close Friends',
        familyGroup: 'Friends',
        ageGroup: 'Adult',
        rsvpStatus: 'Declined',
        dietary: 'None',
        accessibility: 'None',
        seatingPreference: 'No Preference',
        assignedTableId: 'tbl-1',
        lockedSeat: true,
      },
    ];
    const plan: BackendPlan = {
      plan_id: 'plan-1',
      event_id: 'evt-1',
      version: 1,
      created_at: '2026-11-21T10:00:00Z',
      mode: 'full_reoptimize',
      status: 'VALID',
      seed: 42,
      runtime_ms: 12.5,
      household_assignments: { 'hh-1': 'tbl-2' },
      guest_assignments: { 'g-1': 'tbl-2', 'g-2': 'tbl-2' },
      validation_report: { is_valid: true, hard_violations: [], summary: 'OK' },
      explanations: [
        {
          household_id: 'hh-1',
          household_name: 'Core',
          guest_ids: ['g-1'],
          reasons: ['Warm table match'],
          warnings: [],
        },
      ],
      assigned_guests_count: 1,
      unassigned_entities: [],
      diagnostics: [],
      label: 'Plan v1',
      source: 'solver',
    };

    const next = applyBackendPlanToGuests(plan, guests);
    expect(next[0].assignedTableId).toBe('tbl-2');
    expect(next[0].assignmentReason).toBe('Warm table match');
    expect(next[1].assignedTableId).toBeNull();
    expect(next[1].lockedSeat).toBe(false);
  });
});