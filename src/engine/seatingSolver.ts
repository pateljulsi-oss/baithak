import {
  ConflictItem,
  Guest,
  SeatingRule,
  SeatingTable,
  SoftScoreBreakdown,
  SolverRunSummary,
  WeddingProject,
} from '../types/baithak';

export interface EvaluationResult {
  conflicts: ConflictItem[];
  unassignedGuests: Guest[];
  rulesEvaluated: number;
  rulesSatisfied: number;
  activeGuests: Guest[];
}

export interface ManualPlacementValidation {
  valid: boolean;
  reason?: string;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function isGuestActiveForSeating(guest: Guest): boolean {
  return guest.rsvpStatus !== 'Declined';
}

export function needsStepFree(guest: Guest): boolean {
  return (
    guest.accessibility === 'Wheelchair Access' ||
    guest.accessibility === 'Step-Free Seating'
  );
}

export function getGuestSeatUnits(guest: Guest): number {
  if (typeof guest.seatUnits === 'number' && guest.seatUnits >= 1) {
    return guest.seatUnits;
  }
  return guest.accessibility === 'Wheelchair Access' ? 2 : 1;
}

export function getTableWheelchairCapacity(table: SeatingTable): number {
  if (!table.stepFree) return 0;
  if (typeof table.wheelchairCapacity === 'number' && table.wheelchairCapacity >= 0) {
    return table.wheelchairCapacity;
  }
  return 2;
}

export function resolveRuleGuestIds(
  rule: Pick<SeatingRule, 'guestIds' | 'householdIds'>,
  wedding: Pick<WeddingProject, 'guests' | 'households'>,
  activeOnly = true
): string[] {
  const validGuestIds = new Set(
    wedding.guests
      .filter((g) => !activeOnly || isGuestActiveForSeating(g))
      .map((g) => g.id)
  );
  const result = new Set<string>();

  for (const gid of rule.guestIds) {
    if (validGuestIds.has(gid)) {
      result.add(gid);
    }
  }

  const households = wedding.households ?? [];
  for (const hid of rule.householdIds ?? []) {
    const hh = households.find((h) => h.id === hid);
    if (hh) {
      for (const gid of hh.guestIds) {
        if (validGuestIds.has(gid)) result.add(gid);
      }
      for (const g of wedding.guests) {
        if (g.householdId === hid && validGuestIds.has(g.id)) {
          result.add(g.id);
        }
      }
    }
  }

  return Array.from(result);
}

function getRequiredTogetherPeers(
  wedding: WeddingProject,
  guestId: string
): Set<string> {
  const peers = new Set<string>();
  const guestsMap = new Map(wedding.guests.map((g) => [g.id, g]));
  const guest = guestsMap.get(guestId);
  if (!guest) return peers;

  const households = wedding.households ?? [];
  const enabledRules = wedding.rules.filter((r) => r.enabled);
  const globalHhRequired = enabledRules.some(
    (r) =>
      r.priority === 'Required' &&
      (r.type === 'keep_family_together' || r.type === 'keep_household_together') &&
      r.guestIds.length === 0 &&
      (r.householdIds?.length ?? 0) === 0
  );

  // Explicit companion
  if (guest.companionGuestId && guestsMap.has(guest.companionGuestId)) {
    peers.add(guest.companionGuestId);
  }
  for (const g of wedding.guests) {
    if (g.companionGuestId === guestId) peers.add(g.id);
  }

  // Explicit household integrity
  if (guest.householdId) {
    const hh = households.find((h) => h.id === guest.householdId);
    if (hh && (hh.enforceIntegrity || globalHhRequired)) {
      for (const gid of hh.guestIds) {
        if (gid !== guestId) peers.add(gid);
      }
      for (const g of wedding.guests) {
        if (g.householdId === hh.id && g.id !== guestId) peers.add(g.id);
      }
    }
  }

  // Required keep_together / companion_required / scoped family-household rules
  for (const r of enabledRules) {
    if (r.priority !== 'Required') continue;
    if (
      r.type === 'keep_together' ||
      r.type === 'companion_required' ||
      ((r.type === 'keep_family_together' || r.type === 'keep_household_together') &&
        (r.guestIds.length > 0 || (r.householdIds?.length ?? 0) > 0))
    ) {
      const members = resolveRuleGuestIds(r, wedding, true);
      if (members.includes(guestId)) {
        for (const m of members) {
          if (m !== guestId) peers.add(m);
        }
      }
    } else if (
      r.type === 'keep_family_together' &&
      r.guestIds.length === 0 &&
      (r.householdIds?.length ?? 0) === 0 &&
      households.length === 0 &&
      guest.familyGroup.trim()
    ) {
      for (const g of wedding.guests) {
        if (
          g.id !== guestId &&
          isGuestActiveForSeating(g) &&
          g.familyGroup.trim() === guest.familyGroup.trim()
        ) {
          peers.add(g.id);
        }
      }
    }
  }

  return peers;
}

function getGuestPinTableId(wedding: WeddingProject, guest: Guest): string | null {
  if (guest.householdId) {
    const hh = (wedding.households ?? []).find((h) => h.id === guest.householdId);
    if (hh?.pinnedTableId) return hh.pinnedTableId;
  }
  return guest.pinnedTableId ?? null;
}

function isGuestHardColdSensitive(wedding: WeddingProject, guest: Guest): boolean {
  if (guest.coldSensitive) return true;
  for (const r of wedding.rules) {
    if (!r.enabled || r.priority !== 'Required') continue;
    if (r.type === 'cold_sensitive_away_from_draughty') {
      if (resolveRuleGuestIds(r, wedding, true).includes(guest.id)) return true;
    }
  }
  return false;
}

function validateGuestAtTableInternal(
  wedding: WeddingProject,
  guest: Guest,
  table: SeatingTable,
  seatedOtherGuests: Guest[]
): ManualPlacementValidation {
  // 1. Pinned placement
  const pinTid = getGuestPinTableId(wedding, guest);
  if (pinTid && pinTid !== table.id) {
    const pinTable = wedding.venue.tables.find((t) => t.id === pinTid);
    return {
      valid: false,
      reason: `${guest.fullName} is pinned to ${pinTable?.name ?? pinTid}. Unpin in Seating Rules before moving.`,
    };
  }

  // 2. Seat capacity including wheelchair seatUnits
  const usedUnits = seatedOtherGuests.reduce((acc, g) => acc + getGuestSeatUnits(g), 0);
  const neededUnits = getGuestSeatUnits(guest);
  if (usedUnits + neededUnits > table.capacity) {
    return {
      valid: false,
      reason: `${table.name} does not have enough capacity (${usedUnits} used + ${neededUnits} needed > ${table.capacity} seats).`,
    };
  }

  // 3. Wheelchair clearance
  if (guest.accessibility === 'Wheelchair Access') {
    const wcUsed = seatedOtherGuests.filter(
      (g) => g.accessibility === 'Wheelchair Access'
    ).length;
    const wcCap = getTableWheelchairCapacity(table);
    if (wcUsed + 1 > wcCap) {
      return {
        valid: false,
        reason: `${table.name} has reached its wheelchair clearance limit (${wcUsed}/${wcCap}).`,
      };
    }
  }

  // 4. Step-free accessibility
  if (needsStepFree(guest) && !table.stepFree) {
    return {
      valid: false,
      reason: `${guest.fullName} requires ${guest.accessibility}, but ${table.name} has heritage steps.`,
    };
  }

  // 5. Cold-sensitive guests away from draughty zones
  if (isGuestHardColdSensitive(wedding, guest) && (table.thermalZone ?? 'neutral') === 'draughty') {
    return {
      valid: false,
      reason: `${guest.fullName} is cold-sensitive and cannot be seated in Draughty zone table ${table.name}.`,
    };
  }

  // 6. Required separate rules (checking both guestIds and householdIds)
  const households = wedding.households ?? [];
  for (const r of wedding.rules) {
    if (!r.enabled || r.priority !== 'Required' || r.type !== 'separate') continue;
    const entityGroups: Set<string>[] = [];
    for (const gid of r.guestIds) entityGroups.push(new Set([gid]));
    for (const hid of r.householdIds ?? []) {
      const hh = households.find((h) => h.id === hid);
      if (hh) {
        const members = new Set(hh.guestIds);
        for (const g of wedding.guests) {
          if (g.householdId === hid) members.add(g.id);
        }
        if (members.size > 0) entityGroups.push(members);
      }
    }

    const myGroupIdx = entityGroups.findIndex((grp) => grp.has(guest.id));
    if (myGroupIdx === -1) continue;

    const conflictingPeer = seatedOtherGuests.find((sg) =>
      entityGroups.some((grp, idx) => idx !== myGroupIdx && grp.has(sg.id))
    );
    if (conflictingPeer) {
      return {
        valid: false,
        reason: `${table.name} violates required separation rule "${r.title}" with ${conflictingPeer.fullName}.`,
      };
    }
  }

  // 7. Required household integrity / companion / keep-together constraints
  const requiredPeers = getRequiredTogetherPeers(wedding, guest.id);
  if (requiredPeers.size > 0) {
    const tablesMap = new Map(wedding.venue.tables.map((t) => [t.id, t]));
    for (const peerId of requiredPeers) {
      const peer = wedding.guests.find((g) => g.id === peerId);
      if (!peer || !isGuestActiveForSeating(peer)) continue;
      if (peer.assignedTableId && peer.assignedTableId !== table.id) {
        return {
          valid: false,
          reason: `Cannot split required household/companion group with ${peer.fullName} (currently at ${
            tablesMap.get(peer.assignedTableId)?.name ?? peer.assignedTableId
          }).`,
        };
      }
    }
  }

  // 8. Required zone / area / warmth / heater rules
  for (const r of wedding.rules) {
    if (!r.enabled || r.priority !== 'Required') continue;
    const targets = resolveRuleGuestIds(r, wedding, true);
    if (!targets.includes(guest.id)) continue;

    if (r.type === 'prefer_stage_zone' || r.type === 'vip_stage_proximity') {
      const desired = r.targetProximity ?? 'Near Stage';
      if (table.proximity !== desired) {
        return {
          valid: false,
          reason: `${guest.fullName} requires "${desired}" proximity (${r.title}).`,
        };
      }
    } else if (r.type === 'prefer_area' && r.targetAreaId) {
      if (table.areaId !== r.targetAreaId) {
        const areaName =
          wedding.venue.areas.find((a) => a.id === r.targetAreaId)?.name ?? r.targetAreaId;
        return {
          valid: false,
          reason: `${guest.fullName} must be seated in ${areaName} (${r.title}).`,
        };
      }
    } else if (r.type === 'prefer_warm_seating') {
      if ((table.thermalZone ?? 'neutral') !== 'warm') {
        return {
          valid: false,
          reason: `${guest.fullName} requires a Warm zone table (${r.title}).`,
        };
      }
    } else if (r.type === 'prefer_heater_proximity') {
      if (!table.nearHeater) {
        return {
          valid: false,
          reason: `${guest.fullName} requires a table near a venue heater (${r.title}).`,
        };
      }
    }
  }

  return { valid: true };
}

/**
 * Validates whether a manual placement of `guestId` onto `tableId` (or null to unassign)
 * satisfies every hard constraint enforced by the Baithak solver.
 */
export function validateManualPlacement(
  wedding: WeddingProject,
  guestId: string,
  tableId: string | null
): ManualPlacementValidation {
  const guest = wedding.guests.find((g) => g.id === guestId);
  if (!guest) {
    return { valid: false, reason: 'Selected guest was not found.' };
  }

  if (tableId === null) {
    const pinTid = getGuestPinTableId(wedding, guest);
    if (pinTid) {
      const pinTable = wedding.venue.tables.find((t) => t.id === pinTid);
      return {
        valid: false,
        reason: `${guest.fullName} is pinned to ${pinTable?.name ?? pinTid}. Unpin in Seating Rules first.`,
      };
    }
    return { valid: true };
  }

  if (guest.rsvpStatus === 'Declined') {
    return {
      valid: false,
      reason: `${guest.fullName} has declined the RSVP and cannot be seated.`,
    };
  }

  const table = wedding.venue.tables.find((t) => t.id === tableId);
  if (!table) {
    return { valid: false, reason: 'Selected banquet table does not exist.' };
  }

  if (guest.assignedTableId === table.id) {
    return { valid: true };
  }

  const seatedAtTarget = wedding.guests.filter(
    (g) => isGuestActiveForSeating(g) && g.assignedTableId === table.id && g.id !== guestId
  );

  return validateGuestAtTableInternal(wedding, guest, table, seatedAtTarget);
}

/**
 * Validates whether swapping `guestAId` and `guestBId` satisfies all hard constraints on both tables.
 */
export function validateManualSwap(
  wedding: WeddingProject,
  guestAId: string,
  guestBId: string
): ManualPlacementValidation {
  const guestA = wedding.guests.find((g) => g.id === guestAId);
  const guestB = wedding.guests.find((g) => g.id === guestBId);
  if (!guestA || !guestB || guestAId === guestBId) {
    return { valid: false, reason: 'Choose two distinct guests to swap.' };
  }

  if (guestA.rsvpStatus === 'Declined' || guestB.rsvpStatus === 'Declined') {
    return {
      valid: false,
      reason: 'Both guests must have Confirmed or Pending RSVPs to swap seats.',
    };
  }

  if ((guestA.assignedTableId ?? null) === (guestB.assignedTableId ?? null)) {
    return {
      valid: false,
      reason: guestA.assignedTableId
        ? 'Both guests already share this table.'
        : 'Both guests are unassigned.',
    };
  }

  const pinA = getGuestPinTableId(wedding, guestA);
  if (pinA && pinA !== guestB.assignedTableId) {
    const pinTable = wedding.venue.tables.find((t) => t.id === pinA);
    return {
      valid: false,
      reason: `${guestA.fullName} is pinned to ${pinTable?.name ?? pinA}. Unpin before swapping.`,
    };
  }
  const pinB = getGuestPinTableId(wedding, guestB);
  if (pinB && pinB !== guestA.assignedTableId) {
    const pinTable = wedding.venue.tables.find((t) => t.id === pinB);
    return {
      valid: false,
      reason: `${guestB.fullName} is pinned to ${pinTable?.name ?? pinB}. Unpin before swapping.`,
    };
  }

  // Simulate swapped state so household/companion integrity and table limits check accurately
  const simulatedGuests = wedding.guests.map((g) => {
    if (g.id === guestAId) return { ...g, assignedTableId: guestB.assignedTableId };
    if (g.id === guestBId) return { ...g, assignedTableId: guestA.assignedTableId };
    return g;
  });
  const simWedding: WeddingProject = { ...wedding, guests: simulatedGuests };
  const simA = simulatedGuests.find((g) => g.id === guestAId)!;
  const simB = simulatedGuests.find((g) => g.id === guestBId)!;

  if (simA.assignedTableId) {
    const tableB = simWedding.venue.tables.find((t) => t.id === simA.assignedTableId);
    if (!tableB) return { valid: false, reason: 'Destination table does not exist.' };
    const peersAtB = simulatedGuests.filter(
      (g) => isGuestActiveForSeating(g) && g.assignedTableId === tableB.id && g.id !== simA.id
    );
    const checkA = validateGuestAtTableInternal(simWedding, simA, tableB, peersAtB);
    if (!checkA.valid) return checkA;
  }

  if (simB.assignedTableId) {
    const tableA = simWedding.venue.tables.find((t) => t.id === simB.assignedTableId);
    if (!tableA) return { valid: false, reason: 'Destination table does not exist.' };
    const peersAtA = simulatedGuests.filter(
      (g) => isGuestActiveForSeating(g) && g.assignedTableId === tableA.id && g.id !== simB.id
    );
    const checkB = validateGuestAtTableInternal(simWedding, simB, tableA, peersAtA);
    if (!checkB.valid) return checkB;
  }

  return { valid: true };
}

/**
 * Computes the soft-objective score breakdown for the current wedding assignment
 * using the same formula as backend/app/solver/annealer.py.
 */
export function evaluateSoftScoreForWedding(
  wedding: WeddingProject,
  referenceGuests?: Guest[]
): SoftScoreBreakdown {
  const tablesMap = new Map<string, SeatingTable>();
  const tableCoords = new Map<string, { x: number; y: number }>();
  wedding.venue.tables.forEach((t, idx) => {
    tablesMap.set(t.id, t);
    tableCoords.set(t.id, {
      x: t.gridPos?.col ?? (idx * 2) % 8,
      y: t.gridPos?.row ?? Math.floor((idx * 2) / 8),
    });
  });

  const activeGuests = wedding.guests.filter(isGuestActiveForSeating);
  const guestsMap = new Map(activeGuests.map((g) => [g.id, g]));
  const households = wedding.households ?? [];

  let warmth = 0;
  let heater = 0;
  let vipStage = 0;
  let social = 0;
  let areaScore = 0;
  let keepApartDist = 0;
  let balance = 0;
  let disruptionPen = 0;

  const tableUnitsUsed = new Map<string, number>();
  const tableGuests = new Map<string, Guest[]>();
  const guestTable = new Map<string, SeatingTable>();

  for (const t of wedding.venue.tables) {
    tableUnitsUsed.set(t.id, 0);
    tableGuests.set(t.id, []);
  }

  for (const g of activeGuests) {
    if (!g.assignedTableId) continue;
    const tbl = tablesMap.get(g.assignedTableId);
    if (!tbl) continue;
    guestTable.set(g.id, tbl);
    tableGuests.get(tbl.id)!.push(g);
    tableUnitsUsed.set(tbl.id, (tableUnitsUsed.get(tbl.id) ?? 0) + getGuestSeatUnits(g));
  }

  const softRules = wedding.rules.filter((r) => r.enabled && r.priority !== 'Required');
  const hardRules = wedding.rules.filter((r) => r.enabled && r.priority === 'Required');

  const elderRule = softRules.find((r) => r.type === 'elderly_priority');
  const elderMult = elderRule ? elderRule.weight ?? 1.0 : 1.0;

  for (const [gid, table] of guestTable.entries()) {
    const guest = guestsMap.get(gid)!;
    const tz = table.thermalZone ?? 'neutral';
    const isElder = guest.ageGroup === 'Elder (65+)';

    if (guest.coldSensitive) {
      if (tz === 'warm') warmth += 20;
      else if (tz === 'neutral') warmth += 5;
      if (table.nearHeater) heater += 12;
    }

    if (isElder) {
      if (tz === 'warm') warmth += 10 * elderMult;
      else if (tz === 'draughty') warmth -= 12 * elderMult;
      if (table.nearHeater) heater += 6 * elderMult;
      if (table.proximity === 'Near Stage' || table.proximity === 'Quiet Pavilion') {
        social += 6 * elderMult;
      } else if (table.proximity === 'Terrace Edge') {
        social -= 6 * elderMult;
      }
    }

    if (guest.isVip && (table.vipReserved || table.proximity === 'Near Stage')) {
      vipStage += 15;
    }

    if (guest.seatingPreference === 'Near Mandap / Stage' && table.proximity === 'Near Stage') {
      social += 8;
    } else if (
      guest.seatingPreference === 'Quiet Courtyard Zone' &&
      table.proximity === 'Quiet Pavilion'
    ) {
      social += 8;
    }
  }

  for (const rule of softRules) {
    const w = rule.weight ?? 1.0;
    const targetGuests = resolveRuleGuestIds(rule, wedding, true).filter((gid) =>
      guestTable.has(gid)
    );

    if (rule.type === 'prefer_warm_seating') {
      for (const gid of targetGuests) {
        const tz = guestTable.get(gid)!.thermalZone ?? 'neutral';
        if (tz === 'warm') warmth += 15 * w;
        else if (tz === 'draughty') warmth -= 5 * w;
      }
    } else if (rule.type === 'prefer_heater_proximity') {
      for (const gid of targetGuests) {
        if (guestTable.get(gid)!.nearHeater) heater += 15 * w;
      }
    } else if (rule.type === 'prefer_stage_zone' || rule.type === 'vip_stage_proximity') {
      const desired = rule.targetProximity ?? 'Near Stage';
      for (const gid of targetGuests) {
        if (guestTable.get(gid)!.proximity === desired) vipStage += 15 * w;
      }
    } else if (rule.type === 'prefer_area' && rule.targetAreaId) {
      for (const gid of targetGuests) {
        if (guestTable.get(gid)!.areaId === rule.targetAreaId) areaScore += 15 * w;
      }
    } else if (
      rule.type === 'keep_together' ||
      rule.type === 'companion_required' ||
      rule.type === 'keep_family_together' ||
      rule.type === 'keep_household_together'
    ) {
      if (targetGuests.length >= 2) {
        const distinct = new Set(targetGuests.map((gid) => guestTable.get(gid)!.id));
        if (distinct.size === 1) social += 25 * w;
      } else if (
        (rule.type === 'keep_family_together' || rule.type === 'keep_household_together') &&
        rule.guestIds.length === 0 &&
        (rule.householdIds?.length ?? 0) === 0
      ) {
        if (households.length > 0) {
          for (const hh of households) {
            const seatedMembers = hh.guestIds.filter((gid) => guestTable.has(gid));
            if (seatedMembers.length >= 2) {
              const distinct = new Set(seatedMembers.map((gid) => guestTable.get(gid)!.id));
              if (distinct.size === 1) social += 20 * w;
            }
          }
        } else {
          const byFamily = new Map<string, string[]>();
          for (const gid of guestTable.keys()) {
            const fam = guestsMap.get(gid)?.familyGroup.trim();
            if (!fam) continue;
            const list = byFamily.get(fam) ?? [];
            list.push(gid);
            byFamily.set(fam, list);
          }
          for (const members of byFamily.values()) {
            if (members.length >= 2) {
              const distinct = new Set(members.map((gid) => guestTable.get(gid)!.id));
              if (distinct.size === 1) social += 20 * w;
            }
          }
        }
      }
    } else if (rule.type === 'separate' && targetGuests.length >= 2) {
      for (let i = 0; i < targetGuests.length; i++) {
        for (let j = i + 1; j < targetGuests.length; j++) {
          const t1 = guestTable.get(targetGuests[i])!;
          const t2 = guestTable.get(targetGuests[j])!;
          if (t1.id === t2.id) {
            social -= 30 * w;
          } else {
            const c1 = tableCoords.get(t1.id)!;
            const c2 = tableCoords.get(t2.id)!;
            keepApartDist += Math.hypot(c1.x - c2.x, c1.y - c2.y) * 2.0 * w;
          }
        }
      }
    } else if (rule.type === 'balanced_composition') {
      for (const seated of tableGuests.values()) {
        if (seated.length === 0) continue;
        const cats = new Set(seated.map((g) => g.category));
        if (cats.size > 1) {
          balance += (cats.size - 1) * 2.5 * w;
        }
      }
    }
  }

  const seenHardPairs = new Set<string>();
  for (const rule of hardRules) {
    if (rule.type !== 'separate') continue;
    const entityGroups: string[][] = [];
    for (const gid of rule.guestIds) {
      if (guestTable.has(gid)) entityGroups.push([gid]);
    }
    for (const hid of rule.householdIds ?? []) {
      const hh = households.find((h) => h.id === hid);
      if (hh) {
        const seated = hh.guestIds.filter((gid) => guestTable.has(gid));
        if (seated.length > 0) entityGroups.push(seated);
      }
    }
    for (let i = 0; i < entityGroups.length; i++) {
      for (let j = i + 1; j < entityGroups.length; j++) {
        for (const g1 of entityGroups[i]) {
          for (const g2 of entityGroups[j]) {
            if (g1 === g2) continue;
            const key = g1 < g2 ? `${g1}::${g2}` : `${g2}::${g1}`;
            if (seenHardPairs.has(key)) continue;
            seenHardPairs.add(key);
            const t1 = guestTable.get(g1)!;
            const t2 = guestTable.get(g2)!;
            if (t1.id !== t2.id) {
              const c1 = tableCoords.get(t1.id)!;
              const c2 = tableCoords.get(t2.id)!;
              keepApartDist += Math.hypot(c1.x - c2.x, c1.y - c2.y) * 1.5;
            }
          }
        }
      }
    }
  }

  for (const [tid, seated] of tableGuests.entries()) {
    if (seated.length === 0) continue;
    const table = tablesMap.get(tid)!;
    const usedUnits = tableUnitsUsed.get(tid) ?? 0;
    const fillRatio = usedUnits / Math.max(1, table.capacity);

    if (seated.length === 1 && table.capacity >= 4) {
      balance -= 4;
    } else {
      balance += 4 * (1 - Math.abs(0.75 - fillRatio));
    }

    const sideCounts = new Map<string, number>();
    for (const g of seated) {
      const key = g.weddingSide || g.category;
      sideCounts.set(key, (sideCounts.get(key) ?? 0) + 1);
    }
    for (const cnt of sideCounts.values()) {
      if (cnt > 1) social += (cnt - 1) * 2;
    }
  }

  if (referenceGuests) {
    const refMap = new Map(referenceGuests.map((g) => [g.id, g]));
    if (households.length > 0) {
      for (const hh of households) {
        const refTid = hh.guestIds
          .map((gid) => refMap.get(gid)?.assignedTableId ?? null)
          .find((tid) => tid !== null);
        const newTid = hh.guestIds
          .map((gid) => guestTable.get(gid)?.id ?? null)
          .find((tid) => tid !== null);
        if (refTid && newTid && refTid !== newTid) {
          disruptionPen += 100 + 25 * (hh.importanceWeight ?? 1.0);
        }
      }
    } else {
      for (const [gid, table] of guestTable.entries()) {
        const oldTid = refMap.get(gid)?.assignedTableId ?? null;
        if (oldTid && oldTid !== table.id) {
          disruptionPen += 125;
        }
      }
    }
  }

  const total = round3(
    warmth +
      heater +
      vipStage +
      social +
      areaScore +
      keepApartDist +
      balance -
      disruptionPen
  );

  return {
    totalScore: total,
    warmthScore: round3(warmth),
    heaterProximityScore: round3(heater),
    vipStageScore: round3(vipStage),
    socialPreferenceScore: round3(social),
    preferredAreaScore: round3(areaScore),
    keepApartDistanceScore: round3(keepApartDist),
    balanceScore: round3(balance),
    disruptionPenalty: round3(disruptionPen),
  };
}

/**
 * Evaluates the current wedding seating assignment against all enabled rules,
 * table capacities, wheelchair clearance, thermal safety, and accessibility/elderly requirements.
 */
export function evaluateSeatingPlan(wedding: WeddingProject): EvaluationResult {
  const { guests, venue, rules } = wedding;
  const households = wedding.households ?? [];
  const activeGuests = guests.filter(isGuestActiveForSeating);
  const tablesMap = new Map<string, SeatingTable>(venue.tables.map((t) => [t.id, t]));
  const guestsMap = new Map<string, Guest>(activeGuests.map((g) => [g.id, g]));

  const conflicts: ConflictItem[] = [];
  const unassignedGuests = activeGuests.filter(
    (g) => !g.assignedTableId || !tablesMap.has(g.assignedTableId)
  );

  const tableOccupancy = new Map<string, Guest[]>();
  for (const t of venue.tables) {
    tableOccupancy.set(t.id, []);
  }
  for (const g of activeGuests) {
    if (g.assignedTableId && tablesMap.has(g.assignedTableId)) {
      tableOccupancy.get(g.assignedTableId)!.push(g);
    }
  }

  for (const [tableId, seated] of tableOccupancy.entries()) {
    const table = tablesMap.get(tableId)!;
    const usedUnits = seated.reduce((acc, g) => acc + getGuestSeatUnits(g), 0);
    if (usedUnits > table.capacity) {
      conflicts.push({
        id: `cap-${tableId}`,
        severity: 'High',
        type: 'capacity_exceeded',
        title: `${table.name} exceeds capacity`,
        detail: `${usedUnits} seat unit(s) occupied on a table configured for ${table.capacity} seats.`,
        tableId,
        guestIds: seated.map((g) => g.id),
      });
    }

    const wcUsed = seated.filter((g) => g.accessibility === 'Wheelchair Access').length;
    const wcCap = getTableWheelchairCapacity(table);
    if (wcUsed > wcCap) {
      conflicts.push({
        id: `wc-${tableId}`,
        severity: 'High',
        type: 'accessibility_mismatch',
        title: `${table.name} exceeds wheelchair clearance`,
        detail: `${wcUsed} wheelchair user(s) assigned, but table supports ${wcCap}.`,
        tableId,
        guestIds: seated
          .filter((g) => g.accessibility === 'Wheelchair Access')
          .map((g) => g.id),
      });
    }
  }

  const enabledRules = rules.filter((r) => r.enabled);
  let rulesSatisfied = 0;

  for (const rule of enabledRules) {
    const targetGuestIds = resolveRuleGuestIds(rule, wedding, true);

    if (rule.type === 'separate') {
      const groupsToSeparate: string[][] = [];
      for (const gid of rule.guestIds) {
        if (guestsMap.has(gid)) groupsToSeparate.push([gid]);
      }
      for (const hid of rule.householdIds ?? []) {
        const hh = households.find((h) => h.id === hid);
        if (hh) {
          const members = hh.guestIds.filter((gid) => guestsMap.has(gid));
          if (members.length > 0) groupsToSeparate.push(members);
        }
      }

      let violated = false;
      if (groupsToSeparate.length >= 2) {
        const tableBuckets = new Map<string, Set<string>>();
        for (let gIdx = 0; gIdx < groupsToSeparate.length; gIdx++) {
          for (const gid of groupsToSeparate[gIdx]) {
            const guest = guestsMap.get(gid);
            if (!guest?.assignedTableId) continue;
            const bucket = tableBuckets.get(guest.assignedTableId) ?? new Set<string>();
            bucket.add(`${gIdx}:${gid}`);
            tableBuckets.set(guest.assignedTableId, bucket);
          }
        }

        for (const [tableId, entries] of tableBuckets.entries()) {
          const distinctGroups = new Set(Array.from(entries).map((e) => e.split(':')[0]));
          if (distinctGroups.size > 1) {
            violated = true;
            const affectedGids = Array.from(entries).map((e) => e.split(':')[1]);
            const table = tablesMap.get(tableId);
            conflicts.push({
              id: `sep-${rule.id}-${tableId}`,
              severity: rule.priority === 'Required' ? 'High' : 'Medium',
              type: 'separation_violation',
              title: `Separation conflict at ${table?.name ?? 'table'}`,
              detail: `${affectedGids
                .map((id) => guestsMap.get(id)?.fullName ?? id)
                .join(' and ')} are seated together, violating "${rule.title}".`,
              ruleId: rule.id,
              tableId,
              guestIds: affectedGids,
            });
          }
        }
      }
      if (!violated) rulesSatisfied++;
    } else if (rule.type === 'keep_together' || rule.type === 'companion_required') {
      const targetGuests = targetGuestIds
        .map((id) => guestsMap.get(id))
        .filter((g): g is Guest => Boolean(g));
      const assignedTables = new Set(
        targetGuests.map((g) => g.assignedTableId).filter((id): id is string => Boolean(id))
      );
      const anyUnassigned = targetGuests.some((g) => !g.assignedTableId);

      if (targetGuests.length >= 2 && (assignedTables.size > 1 || anyUnassigned)) {
        conflicts.push({
          id: `tog-${rule.id}`,
          severity: rule.priority === 'Required' ? 'High' : 'Medium',
          type: 'keep_together_split',
          title: `Separated pair: ${rule.title}`,
          detail: `${targetGuests.map((g) => g.fullName).join(' and ')} are currently ${
            anyUnassigned ? 'not all assigned to a table' : 'seated at different tables'
          }.`,
          ruleId: rule.id,
          guestIds: targetGuests.map((g) => g.id),
        });
      } else {
        rulesSatisfied++;
      }
    } else if (rule.type === 'keep_household_together') {
      const targetHhIds = new Set(rule.householdIds ?? []);
      const targetHouseholds =
        targetHhIds.size > 0
          ? households.filter((h) => targetHhIds.has(h.id))
          : households.filter((h) => h.enforceIntegrity);

      let anySplit = false;
      for (const hh of targetHouseholds) {
        const members = hh.guestIds
          .map((id) => guestsMap.get(id))
          .filter((g): g is Guest => Boolean(g));
        if (members.length < 2) continue;
        const seatedTables = new Set(
          members.map((m) => m.assignedTableId).filter((id): id is string => Boolean(id))
        );
        if (seatedTables.size > 1) {
          anySplit = true;
          conflicts.push({
            id: `hh-${rule.id}-${hh.id}`,
            severity: rule.priority === 'Required' ? 'High' : 'Medium',
            type: 'family_split',
            title: `Household "${hh.name}" split across ${seatedTables.size} tables`,
            detail: members
              .map((m) => `${m.fullName} (${tablesMap.get(m.assignedTableId!)?.name ?? 'Unknown'})`)
              .join(', '),
            ruleId: rule.id,
            guestIds: members.map((m) => m.id),
          });
        }
      }
      if (!anySplit) rulesSatisfied++;
    } else if (rule.type === 'keep_family_together') {
      if (targetGuestIds.length >= 2) {
        const targetGuests = targetGuestIds
          .map((id) => guestsMap.get(id))
          .filter((g): g is Guest => Boolean(g));
        const seatedTables = new Set(
          targetGuests.map((m) => m.assignedTableId).filter((id): id is string => Boolean(id))
        );
        if (seatedTables.size > 1) {
          conflicts.push({
            id: `fam-rule-${rule.id}`,
            severity: rule.priority === 'Required' ? 'High' : 'Medium',
            type: 'family_split',
            title: `${rule.title} split across ${seatedTables.size} tables`,
            detail: targetGuests
              .map((m) => `${m.fullName} (${tablesMap.get(m.assignedTableId!)?.name ?? 'Unknown'})`)
              .join(', '),
            ruleId: rule.id,
            guestIds: targetGuests.map((m) => m.id),
          });
        } else {
          rulesSatisfied++;
        }
      } else {
        const familyMap = new Map<string, Guest[]>();
        for (const g of activeGuests) {
          if (!g.familyGroup.trim()) continue;
          const arr = familyMap.get(g.familyGroup.trim()) ?? [];
          arr.push(g);
          familyMap.set(g.familyGroup.trim(), arr);
        }

        let anyFamilySplit = false;
        for (const [familyName, members] of familyMap.entries()) {
          if (members.length < 2) continue;
          const seatedMembers = members.filter((m) => Boolean(m.assignedTableId));
          const distinctTables = new Set(seatedMembers.map((m) => m.assignedTableId));
          if (distinctTables.size > 1) {
            anyFamilySplit = true;
            conflicts.push({
              id: `fam-${familyName}`,
              severity: 'Medium',
              type: 'family_split',
              title: `${familyName} split across ${distinctTables.size} tables`,
              detail: `${seatedMembers
                .map((m) => `${m.fullName} (${tablesMap.get(m.assignedTableId!)?.name ?? 'Unknown'})`)
                .join(', ')}.`,
              ruleId: rule.id,
              guestIds: seatedMembers.map((m) => m.id),
            });
          }
        }
        if (!anyFamilySplit) rulesSatisfied++;
      }
    } else if (rule.type === 'accessibility_priority') {
      let anyAccessViolation = false;
      for (const g of activeGuests) {
        if (!g.assignedTableId) continue;
        const table = tablesMap.get(g.assignedTableId);
        if (!table) continue;
        if (needsStepFree(g) && !table.stepFree) {
          anyAccessViolation = true;
          conflicts.push({
            id: `acc-${g.id}`,
            severity: 'High',
            type: 'accessibility_mismatch',
            title: `Accessibility mismatch for ${g.fullName}`,
            detail: `${g.fullName} requires ${g.accessibility}, but ${table.name} has heritage steps and is not step-free.`,
            ruleId: rule.id,
            tableId: table.id,
            guestIds: [g.id],
          });
        }
      }
      if (!anyAccessViolation) rulesSatisfied++;
    } else if (rule.type === 'cold_sensitive_away_from_draughty') {
      let anyColdViolation = false;
      const scope =
        targetGuestIds.length > 0
          ? targetGuestIds.map((id) => guestsMap.get(id)).filter((g): g is Guest => Boolean(g))
          : activeGuests.filter((g) => g.coldSensitive);
      for (const g of scope) {
        if (!g.assignedTableId) continue;
        const table = tablesMap.get(g.assignedTableId);
        if (table && (table.thermalZone ?? 'neutral') === 'draughty') {
          anyColdViolation = true;
          conflicts.push({
            id: `cold-${g.id}`,
            severity: 'High',
            type: 'accessibility_mismatch',
            title: `Cold-sensitive guest ${g.fullName} in draughty zone`,
            detail: `${g.fullName} is cold-sensitive, but ${table.name} is marked Draughty.`,
            ruleId: rule.id,
            tableId: table.id,
            guestIds: [g.id],
          });
        }
      }
      if (!anyColdViolation) rulesSatisfied++;
    } else if (rule.type === 'elderly_priority') {
      let anyElderIssue = false;
      for (const g of activeGuests) {
        if (!g.assignedTableId) continue;
        const table = tablesMap.get(g.assignedTableId);
        if (!table) continue;
        const isElderOrHearing =
          g.ageGroup === 'Elder (65+)' ||
          g.accessibility === 'Hearing Assistance (Near Stage)' ||
          g.accessibility === 'Quiet Corner (Low Sound)';
        if (isElderOrHearing && table.proximity === 'Terrace Edge') {
          anyElderIssue = true;
          conflicts.push({
            id: `eld-${g.id}`,
            severity: 'Medium',
            type: 'elderly_placement',
            title: `Suboptimal placement for ${g.fullName}`,
            detail: `${g.fullName} (${g.accessibility !== 'None' ? g.accessibility : g.ageGroup}) is seated on ${table.name} (${table.proximity}) instead of the Stage Courtyard or Quiet Pavilion.`,
            ruleId: rule.id,
            tableId: table.id,
            guestIds: [g.id],
          });
        }
      }
      if (!anyElderIssue) rulesSatisfied++;
    } else if (rule.type === 'prefer_stage_zone' || rule.type === 'vip_stage_proximity') {
      const targetProx = rule.targetProximity ?? 'Near Stage';
      let satisfied = true;
      for (const gid of targetGuestIds) {
        const g = guestsMap.get(gid);
        if (g?.assignedTableId) {
          const tbl = tablesMap.get(g.assignedTableId);
          if (tbl && tbl.proximity !== targetProx) {
            satisfied = false;
            conflicts.push({
              id: `zone-${rule.id}-${gid}`,
              severity: rule.priority === 'Required' ? 'High' : 'Medium',
              type: 'elderly_placement',
              title: `Zone preference not met for ${g.fullName}`,
              detail: `${rule.title} targets ${targetProx}, currently placed in ${tbl.proximity}.`,
              ruleId: rule.id,
              tableId: tbl.id,
              guestIds: [gid],
            });
          }
        }
      }
      if (satisfied) rulesSatisfied++;
    } else if (rule.type === 'prefer_area') {
      let satisfied = true;
      if (rule.targetAreaId) {
        for (const gid of targetGuestIds) {
          const g = guestsMap.get(gid);
          if (g?.assignedTableId) {
            const tbl = tablesMap.get(g.assignedTableId);
            if (tbl && tbl.areaId !== rule.targetAreaId) {
              satisfied = false;
              if (rule.priority === 'Required') {
                conflicts.push({
                  id: `area-${rule.id}-${gid}`,
                  severity: 'High',
                  type: 'elderly_placement',
                  title: `Area requirement not met for ${g.fullName}`,
                  detail: `${rule.title} requires placement in a specific venue area.`,
                  ruleId: rule.id,
                  tableId: tbl.id,
                  guestIds: [gid],
                });
              }
            }
          }
        }
      }
      if (satisfied) rulesSatisfied++;
    } else if (rule.type === 'prefer_warm_seating') {
      let satisfied = true;
      for (const gid of targetGuestIds) {
        const g = guestsMap.get(gid);
        if (g?.assignedTableId) {
          const tbl = tablesMap.get(g.assignedTableId);
          if (tbl && (tbl.thermalZone ?? 'neutral') !== 'warm') {
            satisfied = false;
            if (rule.priority === 'Required') {
              conflicts.push({
                id: `warm-${rule.id}-${gid}`,
                severity: 'High',
                type: 'elderly_placement',
                title: `Warm seating requirement not met for ${g.fullName}`,
                detail: `${g.fullName} is at ${tbl.name} (${tbl.thermalZone ?? 'neutral'}), outside a Warm zone.`,
                ruleId: rule.id,
                tableId: tbl.id,
                guestIds: [gid],
              });
            }
          }
        }
      }
      if (satisfied) rulesSatisfied++;
    } else if (rule.type === 'prefer_heater_proximity') {
      let satisfied = true;
      for (const gid of targetGuestIds) {
        const g = guestsMap.get(gid);
        if (g?.assignedTableId) {
          const tbl = tablesMap.get(g.assignedTableId);
          if (tbl && !tbl.nearHeater) {
            satisfied = false;
            if (rule.priority === 'Required') {
              conflicts.push({
                id: `heater-${rule.id}-${gid}`,
                severity: 'High',
                type: 'elderly_placement',
                title: `Heater proximity requirement not met for ${g.fullName}`,
                detail: `${tbl.name} is not marked near a venue heater.`,
                ruleId: rule.id,
                tableId: tbl.id,
                guestIds: [gid],
              });
            }
          }
        }
      }
      if (satisfied) rulesSatisfied++;
    } else if (rule.type === 'balanced_composition') {
      rulesSatisfied++;
    }
  }

  return {
    conflicts,
    unassignedGuests,
    rulesEvaluated: enabledRules.length,
    rulesSatisfied,
    activeGuests,
  };
}

/**
 * Deterministic multi-pass constraint-satisfaction seating solver.
 * Produces real assignments + transparent explanation strings for every guest.
 */
export function runSeatingSolver(
  wedding: WeddingProject,
  mode: 'respect_locks' | 'full_reoptimize'
): { updatedGuests: Guest[]; summary: SolverRunSummary; evaluation: EvaluationResult } {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const tables = [...wedding.venue.tables];
  const households = wedding.households ?? [];
  const rules = wedding.rules.filter((r) => r.enabled);
  const keepFamilyTogether = rules.some(
    (r) =>
      r.type === 'keep_family_together' &&
      r.guestIds.length === 0 &&
      (r.householdIds?.length ?? 0) === 0
  );
  const keepHouseholdsTogether = rules.some(
    (r) =>
      r.type === 'keep_household_together' &&
      r.guestIds.length === 0 &&
      (r.householdIds?.length ?? 0) === 0
  );
  const enforceAccess = rules.some((r) => r.type === 'accessibility_priority');
  const elderRule = rules.find((r) => r.type === 'elderly_priority');
  const prioritizeElders = Boolean(elderRule);
  const elderWeight = elderRule?.weight ?? 1.0;
  const balancedRule = rules.find((r) => r.type === 'balanced_composition');
  const balancedWeight = balancedRule ? balancedRule.weight ?? 1.0 : 0;

  const hardSeparatePairs = new Map<string, Set<string>>();
  const softSeparatePairs = new Map<string, Map<string, number>>();
  for (const r of rules) {
    if (r.type === 'separate') {
      const entityGroups: string[][] = [];
      for (const gid of r.guestIds) {
        entityGroups.push([gid]);
      }
      for (const hid of r.householdIds ?? []) {
        const hh = households.find((h) => h.id === hid);
        if (hh && hh.guestIds.length > 0) entityGroups.push(hh.guestIds);
      }

      for (let i = 0; i < entityGroups.length; i++) {
        for (let j = i + 1; j < entityGroups.length; j++) {
          for (const a of entityGroups[i]) {
            for (const b of entityGroups[j]) {
              if (a === b) continue;
              if (r.priority === 'Required') {
                if (!hardSeparatePairs.has(a)) hardSeparatePairs.set(a, new Set());
                if (!hardSeparatePairs.has(b)) hardSeparatePairs.set(b, new Set());
                hardSeparatePairs.get(a)!.add(b);
                hardSeparatePairs.get(b)!.add(a);
              } else {
                const w = r.weight ?? 1.0;
                if (!softSeparatePairs.has(a)) softSeparatePairs.set(a, new Map());
                if (!softSeparatePairs.has(b)) softSeparatePairs.set(b, new Map());
                softSeparatePairs.get(a)!.set(b, (softSeparatePairs.get(a)!.get(b) ?? 0) + w);
                softSeparatePairs.get(b)!.set(a, (softSeparatePairs.get(b)!.get(a) ?? 0) + w);
              }
            }
          }
        }
      }
    }
  }

  const preferredZonesByGuest = new Map<
    string,
    Array<{ proximity: NonNullable<SeatingRule['targetProximity']>; required: boolean; weight: number }>
  >();
  const preferredAreasByGuest = new Map<
    string,
    Array<{ areaId: string; required: boolean; weight: number }>
  >();
  const warmRulesByGuest = new Map<string, Array<{ required: boolean; weight: number }>>();
  const heaterRulesByGuest = new Map<string, Array<{ required: boolean; weight: number }>>();

  for (const r of rules) {
    const gids = resolveRuleGuestIds(r, wedding, true);
    const w = r.weight ?? 1.0;
    const required = r.priority === 'Required';

    if (r.type === 'prefer_stage_zone' || r.type === 'vip_stage_proximity') {
      const target = r.targetProximity ?? 'Near Stage';
      for (const gid of gids) {
        const list = preferredZonesByGuest.get(gid) ?? [];
        list.push({ proximity: target, required, weight: w });
        preferredZonesByGuest.set(gid, list);
      }
    } else if (r.type === 'prefer_area' && r.targetAreaId) {
      for (const gid of gids) {
        const list = preferredAreasByGuest.get(gid) ?? [];
        list.push({ areaId: r.targetAreaId, required, weight: w });
        preferredAreasByGuest.set(gid, list);
      }
    } else if (r.type === 'prefer_warm_seating') {
      for (const gid of gids) {
        const list = warmRulesByGuest.get(gid) ?? [];
        list.push({ required, weight: w });
        warmRulesByGuest.set(gid, list);
      }
    } else if (r.type === 'prefer_heater_proximity') {
      for (const gid of gids) {
        const list = heaterRulesByGuest.get(gid) ?? [];
        list.push({ required, weight: w });
        heaterRulesByGuest.set(gid, list);
      }
    }
  }

  const activeGuests = wedding.guests.filter(isGuestActiveForSeating);
  const parent = new Map<string, string>();
  for (const g of activeGuests) parent.set(g.id, g.id);

  const find = (x: string): string => {
    let curr = x;
    while (parent.get(curr) !== curr) {
      curr = parent.get(curr)!;
    }
    return curr;
  };
  const canUnionClusters = (a: string, b: string): boolean => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return true;
    const membersA: string[] = [];
    const membersB: string[] = [];
    for (const g of activeGuests) {
      const root = find(g.id);
      if (root === ra) membersA.push(g.id);
      else if (root === rb) membersB.push(g.id);
    }
    for (const ma of membersA) {
      const forbidden = hardSeparatePairs.get(ma);
      if (!forbidden) continue;
      for (const mb of membersB) {
        if (forbidden.has(mb)) return false;
      }
    }
    return true;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };

  for (const g of activeGuests) {
    if (g.companionGuestId && parent.has(g.companionGuestId)) {
      if (canUnionClusters(g.id, g.companionGuestId)) {
        union(g.id, g.companionGuestId);
      }
    }
  }

  for (const hh of households) {
    if (hh.enforceIntegrity || keepHouseholdsTogether) {
      const validIds = hh.guestIds.filter((id) => parent.has(id));
      for (let i = 1; i < validIds.length; i++) {
        if (canUnionClusters(validIds[0], validIds[i])) {
          union(validIds[0], validIds[i]);
        }
      }
    }
  }

  for (const r of rules) {
    if (
      r.type === 'keep_together' ||
      r.type === 'companion_required' ||
      ((r.type === 'keep_family_together' || r.type === 'keep_household_together') &&
        (r.guestIds.length > 0 || (r.householdIds?.length ?? 0) > 0))
    ) {
      const validIds = resolveRuleGuestIds(r, wedding, true).filter((id) => parent.has(id));
      for (let i = 1; i < validIds.length; i++) {
        if (canUnionClusters(validIds[0], validIds[i])) {
          union(validIds[0], validIds[i]);
        }
      }
    }
  }

  if (keepFamilyTogether) {
    const familyGroups = new Map<string, Guest[]>();
    for (const g of activeGuests) {
      const fam = g.familyGroup.trim();
      if (!fam) continue;
      const arr = familyGroups.get(fam) ?? [];
      arr.push(g);
      familyGroups.set(fam, arr);
    }
    for (const members of familyGroups.values()) {
      for (let i = 1; i < members.length; i++) {
        if (canUnionClusters(members[0].id, members[i].id)) {
          union(members[0].id, members[i].id);
        }
      }
    }
  }

  const hhPinById = new Map(households.map((h) => [h.id, h.pinnedTableId ?? null]));

  const tableSeats = new Map<string, Guest[]>();
  for (const t of tables) {
    tableSeats.set(t.id, []);
  }

  const workingGuests: Guest[] = wedding.guests.map((g) => {
    if (!isGuestActiveForSeating(g)) {
      return {
        ...g,
        assignedTableId: null,
        lockedSeat: false,
        assignmentReason: 'RSVP Declined — excluded from table allocation.',
      };
    }

    const hhPin = g.householdId ? hhPinById.get(g.householdId) ?? null : null;
    const pinnedTid = hhPin ?? g.pinnedTableId ?? null;
    if (pinnedTid) {
      const pinnedTbl = tables.find((t) => t.id === pinnedTid);
      if (pinnedTbl) {
        tableSeats.get(pinnedTbl.id)!.push(g);
        return {
          ...g,
          assignedTableId: pinnedTbl.id,
          lockedSeat: true,
          assignmentReason: `Pinned placement at ${pinnedTbl.name}.`,
        };
      }
    }

    if (mode === 'respect_locks' && g.lockedSeat && g.assignedTableId) {
      const targetTbl = tables.find((t) => t.id === g.assignedTableId);
      if (targetTbl) {
        tableSeats.get(targetTbl.id)!.push(g);
        return {
          ...g,
          assignmentReason: `Seat locked at ${targetTbl.name} by planner.`,
        };
      }
    }
    return {
      ...g,
      assignedTableId: null,
      lockedSeat: false,
      assignmentReason: undefined,
    };
  });

  const workingMap = new Map<string, Guest>(workingGuests.map((g) => [g.id, g]));

  const clusterMap = new Map<string, Guest[]>();
  for (const g of workingGuests) {
    if (!isGuestActiveForSeating(g)) continue;
    if (g.assignedTableId) continue;
    const root = find(g.id);
    const arr = clusterMap.get(root) ?? [];
    arr.push(g);
    clusterMap.set(root, arr);
  }

  const clusterList = Array.from(clusterMap.values()).sort((a, b) => {
    const score = (list: Guest[]) =>
      list.reduce((acc, g) => {
        let s = 0;
        if (needsStepFree(g)) s += 50;
        if (g.coldSensitive) s += 35;
        if (g.ageGroup === 'Elder (65+)') s += 30;
        const zonePrefs = preferredZonesByGuest.get(g.id);
        if (zonePrefs && zonePrefs.length > 0) {
          s += zonePrefs.some((zp) => zp.required) ? 35 : 18;
        }
        if (g.category === 'Bride Family' || g.category === 'Groom Family') s += 20;
        if (g.seatingPreference === 'Near Mandap / Stage') s += 10;
        return acc + s;
      }, 0) +
      list.length * 4;
    return score(b) - score(a);
  });

  const scoreTableForCluster = (table: SeatingTable, cluster: Guest[]): number => {
    const seated = tableSeats.get(table.id) ?? [];
    const seatedUnits = seated.reduce((acc, g) => acc + getGuestSeatUnits(g), 0);
    const clusterUnits = cluster.reduce((acc, g) => acc + getGuestSeatUnits(g), 0);
    const remaining = table.capacity - seatedUnits;
    if (remaining < clusterUnits) return -99999;

    const seatedWc = seated.filter((g) => g.accessibility === 'Wheelchair Access').length;
    const clusterWc = cluster.filter((g) => g.accessibility === 'Wheelchair Access').length;
    if (seatedWc + clusterWc > getTableWheelchairCapacity(table)) return -99999;

    if (
      cluster.some((g) => isGuestHardColdSensitive(wedding, g)) &&
      (table.thermalZone ?? 'neutral') === 'draughty'
    ) {
      return -99999;
    }

    for (const cg of cluster) {
      const forbidden = hardSeparatePairs.get(cg.id);
      if (forbidden) {
        for (const sg of seated) {
          if (forbidden.has(sg.id)) return -50000;
        }
        for (const other of cluster) {
          if (other.id !== cg.id && forbidden.has(other.id)) return -50000;
        }
      }
    }

    let score = 100;

    for (const cg of cluster) {
      const softMap = softSeparatePairs.get(cg.id);
      if (softMap) {
        for (const sg of seated) {
          const w = softMap.get(sg.id);
          if (w) score -= 40 * w;
        }
      }
    }

    const familyMatches = seated.filter((sg) =>
      cluster.some((cg) => cg.familyGroup && cg.familyGroup === sg.familyGroup)
    ).length;
    score += familyMatches * 45;

    const requiresStepFree = cluster.some(needsStepFree);
    if (requiresStepFree) {
      if (!table.stepFree) {
        if (enforceAccess) return -40000;
        score -= 200;
      } else {
        score += 40;
      }
    }

    const tz = table.thermalZone ?? 'neutral';
    for (const g of cluster) {
      if (g.coldSensitive) {
        if (tz === 'warm') score += 30;
        else if (tz === 'neutral') score += 8;
        if (table.nearHeater) score += 15;
      }

      const zonePrefs = preferredZonesByGuest.get(g.id);
      if (zonePrefs) {
        for (const zp of zonePrefs) {
          if (table.proximity === zp.proximity) {
            score += zp.required ? 200 : 25 * zp.weight;
          } else {
            if (zp.required) return -40000;
            score -= 15 * zp.weight;
          }
        }
      }

      const areaPrefs = preferredAreasByGuest.get(g.id);
      if (areaPrefs) {
        for (const ap of areaPrefs) {
          if (table.areaId === ap.areaId) {
            score += ap.required ? 200 : 25 * ap.weight;
          } else {
            if (ap.required) return -40000;
            score -= 15 * ap.weight;
          }
        }
      }

      const warmPrefs = warmRulesByGuest.get(g.id);
      if (warmPrefs) {
        for (const wp of warmPrefs) {
          if (tz === 'warm') {
            score += wp.required ? 200 : 25 * wp.weight;
          } else {
            if (wp.required) return -40000;
            score -= (tz === 'draughty' ? 20 : 10) * wp.weight;
          }
        }
      }

      const heaterPrefs = heaterRulesByGuest.get(g.id);
      if (heaterPrefs) {
        for (const hp of heaterPrefs) {
          if (table.nearHeater) {
            score += hp.required ? 200 : 25 * hp.weight;
          } else {
            if (hp.required) return -40000;
            score -= 10 * hp.weight;
          }
        }
      }

      if (
        g.accessibility === 'Quiet Corner (Low Sound)' ||
        g.seatingPreference === 'Quiet Courtyard Zone'
      ) {
        if (table.proximity === 'Quiet Pavilion') score += 40;
        else if (table.proximity === 'Central Courtyard') score += 10;
        else if (table.proximity === 'Terrace Edge') score -= 15;
      }
      if (
        g.accessibility === 'Hearing Assistance (Near Stage)' ||
        g.seatingPreference === 'Near Mandap / Stage'
      ) {
        if (table.proximity === 'Near Stage') score += 45;
        else if (table.proximity === 'Central Courtyard') score += 15;
        else if (table.proximity === 'Terrace Edge') score -= 25;
      }
      if (prioritizeElders && g.ageGroup === 'Elder (65+)') {
        const mult = Math.max(0.5, elderWeight);
        if (table.proximity === 'Near Stage' || table.proximity === 'Quiet Pavilion')
          score += 18 * mult;
        if (table.proximity === 'Terrace Edge') score -= 22 * mult;
        if (tz === 'warm') score += 12 * mult;
        else if (tz === 'draughty') score -= 15 * mult;
      }
    }

    const sameCategoryCount = seated.filter((sg) =>
      cluster.some((cg) => cg.category === sg.category)
    ).length;
    score += sameCategoryCount * 12;

    if (balancedWeight > 0) {
      const targetFill = Math.round(table.capacity * 0.75);
      const nextFill = seatedUnits + clusterUnits;
      score += (10 - Math.abs(targetFill - nextFill) * 2) * balancedWeight;
    }

    score -= (remaining - clusterUnits) * 2;
    return score;
  };

  const buildReason = (g: Guest, table: SeatingTable, cluster: Guest[]): string => {
    const reasons: string[] = [];
    if (cluster.length > 1 && g.familyGroup) {
      reasons.push(`Grouped with ${g.familyGroup}`);
    }
    const zonePrefs = preferredZonesByGuest.get(g.id);
    if (zonePrefs?.some((zp) => zp.proximity === table.proximity)) {
      reasons.push(`Matched zone rule (${table.proximity})`);
    }
    const areaPrefs = preferredAreasByGuest.get(g.id);
    if (areaPrefs?.some((ap) => ap.areaId === table.areaId)) {
      reasons.push('Matched preferred venue area');
    }
    if (needsStepFree(g) && table.stepFree) {
      reasons.push(`Step-free ${table.proximity} access`);
    } else if (g.coldSensitive && (table.thermalZone ?? 'neutral') === 'warm') {
      reasons.push('Warm zone for cold-sensitive comfort');
    } else if (
      g.accessibility === 'Quiet Corner (Low Sound)' &&
      table.proximity === 'Quiet Pavilion'
    ) {
      reasons.push('Calm pavilion acoustics');
    } else if (
      g.seatingPreference === 'Near Mandap / Stage' &&
      table.proximity === 'Near Stage'
    ) {
      reasons.push('Stage-front visibility');
    } else if (g.ageGroup === 'Elder (65+)' && table.stepFree) {
      reasons.push(
        table.thermalZone === 'warm'
          ? `Warm elder-friendly ${table.proximity}`
          : `Elder-friendly ${table.proximity}`
      );
    }

    const forbidden = hardSeparatePairs.get(g.id);
    if (forbidden && forbidden.size > 0) {
      reasons.push('Separated from restricted guest');
    }

    if (reasons.length === 0) {
      reasons.push(`Matched ${g.category} cohort at ${table.name}`);
    }
    return reasons.join(' · ');
  };

  const unplacedSingles: Guest[] = [];
  for (const cluster of clusterList) {
    let bestTable: SeatingTable | null = null;
    let bestScore = -Infinity;

    for (const table of tables) {
      const s = scoreTableForCluster(table, cluster);
      if (s > bestScore) {
        bestScore = s;
        bestTable = table;
      }
    }

    if (bestTable && bestScore > -10000) {
      const seatedList = tableSeats.get(bestTable.id)!;
      for (const cg of cluster) {
        const ref = workingMap.get(cg.id)!;
        ref.assignedTableId = bestTable.id;
        ref.assignmentReason = buildReason(ref, bestTable, cluster);
        seatedList.push(ref);
      }
    } else {
      unplacedSingles.push(...cluster);
    }
  }

  for (const g of unplacedSingles) {
    let bestTable: SeatingTable | null = null;
    let bestScore = -Infinity;

    for (const table of tables) {
      const s = scoreTableForCluster(table, [g]);
      if (s > bestScore) {
        bestScore = s;
        bestTable = table;
      }
    }

    if (bestTable && bestScore > -10000) {
      const seatedList = tableSeats.get(bestTable.id)!;
      const ref = workingMap.get(g.id)!;
      ref.assignedTableId = bestTable.id;
      ref.assignmentReason = buildReason(ref, bestTable, [g]);
      seatedList.push(ref);
    } else {
      const ref = workingMap.get(g.id)!;
      ref.assignedTableId = null;
      ref.assignmentReason = 'Unassigned — insufficient compatible table capacity.';
    }
  }

  const updatedWedding: WeddingProject = {
    ...wedding,
    guests: workingGuests,
  };
  const evaluation = evaluateSeatingPlan(updatedWedding);
  const softScore = evaluateSoftScoreForWedding(updatedWedding);
  const assignedCount = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;
  const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const solverStatus: SolverRunSummary['solverStatus'] =
    tables.length === 0
      ? 'INVALID_INPUT'
      : evaluation.conflicts.length === 0 && evaluation.unassignedGuests.length === 0
      ? 'VALID'
      : 'INFEASIBLE';

  const summary: SolverRunSummary = {
    ranAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    mode,
    assignedCount,
    unassignedCount: evaluation.unassignedGuests.length,
    conflictCount: evaluation.conflicts.length,
    rulesEvaluated: evaluation.rulesEvaluated,
    rulesSatisfied: evaluation.rulesSatisfied,
    solverStatus,
    runtimeMs: Math.round((tEnd - tStart) * 100) / 100,
    softScore,
    notes:
      evaluation.conflicts.length === 0 && evaluation.unassignedGuests.length === 0
        ? 'All active guests seated with zero rule conflicts.'
        : `${assignedCount} of ${evaluation.activeGuests.length} active guests seated; ${evaluation.conflicts.length} conflict(s) and ${evaluation.unassignedGuests.length} unassigned guest(s) remain.`,
  };

  return { updatedGuests: workingGuests, summary, evaluation };
}

/**
 * Suggests the top compatible tables for a specific unassigned or conflicted guest.
 */
export function suggestTablesForGuest(
  wedding: WeddingProject,
  guestId: string
): Array<{ table: SeatingTable; openSeats: number; score: number; note: string }> {
  const guest = wedding.guests.find((g) => g.id === guestId);
  if (!guest) return [];

  const activeGuests = wedding.guests.filter(isGuestActiveForSeating);
  const preferredZoneRules = wedding.rules.filter(
    (r) =>
      r.enabled &&
      (r.type === 'prefer_stage_zone' || r.type === 'vip_stage_proximity') &&
      resolveRuleGuestIds(r, wedding, true).includes(guestId)
  );

  return wedding.venue.tables
    .map((table) => {
      const check = validateManualPlacement(wedding, guestId, table.id);
      const seated = activeGuests.filter((g) => g.assignedTableId === table.id && g.id !== guestId);
      const seatedUnits = seated.reduce((acc, g) => acc + getGuestSeatUnits(g), 0);
      const openSeats = table.capacity - seatedUnits;

      if (!check.valid) {
        return {
          table,
          openSeats,
          score: -999,
          note: check.reason ?? 'Incompatible table',
        };
      }

      let score = 50;
      const notes: string[] = [];
      if (needsStepFree(guest) && table.stepFree) {
        score += 35;
        notes.push('Step-free');
      }
      for (const r of preferredZoneRules) {
        const target = r.targetProximity ?? 'Near Stage';
        const weight = r.weight ?? 1.0;
        if (table.proximity === target) {
          score += r.priority === 'Required' ? 75 : 30 * weight;
          notes.push(`Matches ${target}`);
        } else {
          score -= r.priority === 'Required' ? 40 : 12 * weight;
        }
      }
      const famMatches = seated.filter((s) => s.familyGroup && s.familyGroup === guest.familyGroup).length;
      if (famMatches > 0) {
        score += famMatches * 40;
        notes.push(`${famMatches} family member(s) seated here`);
      }
      if (
        (guest.ageGroup === 'Elder (65+)' || guest.seatingPreference === 'Near Mandap / Stage') &&
        table.proximity === 'Near Stage'
      ) {
        score += 20;
        notes.push('Near Stage');
      }
      if (
        (guest.accessibility === 'Quiet Corner (Low Sound)' ||
          guest.seatingPreference === 'Quiet Courtyard Zone') &&
        table.proximity === 'Quiet Pavilion'
      ) {
        score += 25;
        notes.push('Quiet Pavilion');
      }
      if (notes.length === 0) {
        notes.push(`${openSeats} open seat(s) · ${table.proximity}`);
      }

      return { table, openSeats, score, note: notes.join(' · ') };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
}