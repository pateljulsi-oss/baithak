import { describe, expect, it } from 'vitest';
import { validateManualPlacement, validateManualSwap } from '../seatingSolver';
import { WeddingProject } from '../../types/baithak';

function buildConstraintWedding(): WeddingProject {
  return {
    id: 'wed-test',
    coupleNames: 'Asha & Rohan',
    eventTitle: 'Reception',
    eventDate: '2026-12-01',
    city: 'Udaipur',
    plannerName: 'Planner',
    plannerRole: 'Lead',
    venue: {
      name: 'Courtyard',
      location: 'Udaipur',
      totalCapacity: 10,
      ceremonyType: 'Banquet',
      heroImage: '',
      notes: '',
      areas: [
        {
          id: 'a-1',
          name: 'Main',
          description: '',
          maxCapacity: 10,
          isStepFree: true,
          ambience: 'Open Courtyard',
        },
      ],
      tables: [
        {
          id: 't-warm',
          name: 'Warm Step-Free',
          areaId: 'a-1',
          capacity: 3,
          shape: 'round',
          proximity: 'Near Stage',
          stepFree: true,
          vipReserved: true,
          thermalZone: 'warm',
          wheelchairCapacity: 1,
        },
        {
          id: 't-draught',
          name: 'Draughty Terrace',
          areaId: 'a-1',
          capacity: 6,
          shape: 'rectangular',
          proximity: 'Terrace Edge',
          stepFree: false,
          vipReserved: false,
          thermalZone: 'draughty',
          wheelchairCapacity: 0,
        },
      ],
    },
    households: [
      {
        id: 'hh-1',
        name: 'Elder Care',
        guestIds: ['g-wc1', 'g-carer'],
        enforceIntegrity: true,
        isVip: true,
        importanceWeight: 5,
      },
      {
        id: 'hh-2',
        name: 'Solo Guest',
        guestIds: ['g-solo'],
        enforceIntegrity: true,
        isVip: false,
        importanceWeight: 1,
      },
      {
        id: 'hh-3',
        name: 'Second Wheelchair',
        guestIds: ['g-wc2'],
        enforceIntegrity: true,
        isVip: false,
        importanceWeight: 1,
      },
    ],
    guests: [
      {
        id: 'g-wc1',
        fullName: 'Dadi',
        category: 'Elders & Dignitaries',
        householdId: 'hh-1',
        familyGroup: 'Elder Care',
        ageGroup: 'Elder (65+)',
        coldSensitive: true,
        rsvpStatus: 'Confirmed',
        dietary: 'Vegetarian',
        accessibility: 'Wheelchair Access',
        seatingPreference: 'Near Mandap / Stage',
        assignedTableId: 't-warm',
        lockedSeat: false,
      },
      {
        id: 'g-carer',
        fullName: 'Caregiver',
        category: 'Bride Family',
        householdId: 'hh-1',
        familyGroup: 'Elder Care',
        ageGroup: 'Adult',
        rsvpStatus: 'Confirmed',
        dietary: 'Vegetarian',
        accessibility: 'None',
        seatingPreference: 'No Preference',
        assignedTableId: 't-warm',
        lockedSeat: false,
      },
      {
        id: 'g-solo',
        fullName: 'Vikram',
        category: 'Close Friends',
        householdId: 'hh-2',
        familyGroup: 'Solo Guest',
        ageGroup: 'Adult',
        rsvpStatus: 'Confirmed',
        dietary: 'None',
        accessibility: 'None',
        seatingPreference: 'No Preference',
        assignedTableId: null,
        lockedSeat: false,
      },
      {
        id: 'g-wc2',
        fullName: 'Nana',
        category: 'Elders & Dignitaries',
        householdId: 'hh-3',
        familyGroup: 'Second Wheelchair',
        ageGroup: 'Elder (65+)',
        rsvpStatus: 'Confirmed',
        dietary: 'Vegetarian',
        accessibility: 'Wheelchair Access',
        seatingPreference: 'No Preference',
        assignedTableId: null,
        lockedSeat: false,
      },
    ],
    rules: [
      {
        id: 'r-sep',
        type: 'separate',
        title: 'Separate Caregiver & Vikram',
        description: '',
        enabled: true,
        priority: 'Required',
        guestIds: ['g-carer', 'g-solo'],
      },
    ],
    lastSolverRun: null,
    activities: [],
  };
}

describe('manual placement and swap hard-constraint validation', () => {
  it('blocks cold-sensitive and step-free mismatches on draughty stepped tables', () => {
    const wedding = buildConstraintWedding();
    const res = validateManualPlacement(wedding, 'g-wc1', 't-draught');
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/Wheelchair Access|Draughty/i);
  });

  it('blocks splitting an integrity-enforced household across tables', () => {
    const wedding = buildConstraintWedding();
    const res = validateManualPlacement(wedding, 'g-carer', 't-draught');
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/Cannot split required household/i);
  });

  it('blocks exceeding wheelchair clearance and seat units capacity', () => {
    const wedding = buildConstraintWedding();
    const res = validateManualPlacement(wedding, 'g-wc2', 't-warm');
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/capacity|wheelchair clearance/i);
  });

  it('blocks separation rule violation and invalid seat swaps across tables', () => {
    const wedding = buildConstraintWedding();
    expect(validateManualPlacement(wedding, 'g-solo', 't-draught')).toEqual({ valid: true });

    // Give t-warm an extra seat so capacity passes and the separation constraint is tested
    const spaciousWedding: WeddingProject = {
      ...wedding,
      venue: {
        ...wedding.venue,
        tables: wedding.venue.tables.map((t) =>
          t.id === 't-warm' ? { ...t, capacity: 4 } : t
        ),
      },
    };
    const sepBlocked = validateManualPlacement(spaciousWedding, 'g-solo', 't-warm');
    expect(sepBlocked.valid).toBe(false);
    expect(sepBlocked.reason).toMatch(/Separate Caregiver & Vikram/i);

    // When Vikram is seated at t-draught, swapping Caregiver with Vikram splits Elder Care
    const seatedWedding: WeddingProject = {
      ...wedding,
      guests: wedding.guests.map((g) =>
        g.id === 'g-solo' ? { ...g, assignedTableId: 't-draught' } : g
      ),
    };
    const badSwap = validateManualSwap(seatedWedding, 'g-carer', 'g-solo');
    expect(badSwap.valid).toBe(false);
    expect(badSwap.reason).toMatch(/Cannot split required household/i);
  });
});