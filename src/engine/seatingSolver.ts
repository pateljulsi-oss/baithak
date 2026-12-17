import {
  ConflictItem,
  Guest,
  SeatingRule,
  SeatingTable,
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

export function isGuestActiveForSeating(guest: Guest): boolean {
  return guest.rsvpStatus !== 'Declined';
}

export function needsStepFree(guest: Guest): boolean {
  return (
    guest.accessibility === 'Wheelchair Access' ||
    guest.accessibility === 'Step-Free Seating'
  );
}

/**
 * Evaluates the current wedding seating assignment against all enabled rules,
 * table capacities, and accessibility/elderly requirements.
 */
export function evaluateSeatingPlan(wedding: WeddingProject): EvaluationResult {
  const { guests, venue, rules } = wedding;
  const activeGuests = guests.filter(isGuestActiveForSeating);
  const tablesMap = new Map<string, SeatingTable>(venue.tables.map((t) => [t.id, t]));
  const guestsMap = new Map<string, Guest>(activeGuests.map((g) => [g.id, g]));

  const conflicts: ConflictItem[] = [];
  const unassignedGuests = activeGuests.filter(
    (g) => !g.assignedTableId || !tablesMap.has(g.assignedTableId)
  );

  // 1. Check capacity exceeded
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
    if (seated.length > table.capacity) {
      conflicts.push({
        id: `cap-${tableId}`,
        severity: 'High',
        type: 'capacity_exceeded',
        title: `${table.name} exceeds capacity`,
        detail: `${seated.length} guests are assigned to a table configured for ${table.capacity} seats.`,
        tableId,
        guestIds: seated.map((g) => g.id),
      });
    }
  }

  const enabledRules = rules.filter((r) => r.enabled);
  let rulesSatisfied = 0;

  for (const rule of enabledRules) {
    if (rule.type === 'separate' && rule.guestIds.length >= 2) {
      let violated = false;
      const tableGroups = new Map<string, Guest[]>();
      for (const gid of rule.guestIds) {
        const guest = guestsMap.get(gid);
        if (guest?.assignedTableId) {
          const arr = tableGroups.get(guest.assignedTableId) ?? [];
          arr.push(guest);
          tableGroups.set(guest.assignedTableId, arr);
        }
      }
      for (const [tableId, sameTableGuests] of tableGroups.entries()) {
        if (sameTableGuests.length > 1) {
          violated = true;
          const table = tablesMap.get(tableId);
          conflicts.push({
            id: `sep-${rule.id}-${tableId}`,
            severity: 'High',
            type: 'separation_violation',
            title: `Separation conflict at ${table?.name ?? 'table'}`,
            detail: `${sameTableGuests.map((g) => g.fullName).join(' and ')} are seated together, violating "${rule.title}".`,
            ruleId: rule.id,
            tableId,
            guestIds: sameTableGuests.map((g) => g.id),
          });
        }
      }
      if (!violated) rulesSatisfied++;
    } else if (rule.type === 'keep_together' && rule.guestIds.length >= 2) {
      const targetGuests = rule.guestIds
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
    } else if (rule.type === 'keep_family_together') {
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
    } else if (rule.type === 'prefer_stage_zone') {
      const targetProx = rule.targetProximity ?? 'Near Stage';
      let satisfied = true;
      for (const gid of rule.guestIds) {
        const g = guestsMap.get(gid);
        if (g?.assignedTableId) {
          const tbl = tablesMap.get(g.assignedTableId);
          if (tbl && tbl.proximity !== targetProx) {
            satisfied = false;
            conflicts.push({
              id: `zone-${rule.id}-${gid}`,
              severity: 'Medium',
              type: 'elderly_placement',
              title: `Zone preference not met for ${g.fullName}`,
              detail: `${rule.title} prefers ${targetProx}, currently placed in ${tbl.proximity}.`,
              ruleId: rule.id,
              tableId: tbl.id,
              guestIds: [gid],
            });
          }
        }
      }
      if (satisfied) rulesSatisfied++;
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
  const tables = [...wedding.venue.tables];
  const rules = wedding.rules.filter((r) => r.enabled);
  const keepFamilyTogether = rules.some((r) => r.type === 'keep_family_together');
  const enforceAccess = rules.some((r) => r.type === 'accessibility_priority');
  const prioritizeElders = rules.some((r) => r.type === 'elderly_priority');

  // Build separation lookup map
  const separatePairs = new Map<string, Set<string>>();
  for (const r of rules) {
    if (r.type === 'separate' && r.guestIds.length >= 2) {
      for (const a of r.guestIds) {
        for (const b of r.guestIds) {
          if (a !== b) {
            if (!separatePairs.has(a)) separatePairs.set(a, new Set());
            separatePairs.get(a)!.add(b);
          }
        }
      }
    }
  }

  // Build prefer_stage_zone lookup map
  const preferredZonesByGuest = new Map<
    string,
    Array<{ proximity: NonNullable<SeatingRule['targetProximity']>; required: boolean }>
  >();
  for (const r of rules) {
    if (r.type === 'prefer_stage_zone' && r.guestIds.length > 0) {
      const target = r.targetProximity ?? 'Near Stage';
      for (const gid of r.guestIds) {
        const list = preferredZonesByGuest.get(gid) ?? [];
        list.push({ proximity: target, required: r.priority === 'Required' });
        preferredZonesByGuest.set(gid, list);
      }
    }
  }

  // Build keep-together clusters via Union-Find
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
      const forbidden = separatePairs.get(ma);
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

  for (const r of rules) {
    if (r.type === 'keep_together' && r.guestIds.length >= 2) {
      const validIds = r.guestIds.filter((id) => parent.has(id));
      for (let i = 1; i < validIds.length; i++) {
        // Only merge if no member across either cluster violates a hard separate rule
        const rootA = validIds[0];
        const candidate = validIds[i];
        if (canUnionClusters(rootA, candidate)) {
          union(rootA, candidate);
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
        // Avoid merging if hard separate exists anywhere across clusters
        if (canUnionClusters(members[0].id, members[i].id)) {
          union(members[0].id, members[i].id);
        }
      }
    }
  }

  // Prepare table assignments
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

  // Group unlocked active guests by cluster root
  const clusterMap = new Map<string, Guest[]>();
  for (const g of workingGuests) {
    if (!isGuestActiveForSeating(g)) continue;
    if (g.assignedTableId) continue; // already locked
    const root = find(g.id);
    const arr = clusterMap.get(root) ?? [];
    arr.push(g);
    clusterMap.set(root, arr);
  }

  // Score cluster urgency (accessibility + elders + zone rules + VIP families first)
  const clusterList = Array.from(clusterMap.values()).sort((a, b) => {
    const score = (list: Guest[]) =>
      list.reduce((acc, g) => {
        let s = 0;
        if (needsStepFree(g)) s += 50;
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
    const remaining = table.capacity - seated.length;
    if (remaining < cluster.length) return -99999;

    // Check separation rules against already seated guests on this table and within cluster
    for (const cg of cluster) {
      const forbidden = separatePairs.get(cg.id);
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

    // Check if locked family members are already at this table
    const familyMatches = seated.filter((sg) =>
      cluster.some((cg) => cg.familyGroup && cg.familyGroup === sg.familyGroup)
    ).length;
    score += familyMatches * 45;

    // Accessibility check
    const requiresStepFree = cluster.some(needsStepFree);
    if (requiresStepFree) {
      if (!table.stepFree) {
        if (enforceAccess) return -40000;
        score -= 200;
      } else {
        score += 40;
      }
    }

    // Explicit prefer_stage_zone rules + quiet corner / Near Stage + elder comfort
    for (const g of cluster) {
      const zonePrefs = preferredZonesByGuest.get(g.id);
      if (zonePrefs) {
        for (const zp of zonePrefs) {
          if (table.proximity === zp.proximity) {
            score += zp.required ? 180 : 80;
          } else {
            score -= zp.required ? 250 : 70;
          }
        }
      }
      if (g.accessibility === 'Quiet Corner (Low Sound)' || g.seatingPreference === 'Quiet Courtyard Zone') {
        if (table.proximity === 'Quiet Pavilion') score += 40;
        else if (table.proximity === 'Central Courtyard') score += 10;
        else if (table.proximity === 'Terrace Edge') score -= 15;
      }
      if (g.accessibility === 'Hearing Assistance (Near Stage)' || g.seatingPreference === 'Near Mandap / Stage') {
        if (table.proximity === 'Near Stage') score += 45;
        else if (table.proximity === 'Central Courtyard') score += 15;
        else if (table.proximity === 'Terrace Edge') score -= 25;
      }
      if (prioritizeElders && g.ageGroup === 'Elder (65+)') {
        if (table.proximity === 'Near Stage' || table.proximity === 'Quiet Pavilion') score += 25;
        if (table.proximity === 'Terrace Edge') score -= 30;
        const zone = table.thermalZone ?? 'neutral';
        if (zone === 'warm') score += 15;
        else if (zone === 'draughty') score -= 18;
      }
    }

    // Category affinity with existing seated guests
    const sameCategoryCount = seated.filter((sg) =>
      cluster.some((cg) => cg.category === sg.category)
    ).length;
    score += sameCategoryCount * 12;

    // Prefer tighter fit when possible to keep large tables open for big clusters
    score -= (remaining - cluster.length) * 2;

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
    if (needsStepFree(g) && table.stepFree) {
      reasons.push(`Step-free ${table.proximity} access`);
    } else if (g.accessibility === 'Quiet Corner (Low Sound)' && table.proximity === 'Quiet Pavilion') {
      reasons.push('Calm pavilion acoustics');
    } else if (g.seatingPreference === 'Near Mandap / Stage' && table.proximity === 'Near Stage') {
      reasons.push('Stage-front visibility');
    } else if (g.ageGroup === 'Elder (65+)' && table.stepFree) {
      reasons.push(
        table.thermalZone === 'warm'
          ? `Warm elder-friendly ${table.proximity}`
          : `Elder-friendly ${table.proximity}`
      );
    }

    const forbidden = separatePairs.get(g.id);
    if (forbidden && forbidden.size > 0) {
      reasons.push('Separated from restricted guest');
    }

    if (reasons.length === 0) {
      reasons.push(`Matched ${g.category} cohort at ${table.name}`);
    }
    return reasons.join(' · ');
  };

  // Pass 1: Place whole clusters together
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
      // Fallback: try placing guests individually if whole cluster couldn't fit on one table
      unplacedSingles.push(...cluster);
    }
  }

  // Pass 2: Place remaining singles individually on best available tables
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
  const assignedCount = evaluation.activeGuests.filter((g) => Boolean(g.assignedTableId)).length;

  const summary: SolverRunSummary = {
    ranAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    mode,
    assignedCount,
    unassignedCount: evaluation.unassignedGuests.length,
    conflictCount: evaluation.conflicts.length,
    rulesEvaluated: evaluation.rulesEvaluated,
    rulesSatisfied: evaluation.rulesSatisfied,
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
  const separateRules = wedding.rules.filter(
    (r) => r.enabled && r.type === 'separate' && r.guestIds.includes(guestId)
  );
  const forbiddenIds = new Set<string>();
  for (const r of separateRules) {
    for (const id of r.guestIds) {
      if (id !== guestId) forbiddenIds.add(id);
    }
  }

  const preferredZoneRules = wedding.rules.filter(
    (r) => r.enabled && r.type === 'prefer_stage_zone' && r.guestIds.includes(guestId)
  );

  return wedding.venue.tables
    .map((table) => {
      const seated = activeGuests.filter((g) => g.assignedTableId === table.id && g.id !== guestId);
      const openSeats = table.capacity - seated.length;
      let score = 50;
      const notes: string[] = [];

      if (openSeats <= 0) {
        return { table, openSeats, score: -999, note: 'Table is at full capacity' };
      }
      if (seated.some((s) => forbiddenIds.has(s.id))) {
        return { table, openSeats, score: -500, note: 'Conflicts with separation rule' };
      }
      if (needsStepFree(guest) && !table.stepFree) {
        return { table, openSeats, score: -400, note: 'Has heritage steps (not step-free)' };
      }

      if (needsStepFree(guest) && table.stepFree) {
        score += 35;
        notes.push('Step-free');
      }
      for (const r of preferredZoneRules) {
        const target = r.targetProximity ?? 'Near Stage';
        if (table.proximity === target) {
          score += r.priority === 'Required' ? 75 : 40;
          notes.push(`Matches ${target}`);
        } else {
          score -= r.priority === 'Required' ? 40 : 15;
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
