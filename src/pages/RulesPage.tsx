import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit3,
  Lock,
  MapPin,
  Plus,
  Scale,
  Trash2,
  Unlock,
} from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import { getGuestSeatUnits, resolveRuleGuestIds } from '../engine/seatingSolver';
import { RuleType, SeatingRule, ZoneProximity } from '../types/baithak';
import { Modal } from '../components/ui/Modal';

const RULE_TYPE_OPTIONS: Array<{
  value: RuleType;
  label: string;
  defaultPriority: 'Required' | 'Preferred';
  softOnly?: boolean;
  needsGuests?: boolean;
  allowOptionalHouseholds?: boolean;
  needsPair?: boolean;
  needsProximity?: boolean;
  needsArea?: boolean;
  supportsDistance?: boolean;
}> = [
  {
    value: 'keep_together',
    label: 'Keep Selected Guests Together',
    defaultPriority: 'Required',
    needsGuests: true,
    needsPair: true,
  },
  {
    value: 'separate',
    label: 'Separate Selected Guests',
    defaultPriority: 'Required',
    needsGuests: true,
    needsPair: true,
    supportsDistance: true,
  },
  {
    value: 'companion_required',
    label: 'Companion Seating Required',
    defaultPriority: 'Required',
    needsGuests: true,
    needsPair: true,
  },
  {
    value: 'keep_family_together',
    label: 'Keep Family Households Together',
    defaultPriority: 'Required',
    allowOptionalHouseholds: true,
  },
  {
    value: 'keep_household_together',
    label: 'Enforce Explicit Household Integrity',
    defaultPriority: 'Required',
    allowOptionalHouseholds: true,
  },
  {
    value: 'accessibility_priority',
    label: 'Enforce Step-Free & Wheelchair Access',
    defaultPriority: 'Required',
  },
  {
    value: 'cold_sensitive_away_from_draughty',
    label: 'Keep Cold-Sensitive Guests Out of Draughty Zones',
    defaultPriority: 'Required',
  },
  {
    value: 'elderly_priority',
    label: 'Prioritize Elders Near Stage or Quiet Pavilion',
    defaultPriority: 'Preferred',
    softOnly: true,
  },
  {
    value: 'prefer_stage_zone',
    label: 'Prefer Specific Zone Proximity',
    defaultPriority: 'Preferred',
    needsGuests: true,
    needsProximity: true,
  },
  {
    value: 'vip_stage_proximity',
    label: 'VIP Stage Proximity',
    defaultPriority: 'Preferred',
    needsGuests: true,
    needsProximity: true,
  },
  {
    value: 'prefer_warm_seating',
    label: 'Prefer Warm Seating Zone',
    defaultPriority: 'Preferred',
    needsGuests: true,
  },
  {
    value: 'prefer_heater_proximity',
    label: 'Prefer Near Venue Heater',
    defaultPriority: 'Preferred',
    needsGuests: true,
  },
  {
    value: 'prefer_area',
    label: 'Prefer Specific Venue Area',
    defaultPriority: 'Preferred',
    needsGuests: true,
    needsArea: true,
  },
  {
    value: 'balanced_composition',
    label: 'Balanced Table Composition',
    defaultPriority: 'Preferred',
    softOnly: true,
  },
];

function ruleTypeLabel(type: RuleType): string {
  switch (type) {
    case 'keep_family_together':
      return 'Family Cohesion';
    case 'keep_household_together':
      return 'Household Integrity';
    case 'keep_together':
      return 'Keep Together';
    case 'companion_required':
      return 'Companion Required';
    case 'separate':
      return 'Keep Separate';
    case 'elderly_priority':
      return 'Elder Comfort';
    case 'accessibility_priority':
      return 'Accessibility';
    case 'cold_sensitive_away_from_draughty':
      return 'Thermal Safety';
    case 'prefer_stage_zone':
      return 'Zone Preference';
    case 'vip_stage_proximity':
      return 'VIP Stage Proximity';
    case 'prefer_warm_seating':
      return 'Warm Seating';
    case 'prefer_heater_proximity':
      return 'Heater Proximity';
    case 'prefer_area':
      return 'Preferred Area';
    case 'balanced_composition':
      return 'Balanced Composition';
  }
}

interface InlineRuleWeightInputProps {
  ruleTitle: string;
  weight: number;
  onCommit: (nextWeight: number) => void;
  onInvalid: (message: string) => void;
}

const InlineRuleWeightInput: React.FC<InlineRuleWeightInputProps> = ({
  ruleTitle,
  weight,
  onCommit,
  onInvalid,
}) => {
  const [draft, setDraft] = useState<string>(String(weight));

  useEffect(() => {
    setDraft(String(weight));
  }, [weight]);

  const parsed = Number(draft);
  const isValid = draft.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 && parsed <= 100;
  const isDirty = isValid && parsed !== weight;

  const commit = () => {
    if (draft.trim() === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
      setDraft(String(weight));
      onInvalid('Soft preference weight must be between 0 and 100.');
      return;
    }
    if (parsed !== weight) {
      onCommit(parsed);
    }
  };

  return (
    <div className="flex items-center gap-1.5 rounded-lg border border-[#D9C5A5] bg-[#F7F3EA]/60 px-2.5 py-1">
      <span className="text-[11px] text-[#8D7B68]">Weight</span>
      <input
        type="number"
        aria-label={`Weight for ${ruleTitle}`}
        min={0}
        max={100}
        step={0.5}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            setDraft(String(weight));
          }
        }}
        className="w-14 bg-transparent font-mono text-xs font-medium text-[#302C27] focus:outline-none tabular-nums"
      />
      {isDirty && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={commit}
          aria-label={`Apply weight for ${ruleTitle}`}
          className="rounded bg-[#35463D] p-1 text-[#FFFDF8] hover:bg-[#2A3830]"
        >
          <Check className="h-3 w-3" />
        </button>
      )}
    </div>
  );
};

export const RulesPage: React.FC = () => {
  const {
    activeWedding,
    evaluation,
    addRule,
    toggleRule,
    updateRule,
    deleteRule,
    pinTargetToTable,
    navigateTo,
    pushToast,
  } = useBaithak();

  // Rule Modal State (handles both Add & Edit)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleType, setRuleType] = useState<RuleType>('keep_together');
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleDesc, setRuleDesc] = useState('');
  const [rulePriority, setRulePriority] = useState<'Required' | 'Preferred'>('Required');
  const [ruleWeight, setRuleWeight] = useState<string>('2.0');
  const [selectedGuestIds, setSelectedGuestIds] = useState<string[]>([]);
  const [selectedHouseholdIds, setSelectedHouseholdIds] = useState<string[]>([]);
  const [targetProximity, setTargetProximity] = useState<ZoneProximity>('Near Stage');
  const [targetAreaId, setTargetAreaId] = useState<string>('');
  const [minDistance, setMinDistance] = useState<string>('');
  const [formError, setFormError] = useState('');

  // Pin-to-Table State
  const [pinTargetType, setPinTargetType] = useState<'household' | 'guest'>('household');
  const [pinTargetId, setPinTargetId] = useState<string>('');
  const [pinTableId, setPinTableId] = useState<string>('');
  const [pinError, setPinError] = useState<string>('');

  useEffect(() => {
    setModalOpen(false);
    setEditingRuleId(null);
    setPinTargetId('');
    setPinTableId(activeWedding.venue.tables[0]?.id ?? '');
    setPinError('');
  }, [activeWedding.id, activeWedding.venue.tables]);

  const activeGuests = useMemo(
    () => activeWedding.guests.filter((g) => g.rsvpStatus !== 'Declined'),
    [activeWedding.guests]
  );
  const households = useMemo(() => activeWedding.households ?? [], [activeWedding.households]);
  const guestsMap = useMemo(
    () => new Map(activeWedding.guests.map((g) => [g.id, g])),
    [activeWedding.guests]
  );
  const tablesMap = useMemo(
    () => new Map(activeWedding.venue.tables.map((t) => [t.id, t])),
    [activeWedding.venue.tables]
  );
  const areasMap = useMemo(
    () => new Map(activeWedding.venue.areas.map((a) => [a.id, a])),
    [activeWedding.venue.areas]
  );

  const violatedRuleIds = new Set(
    evaluation.conflicts.map((c) => c.ruleId).filter((id): id is string => Boolean(id))
  );

  // Derived Household options for Pin-to-Table
  const householdPinChoices = useMemo(() => {
    if (households.length > 0) {
      return households.map((h) => ({
        id: h.id,
        label: `${h.name} (${h.guestIds.length} guest${h.guestIds.length === 1 ? '' : 's'})`,
        pinnedTableId: h.pinnedTableId ?? null,
      }));
    }
    const groups = new Map<string, { count: number; pinnedTableId: string | null }>();
    for (const g of activeGuests) {
      const key = g.familyGroup || g.fullName;
      const prev = groups.get(key);
      const pin = g.pinnedTableId ?? (g.lockedSeat ? g.assignedTableId : null);
      if (!prev) {
        groups.set(key, { count: 1, pinnedTableId: pin });
      } else {
        groups.set(key, {
          count: prev.count + 1,
          pinnedTableId: prev.pinnedTableId ?? pin,
        });
      }
    }
    return Array.from(groups.entries()).map(([name, info]) => ({
      id: name,
      label: `${name} (${info.count} guest${info.count === 1 ? '' : 's'})`,
      pinnedTableId: info.pinnedTableId,
    }));
  }, [households, activeGuests]);

  // Unified list of BOTH Household-level pins and individual Guest-level pins
  const activePinRecords = useMemo(() => {
    const records: Array<{
      targetType: 'household' | 'guest';
      targetId: string;
      name: string;
      memberCount: number;
      tableId: string;
      tableName: string;
    }> = [];

    const pinnedHhIds = new Set<string>();
    for (const h of households) {
      if (h.pinnedTableId) {
        pinnedHhIds.add(h.id);
        records.push({
          targetType: 'household',
          targetId: h.id,
          name: h.name,
          memberCount: h.guestIds.length,
          tableId: h.pinnedTableId,
          tableName: tablesMap.get(h.pinnedTableId)?.name ?? h.pinnedTableId,
        });
      }
    }

    for (const g of activeGuests) {
      if (g.householdId && pinnedHhIds.has(g.householdId)) continue;
      const tid = g.pinnedTableId ?? (g.lockedSeat ? g.assignedTableId : null);
      if (tid) {
        records.push({
          targetType: 'guest',
          targetId: g.id,
          name: g.fullName,
          memberCount: 1,
          tableId: tid,
          tableName: tablesMap.get(tid)?.name ?? tid,
        });
      }
    }

    return records;
  }, [households, activeGuests, tablesMap]);

  const currentRuleOption = useMemo(
    () => RULE_TYPE_OPTIONS.find((o) => o.value === ruleType) ?? RULE_TYPE_OPTIONS[0],
    [ruleType]
  );

  const checkRuleContradiction = (
    candidate: Pick<SeatingRule, 'type' | 'priority' | 'guestIds' | 'householdIds'>,
    excludeRuleId?: string
  ): string | null => {
    if (candidate.priority !== 'Required') return null;
    const candIds = new Set(resolveRuleGuestIds(candidate, activeWedding, true));
    if (candIds.size < 2) return null;

    const isTogether =
      candidate.type === 'keep_together' ||
      candidate.type === 'companion_required' ||
      candidate.type === 'keep_family_together' ||
      candidate.type === 'keep_household_together';
    const isSeparate = candidate.type === 'separate';
    if (!isTogether && !isSeparate) return null;

    // 1. Check capacity & conflicting pins for a Required Together group
    if (isTogether) {
      const combinedUnits = Array.from(candIds).reduce((acc, gid) => {
        const g = guestsMap.get(gid);
        return acc + (g ? getGuestSeatUnits(g) : 1);
      }, 0);
      const maxTableCap = Math.max(
        0,
        ...activeWedding.venue.tables.map((t) => t.capacity)
      );
      if (activeWedding.venue.tables.length > 0 && combinedUnits > maxTableCap) {
        return `Required together group needs ${combinedUnits} seat units, exceeding the largest table capacity (${maxTableCap}).`;
      }

      const pinnedTables = new Set<string>();
      for (const gid of candIds) {
        const g = guestsMap.get(gid);
        if (!g) continue;
        const hh = g.householdId ? households.find((h) => h.id === g.householdId) : undefined;
        const pin = hh?.pinnedTableId ?? g.pinnedTableId ?? (g.lockedSeat ? g.assignedTableId : null);
        if (pin) pinnedTables.add(pin);
      }
      if (pinnedTables.size > 1) {
        return 'Selected guests are pinned to different tables and cannot be required at the same table.';
      }
    }

    // 2. Check separating members inside an integrity-enforced household
    if (isSeparate) {
      const globalHhRequired = activeWedding.rules.some(
        (r) =>
          r.enabled &&
          r.id !== excludeRuleId &&
          r.priority === 'Required' &&
          (r.type === 'keep_family_together' || r.type === 'keep_household_together') &&
          r.guestIds.length === 0 &&
          (r.householdIds?.length ?? 0) === 0
      );
      for (const hh of households) {
        if (!hh.enforceIntegrity && !globalHhRequired) continue;
        const overlap = hh.guestIds.filter((gid) => candIds.has(gid));
        if (overlap.length >= 2) {
          return `Cannot separate members of integrity-enforced household "${hh.name}".`;
        }
      }
    }

    // 3. Check opposing Required rules
    for (const existing of activeWedding.rules) {
      if (!existing.enabled || existing.id === excludeRuleId || existing.priority !== 'Required') {
        continue;
      }
      const existingTogether =
        existing.type === 'keep_together' ||
        existing.type === 'companion_required' ||
        existing.type === 'keep_family_together' ||
        existing.type === 'keep_household_together';
      const existingSeparate = existing.type === 'separate';

      if ((isTogether && existingSeparate) || (isSeparate && existingTogether)) {
        const existingIds = new Set(resolveRuleGuestIds(existing, activeWedding, true));
        const overlap = Array.from(candIds).filter((id) => existingIds.has(id));
        if (overlap.length >= 2) {
          const names = overlap
            .map((id) => guestsMap.get(id)?.fullName ?? id)
            .slice(0, 3)
            .join(', ');
          return `Contradicts active required rule "${existing.title}" on (${names}).`;
        }
      }
    }
    return null;
  };

  const toggleGuestSelection = (gid: string) => {
    setFormError('');
    setSelectedGuestIds((prev) =>
      prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid]
    );
  };

  const toggleHouseholdSelection = (hid: string) => {
    setFormError('');
    setSelectedHouseholdIds((prev) =>
      prev.includes(hid) ? prev.filter((id) => id !== hid) : [...prev, hid]
    );
  };

  const openAddRule = () => {
    setEditingRuleId(null);
    setRuleType('keep_together');
    setRuleTitle('');
    setRuleDesc('');
    setRulePriority('Required');
    setRuleWeight('2.0');
    setSelectedGuestIds([]);
    setSelectedHouseholdIds([]);
    setTargetProximity('Near Stage');
    setTargetAreaId(activeWedding.venue.areas[0]?.id ?? '');
    setMinDistance('');
    setFormError('');
    setModalOpen(true);
  };

  const openEditRule = (rule: SeatingRule) => {
    setEditingRuleId(rule.id);
    setRuleType(rule.type);
    setRuleTitle(rule.title);
    setRuleDesc(rule.description);
    setRulePriority(rule.priority);
    setRuleWeight(String(rule.weight ?? 1.0));
    setSelectedGuestIds(rule.guestIds ?? []);
    setSelectedHouseholdIds(rule.householdIds ?? []);
    setTargetProximity(rule.targetProximity ?? 'Near Stage');
    setTargetAreaId(rule.targetAreaId ?? activeWedding.venue.areas[0]?.id ?? '');
    setMinDistance(rule.minDistance != null ? String(rule.minDistance) : '');
    setFormError('');
    setModalOpen(true);
  };

  const handleRuleTypeChange = (nextType: RuleType) => {
    setFormError('');
    setRuleType(nextType);
    const meta = RULE_TYPE_OPTIONS.find((o) => o.value === nextType);
    if (meta) {
      setRulePriority(meta.defaultPriority);
    }
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    const meta = currentRuleOption;
    const totalEntities = selectedGuestIds.length + selectedHouseholdIds.length;

    if (meta.softOnly && rulePriority === 'Required') {
      setFormError(`"${meta.label}" is a soft optimization preference and must use Preferred priority.`);
      return;
    }

    if (meta.needsPair && selectedGuestIds.length < 2 && selectedHouseholdIds.length < 2 && totalEntities < 2) {
      setFormError('Please select at least 2 guests or households for this relationship rule.');
      return;
    }
    if (meta.needsGuests && !meta.needsPair && totalEntities < 1) {
      setFormError('Please select at least 1 guest or household for this preference rule.');
      return;
    }
    if (meta.needsArea && !targetAreaId) {
      setFormError('Please choose a target venue area.');
      return;
    }
    if (meta.needsArea && targetAreaId && !areasMap.has(targetAreaId)) {
      setFormError('Selected venue area no longer exists.');
      return;
    }

    const parsedWeight = Number(ruleWeight);
    if (ruleWeight.trim() === '' || !Number.isFinite(parsedWeight) || parsedWeight < 0 || parsedWeight > 100) {
      setFormError('Soft preference weight must be a number between 0 and 100.');
      return;
    }

    let parsedMinDist: number | null = null;
    if (minDistance.trim()) {
      const dist = Number(minDistance);
      if (!Number.isFinite(dist) || dist < 0) {
        setFormError('Minimum separation distance must be 0 or greater.');
        return;
      }
      parsedMinDist = dist;
    }

    const scopedGuests = meta.needsGuests ? selectedGuestIds : [];
    const scopedHouseholds =
      meta.needsGuests || meta.allowOptionalHouseholds ? selectedHouseholdIds : [];

    const contradiction = checkRuleContradiction(
      {
        type: ruleType,
        priority: rulePriority,
        guestIds: scopedGuests,
        householdIds: scopedHouseholds,
      },
      editingRuleId ?? undefined
    );
    if (contradiction) {
      setFormError(contradiction);
      return;
    }

    const namesPreview = [
      ...scopedGuests.map((id) => guestsMap.get(id)?.fullName),
      ...scopedHouseholds.map((id) => households.find((h) => h.id === id)?.name),
    ]
      .filter(Boolean)
      .join(' & ');

    const defaultTitle =
      ruleType === 'keep_together'
        ? `Keep Together: ${namesPreview}`
        : ruleType === 'companion_required'
        ? `Companion Required: ${namesPreview}`
        : ruleType === 'separate'
        ? `Separate: ${namesPreview}`
        : ruleType === 'prefer_area'
        ? `Prefer ${areasMap.get(targetAreaId)?.name ?? 'Area'} for ${namesPreview}`
        : ruleType === 'prefer_stage_zone' || ruleType === 'vip_stage_proximity'
        ? `${ruleTypeLabel(ruleType)}: ${namesPreview} (${targetProximity})`
        : namesPreview
        ? `${ruleTypeLabel(ruleType)}: ${namesPreview}`
        : meta.label;

    const payload: Omit<SeatingRule, 'id'> = {
      type: ruleType,
      title: ruleTitle.trim() || defaultTitle,
      description:
        ruleDesc.trim() ||
        (ruleType === 'separate'
          ? 'Ensure these guests are never seated at the same table.'
          : ruleType === 'keep_together' || ruleType === 'companion_required'
          ? 'Ensure these guests share the same banquet table.'
          : 'Enforce thoughtful seating comfort during solver optimization.'),
      enabled: editingRuleId
        ? activeWedding.rules.find((r) => r.id === editingRuleId)?.enabled ?? true
        : true,
      priority: rulePriority,
      weight: parsedWeight,
      guestIds: scopedGuests,
      householdIds: scopedHouseholds,
      targetProximity: meta.needsProximity ? targetProximity : undefined,
      targetAreaId: meta.needsArea ? targetAreaId || null : null,
      minDistance: meta.supportsDistance ? parsedMinDist : null,
    };

    if (editingRuleId) {
      updateRule(editingRuleId, payload);
    } else {
      addRule(payload);
    }
    setModalOpen(false);
    setEditingRuleId(null);
  };

  const handleToggleRuleSafe = (rule: SeatingRule) => {
    if (!rule.enabled) {
      const contradiction = checkRuleContradiction(rule, rule.id);
      if (contradiction) {
        pushToast({
          type: 'warning',
          title: 'Cannot enable conflicting rule',
          description: contradiction,
        });
        return;
      }
    }
    toggleRule(rule.id);
  };

  const handleApplyPin = (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    if (!pinTargetId) {
      setPinError(`Please choose a ${pinTargetType} to pin.`);
      return;
    }
    if (!pinTableId || !tablesMap.has(pinTableId)) {
      setPinError('Please choose a valid banquet table.');
      return;
    }
    const ok = pinTargetToTable(pinTargetType, pinTargetId, pinTableId);
    if (ok) {
      setPinTargetId('');
    }
  };

  const requiredCount = activeWedding.rules.filter(
    (r) => r.enabled && r.priority === 'Required'
  ).length;
  const preferredCount = activeWedding.rules.filter(
    (r) => r.enabled && r.priority === 'Preferred'
  ).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
            Seating Rules, Pins &amp; Weights
          </h1>
          <p className="mt-1 text-sm text-[#8D7B68]">
            Configure hard constraints, pin VIP households or guests to specific tables, and tune
            soft-preference weights.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigateTo('solver')}
            className="rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            Test in Solver
          </button>
          <button
            type="button"
            onClick={openAddRule}
            className="inline-flex items-center gap-2 rounded-lg bg-[#B68A50] px-4 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#9C733E] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Add Rule</span>
          </button>
        </div>
      </div>

      {/* Rules Summary Line */}
      <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] px-5 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm tabular-nums">
          <span>
            <strong className="font-semibold text-[#302C27]">{requiredCount}</strong>{' '}
            <span className="text-[#8D7B68]">hard (Required)</span>
          </span>
          <span className="text-[#D9C5A5]" aria-hidden="true">
            ·
          </span>
          <span>
            <strong className="font-semibold text-[#B68A50]">{preferredCount}</strong>{' '}
            <span className="text-[#8D7B68]">soft (Preferred)</span>
          </span>
          <span className="text-[#D9C5A5]" aria-hidden="true">
            ·
          </span>
          <span>
            <strong className="font-semibold text-[#35463D]">{activePinRecords.length}</strong>{' '}
            <span className="text-[#8D7B68]">pinned to table</span>
          </span>
          <span className="text-[#D9C5A5]" aria-hidden="true">
            ·
          </span>
          <span>
            <strong
              className={`font-semibold ${
                violatedRuleIds.size > 0 ? 'text-[#A93B32]' : 'text-[#2E6B4E]'
              }`}
            >
              {violatedRuleIds.size}
            </strong>{' '}
            <span className="text-[#8D7B68]">needing attention</span>
          </span>
        </div>
        <p className="text-xs text-[#8D7B68]">
          Required constraints are strictly enforced; Preferred rules guide optimization by weight.
        </p>
      </section>

      {/* Pin-to-Table Manager */}
      <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#D9C5A5]/60 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#35463D]">
              <Lock className="h-3.5 w-3.5 text-[#B68A50]" />
              <span>Hard Placement Pins</span>
            </div>
            <h2 className="font-editorial mt-1 text-2xl font-semibold text-[#302C27]">
              Pin Guest or Household to Table
            </h2>
            <p className="mt-0.5 text-xs text-[#8D7B68]">
              Lock host parents, elders, or VIP households to a chosen table so the solver honors
              their placement in Preserve Locks mode.
            </p>
          </div>
        </div>

        <form onSubmit={handleApplyPin} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[#302C27] mb-1">Pin Target</label>
            <select
              aria-label="Pin target type"
              value={pinTargetType}
              onChange={(e) => {
                setPinTargetType(e.target.value as 'household' | 'guest');
                setPinTargetId('');
                setPinError('');
              }}
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            >
              <option value="household">Household</option>
              <option value="guest">Guest</option>
            </select>
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-[#302C27] mb-1">
              {pinTargetType === 'household' ? 'Select Household' : 'Select Active Guest'}
            </label>
            <select
              aria-label={
                pinTargetType === 'household' ? 'Select household to pin' : 'Select guest to pin'
              }
              value={pinTargetId}
              onChange={(e) => {
                setPinTargetId(e.target.value);
                setPinError('');
              }}
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            >
              <option value="">
                Choose {pinTargetType === 'household' ? 'household' : 'guest'}...
              </option>
              {pinTargetType === 'household'
                ? householdPinChoices.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.label}
                      {h.pinnedTableId
                        ? ` · Pinned (${tablesMap.get(h.pinnedTableId)?.name ?? h.pinnedTableId})`
                        : ''}
                    </option>
                  ))
                : activeGuests.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.fullName} ({g.familyGroup})
                    </option>
                  ))}
            </select>
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-[#302C27] mb-1">
              Destination Table
            </label>
            <select
              aria-label="Destination table for pin"
              value={pinTableId}
              onChange={(e) => {
                setPinTableId(e.target.value);
                setPinError('');
              }}
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            >
              <option value="">Select banquet table...</option>
              {activeWedding.venue.tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.capacity} seats · {t.stepFree ? 'Step-Free' : 'Steps'} ·{' '}
                  {t.thermalZone ?? 'neutral'})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={activeWedding.venue.tables.length === 0}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#35463D] px-3.5 py-2 text-xs font-medium text-[#FFFDF8] hover:bg-[#2A3830] disabled:opacity-50 whitespace-nowrap"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Pin to Table</span>
            </button>
          </div>
        </form>

        {pinError && (
          <p className="rounded-lg border border-[#A93B32]/35 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
            {pinError}
          </p>
        )}

        {activePinRecords.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {activePinRecords.map((pin) => (
              <div
                key={`${pin.targetType}-${pin.targetId}`}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#B68A50]/45 bg-[#F7F3EA]/55 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#302C27] truncate flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#B68A50] shrink-0" />
                    <span>{pin.name}</span>
                    <span className="font-normal text-[10px] uppercase tracking-wider text-[#8D7B68]">
                      ({pin.targetType})
                    </span>
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#8D7B68] truncate">
                    Pinned to <strong className="text-[#35463D]">{pin.tableName}</strong> (
                    {pin.memberCount} member{pin.memberCount === 1 ? '' : 's'})
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    aria-label={`Change pinned table for ${pin.name}`}
                    value={pin.tableId}
                    onChange={(e) => pinTargetToTable(pin.targetType, pin.targetId, e.target.value)}
                    className="max-w-[140px] rounded border border-[#D9C5A5] bg-[#FFFDF8] px-2 py-1 text-[11px] text-[#302C27]"
                  >
                    {activeWedding.venue.tables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => pinTargetToTable(pin.targetType, pin.targetId, null)}
                    aria-label={`Remove pin for ${pin.name}`}
                    className="inline-flex items-center gap-1 rounded border border-[#D9C5A5] bg-[#FFFDF8] px-2 py-1 text-[11px] font-medium text-[#A93B32] hover:bg-[#A93B32]/8"
                  >
                    <Unlock className="h-3 w-3" />
                    <span>Unpin</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Rules List */}
      {activeWedding.rules.length === 0 ? (
        <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-12 text-center">
          <Scale className="mx-auto h-7 w-7 text-[#B68A50]" />
          <p className="mt-2 font-editorial text-2xl font-semibold text-[#302C27]">
            No Seating Rules Configured
          </p>
          <p className="mt-1 text-sm text-[#8D7B68]">
            Add rules to keep families together, respect elders, or separate specific guests.
          </p>
          <button
            type="button"
            onClick={openAddRule}
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#B68A50] px-5 py-2.5 text-sm font-medium text-[#FFFDF8] hover:bg-[#9C733E]"
          >
            <Plus className="h-4 w-4" />
            <span>Create First Rule</span>
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[#D9C5A5]/60 rounded-xl border border-[#D9C5A5] bg-[#FFFDF8]">
          {activeWedding.rules.map((rule) => {
            const isViolated = rule.enabled && violatedRuleIds.has(rule.id);
            const affectedNames = [
              ...rule.guestIds.map((id) => guestsMap.get(id)?.fullName),
              ...(rule.householdIds ?? []).map((id) => households.find((h) => h.id === id)?.name),
            ].filter((n): n is string => Boolean(n));
            const currentWeight = rule.weight ?? 1.0;
            const ruleMeta = RULE_TYPE_OPTIONS.find((o) => o.value === rule.type);

            return (
              <div
                key={rule.id}
                className={`p-5 sm:p-6 flex flex-col lg:flex-row lg:items-start justify-between gap-4 transition-opacity ${
                  rule.enabled ? 'opacity-100' : 'opacity-60'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                        rule.priority === 'Required'
                          ? 'bg-[#35463D]/10 text-[#35463D]'
                          : 'bg-[#B68A50]/12 text-[#8C6432]'
                      }`}
                    >
                      {rule.priority === 'Required' ? 'Hard Constraint' : 'Soft Preference'}
                    </span>
                    <span className="font-medium text-[#B68A50]">{ruleTypeLabel(rule.type)}</span>
                    {rule.priority === 'Preferred' && (
                      <>
                        <span className="text-[#D9C5A5]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[#302C27] tabular-nums">
                          Weight: {currentWeight}×
                        </span>
                      </>
                    )}
                    <span className="text-[#D9C5A5]" aria-hidden="true">
                      ·
                    </span>
                    {!rule.enabled ? (
                      <span className="text-[#8D7B68]">Paused</span>
                    ) : isViolated ? (
                      <span className="inline-flex items-center gap-1 font-medium text-[#A93B32]">
                        <AlertCircle className="h-3.5 w-3.5" />
                        <span>Conflict in current plan</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-[#2E6B4E]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Satisfied</span>
                      </span>
                    )}
                  </div>

                  <h3 className="font-editorial text-xl font-semibold text-[#302C27]">
                    {rule.title}
                  </h3>
                  <p className="text-sm text-[#8D7B68] leading-relaxed">{rule.description}</p>

                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-xs text-[#302C27]">
                    {affectedNames.length > 0 && (
                      <p>
                        <span className="text-[#8D7B68]">Targets: </span>
                        {affectedNames.join(' · ')}
                      </p>
                    )}
                    {rule.targetProximity && (
                      <p>
                        <span className="text-[#8D7B68]">Zone: </span>
                        {rule.targetProximity}
                      </p>
                    )}
                    {rule.targetAreaId && (
                      <p>
                        <span className="text-[#8D7B68]">Area: </span>
                        {areasMap.get(rule.targetAreaId)?.name ?? rule.targetAreaId}
                      </p>
                    )}
                    {rule.minDistance != null && (
                      <p>
                        <span className="text-[#8D7B68]">Min Distance: </span>
                        {rule.minDistance}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  {rule.priority === 'Preferred' && (
                    <InlineRuleWeightInput
                      ruleTitle={rule.title}
                      weight={currentWeight}
                      onCommit={(nextWeight) => updateRule(rule.id, { weight: nextWeight })}
                      onInvalid={(message) =>
                        pushToast({
                          type: 'warning',
                          title: 'Invalid weight',
                          description: message,
                        })
                      }
                    />
                  )}

                  <select
                    aria-label={`Priority for ${rule.title}`}
                    value={rule.priority}
                    disabled={Boolean(ruleMeta?.softOnly)}
                    onChange={(e) => {
                      const nextPriority = e.target.value as 'Required' | 'Preferred';
                      if (nextPriority === 'Required') {
                        const contradiction = checkRuleContradiction(
                          { ...rule, priority: nextPriority },
                          rule.id
                        );
                        if (contradiction) {
                          pushToast({
                            type: 'warning',
                            title: 'Rule conflict detected',
                            description: contradiction,
                          });
                          return;
                        }
                      }
                      updateRule(rule.id, { priority: nextPriority });
                    }}
                    className="rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-2.5 py-1.5 text-xs text-[#302C27] disabled:opacity-60 focus:border-[#B68A50] focus:outline-none"
                  >
                    <option value="Required">Required (Hard)</option>
                    <option value="Preferred">Preferred (Soft)</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => handleToggleRuleSafe(rule)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      rule.enabled
                        ? 'bg-[#35463D] text-[#FFFDF8] hover:bg-[#2A3830]'
                        : 'border border-[#D9C5A5] bg-[#FFFDF8] text-[#302C27] hover:bg-[#F7F3EA]'
                    }`}
                  >
                    {rule.enabled ? 'Active' : 'Enable'}
                  </button>

                  <button
                    type="button"
                    onClick={() => openEditRule(rule)}
                    aria-label={`Edit ${rule.title}`}
                    className="rounded-lg p-2 text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => deleteRule(rule.id)}
                    aria-label={`Delete ${rule.title}`}
                    className="rounded-lg p-2 text-[#8D7B68] hover:bg-[#A93B32]/10 hover:text-[#A93B32]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Rule Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingRuleId(null);
        }}
        title={editingRuleId ? 'Edit Seating Rule' : 'Add Seating Rule'}
        subtitle="Configure hard constraints or weighted soft preferences for the seating solver."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSaveRule} className="space-y-4">
          {formError && (
            <p className="rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Rule Type</label>
              <select
                aria-label="Rule Type"
                value={ruleType}
                onChange={(e) => handleRuleTypeChange(e.target.value as RuleType)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                {RULE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Priority</label>
              <select
                aria-label="Rule Priority"
                value={rulePriority}
                disabled={Boolean(currentRuleOption.softOnly)}
                onChange={(e) => {
                  setFormError('');
                  setRulePriority(e.target.value as 'Required' | 'Preferred');
                }}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] disabled:opacity-60 focus:border-[#B68A50] focus:outline-none"
              >
                {!currentRuleOption.softOnly && (
                  <option value="Required">Required (Hard Constraint)</option>
                )}
                <option value="Preferred">Preferred (Soft Preference)</option>
              </select>
            </div>
          </div>

          {rulePriority === 'Preferred' && (
            <div className="rounded-lg border border-[#D9C5A5] bg-[#F7F3EA]/55 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="rule-weight-input" className="font-medium text-[#302C27]">
                  Soft Preference Weight (0 – 100)
                </label>
                <span className="font-mono font-semibold text-[#B68A50] tabular-nums">
                  {Number.isFinite(Number(ruleWeight)) ? Number(ruleWeight) : 0}×
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={0}
                  max={25}
                  step={0.5}
                  value={Math.min(25, Math.max(0, Number(ruleWeight) || 0))}
                  onChange={(e) => setRuleWeight(e.target.value)}
                  className="flex-1 accent-[#B68A50]"
                />
                <input
                  id="rule-weight-input"
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={ruleWeight}
                  onChange={(e) => setRuleWeight(e.target.value)}
                  className="w-20 rounded-md border border-[#D9C5A5] bg-[#FFFDF8] px-2.5 py-1.5 font-mono text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none tabular-nums"
                />
              </div>
            </div>
          )}

          {currentRuleOption.needsProximity && (
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Target Zone Proximity
              </label>
              <select
                value={targetProximity}
                onChange={(e) => setTargetProximity(e.target.value as ZoneProximity)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="Near Stage">Near Stage</option>
                <option value="Central Courtyard">Central Courtyard</option>
                <option value="Quiet Pavilion">Quiet Pavilion</option>
                <option value="Terrace Edge">Terrace Edge</option>
              </select>
            </div>
          )}

          {currentRuleOption.needsArea && (
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Target Venue Area
              </label>
              <select
                value={targetAreaId}
                onChange={(e) => setTargetAreaId(e.target.value)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="">Choose venue area...</option>
                {activeWedding.venue.areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.ambience})
                  </option>
                ))}
              </select>
            </div>
          )}

          {currentRuleOption.supportsDistance && (
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Minimum Table Distance (Optional)
              </label>
              <input
                type="number"
                min={0}
                step={0.5}
                value={minDistance}
                onChange={(e) => setMinDistance(e.target.value)}
                placeholder="e.g., 2.0"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
          )}

          {(currentRuleOption.needsGuests || currentRuleOption.allowOptionalHouseholds) && (
            <div className="space-y-3">
              {currentRuleOption.needsGuests && (
                <div>
                  <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                    Select Guests ({selectedGuestIds.length} selected)
                  </label>
                  <div className="max-h-40 overflow-y-auto rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] divide-y divide-[#D9C5A5]/45">
                    {activeGuests.length === 0 ? (
                      <p className="px-3.5 py-4 text-xs text-[#8D7B68]">
                        No confirmed or pending guests in this celebration yet.
                      </p>
                    ) : (
                      activeGuests.map((g) => (
                        <label
                          key={g.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs hover:bg-[#F7F3EA]/60 cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={selectedGuestIds.includes(g.id)}
                              onChange={() => toggleGuestSelection(g.id)}
                              className="h-4 w-4 accent-[#35463D]"
                            />
                            <span className="font-medium text-[#302C27] truncate">{g.fullName}</span>
                          </span>
                          <span className="text-[#8D7B68] shrink-0">{g.familyGroup}</span>
                        </label>
                      ))
                    )}
                  </div>
                </div>
              )}

              {households.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                    {currentRuleOption.allowOptionalHouseholds
                      ? `Target Specific Households (leave empty for all · ${selectedHouseholdIds.length} selected)`
                      : `Or Select Households (${selectedHouseholdIds.length} selected)`}
                  </label>
                  <div className="max-h-32 overflow-y-auto rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] divide-y divide-[#D9C5A5]/45">
                    {households.map((h) => (
                      <label
                        key={h.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs hover:bg-[#F7F3EA]/60 cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedHouseholdIds.includes(h.id)}
                            onChange={() => toggleHouseholdSelection(h.id)}
                            className="h-4 w-4 accent-[#35463D]"
                          />
                          <span className="font-medium text-[#302C27] truncate">{h.name}</span>
                        </span>
                        <span className="text-[#8D7B68] shrink-0 tabular-nums">
                          {h.guestIds.length} guest(s)
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">
              Rule Title (Optional)
            </label>
            <input
              type="text"
              value={ruleTitle}
              onChange={(e) => setRuleTitle(e.target.value)}
              placeholder="Auto-generated from selected guests if left blank"
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">
              Context / Reason
            </label>
            <textarea
              rows={2}
              value={ruleDesc}
              onChange={(e) => setRuleDesc(e.target.value)}
              placeholder="Explain why this seating rule matters for the celebration..."
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                setModalOpen(false);
                setEditingRuleId(null);
              }}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#35463D] px-5 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              {editingRuleId ? 'Save Changes' : 'Save Rule'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};