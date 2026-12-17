import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plus, Trash2, AlertCircle } from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import { RuleType, SeatingRule, ZoneProximity } from '../types/baithak';
import { Modal } from '../components/ui/Modal';

export const RulesPage: React.FC = () => {
  const { activeWedding, evaluation, addRule, toggleRule, updateRule, deleteRule, navigateTo } =
    useBaithak();

  const [modalOpen, setModalOpen] = useState(false);
  const [ruleType, setRuleType] = useState<RuleType>('keep_together');
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleDesc, setRuleDesc] = useState('');
  const [rulePriority, setRulePriority] = useState<'Required' | 'Preferred'>('Required');
  const [selectedGuestIds, setSelectedGuestIds] = useState<string[]>([]);
  const [targetProximity, setTargetProximity] = useState<ZoneProximity>('Near Stage');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    setModalOpen(false);
  }, [activeWedding.id]);

  const activeGuests = activeWedding.guests.filter((g) => g.rsvpStatus !== 'Declined');
  const guestsMap = new Map(activeWedding.guests.map((g) => [g.id, g]));

  const violatedRuleIds = new Set(
    evaluation.conflicts.map((c) => c.ruleId).filter((id): id is string => Boolean(id))
  );

  const toggleGuestSelection = (gid: string) => {
    setFormError('');
    setSelectedGuestIds((prev) =>
      prev.includes(gid) ? prev.filter((id) => id !== gid) : [...prev, gid]
    );
  };

  const openAddRule = () => {
    setRuleType('keep_together');
    setRuleTitle('');
    setRuleDesc('');
    setRulePriority('Required');
    setSelectedGuestIds([]);
    setTargetProximity('Near Stage');
    setFormError('');
    setModalOpen(true);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    const needsGuests =
      ruleType === 'keep_together' || ruleType === 'separate' || ruleType === 'prefer_stage_zone';
    if (needsGuests && ruleType !== 'prefer_stage_zone' && selectedGuestIds.length < 2) {
      setFormError('Please select at least 2 guests for this relationship rule.');
      return;
    }
    if (ruleType === 'prefer_stage_zone' && selectedGuestIds.length < 1) {
      setFormError('Please select at least 1 guest for zone placement.');
      return;
    }

    const namesPreview = selectedGuestIds
      .map((id) => guestsMap.get(id)?.fullName)
      .filter(Boolean)
      .join(' & ');

    const defaultTitle =
      ruleType === 'keep_together'
        ? `Keep Together: ${namesPreview}`
        : ruleType === 'separate'
        ? `Separate: ${namesPreview}`
        : ruleType === 'prefer_stage_zone'
        ? `Place ${namesPreview} in ${targetProximity}`
        : ruleType === 'keep_family_together'
        ? 'Keep Family Households Together'
        : ruleType === 'accessibility_priority'
        ? 'Respect Step-Free & Wheelchair Access'
        : 'Prioritize Elders Near Stage or Quiet Pavilion';

    const payload: Omit<SeatingRule, 'id'> = {
      type: ruleType,
      title: ruleTitle.trim() || defaultTitle,
      description:
        ruleDesc.trim() ||
        (ruleType === 'separate'
          ? 'Ensure these guests are never seated at the same table.'
          : ruleType === 'keep_together'
          ? 'Ensure these guests share the same banquet table.'
          : 'Enforce thoughtful seating comfort during solver optimization.'),
      enabled: true,
      priority: rulePriority,
      guestIds: needsGuests ? selectedGuestIds : [],
      targetProximity: ruleType === 'prefer_stage_zone' ? targetProximity : undefined,
    };

    addRule(payload);
    setModalOpen(false);
  };

  const ruleTypeLabel = (type: RuleType): string => {
    switch (type) {
      case 'keep_family_together':
        return 'Family Cohesion';
      case 'keep_together':
        return 'Keep Together';
      case 'separate':
        return 'Keep Separate';
      case 'elderly_priority':
        return 'Elder Comfort';
      case 'accessibility_priority':
        return 'Accessibility';
      case 'prefer_stage_zone':
        return 'Zone Preference';
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
            Seating Rules & Etiquette
          </h1>
          <p className="mt-1 text-sm text-[#8D7B68]">
            Define family cohesion, interpersonal boundaries, and elder accessibility constraints.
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
            <strong className="font-semibold text-[#302C27]">
              {activeWedding.rules.filter((r) => r.enabled).length}
            </strong>{' '}
            <span className="text-[#8D7B68]">active rules</span>
          </span>
          <span className="text-[#D9C5A5]" aria-hidden="true">·</span>
          <span>
            <strong className="font-semibold text-[#2E6B4E]">{evaluation.rulesSatisfied}</strong>{' '}
            <span className="text-[#8D7B68]">currently satisfied</span>
          </span>
          <span className="text-[#D9C5A5]" aria-hidden="true">·</span>
          <span>
            <strong
              className={`font-semibold ${
                violatedRuleIds.size > 0 ? 'text-[#A93B32]' : 'text-[#302C27]'
              }`}
            >
              {violatedRuleIds.size}
            </strong>{' '}
            <span className="text-[#8D7B68]">needing attention</span>
          </span>
        </div>
        <p className="text-xs text-[#8D7B68]">
          Changes take effect immediately in evaluations and the next Solver run.
        </p>
      </section>

      {/* Rules List */}
      {activeWedding.rules.length === 0 ? (
        <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-12 text-center">
          <p className="font-editorial text-2xl font-semibold text-[#302C27]">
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
            const affectedNames = rule.guestIds
              .map((id) => guestsMap.get(id)?.fullName)
              .filter((n): n is string => Boolean(n));

            return (
              <div
                key={rule.id}
                className={`p-5 sm:p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4 transition-opacity ${
                  rule.enabled ? 'opacity-100' : 'opacity-60'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2.5 flex-wrap text-xs text-[#8D7B68]">
                    <span className="font-medium text-[#B68A50]">{ruleTypeLabel(rule.type)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{rule.priority}</span>
                    <span aria-hidden="true">·</span>
                    {!rule.enabled ? (
                      <span>Paused</span>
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

                  {affectedNames.length > 0 && (
                    <p className="pt-1 text-xs text-[#302C27]">
                      <span className="text-[#8D7B68]">Guests: </span>
                      {affectedNames.join(' · ')}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <select
                    aria-label={`Priority for ${rule.title}`}
                    value={rule.priority}
                    onChange={(e) =>
                      updateRule(rule.id, {
                        priority: e.target.value as 'Required' | 'Preferred',
                      })
                    }
                    className="rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-2.5 py-1.5 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                  >
                    <option value="Required">Required</option>
                    <option value="Preferred">Preferred</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => toggleRule(rule.id)}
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

      {/* Add Rule Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add Seating Rule"
        subtitle="Specify guests who should share a table, be kept apart, or receive priority zone placement."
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
                value={ruleType}
                onChange={(e) => {
                  setFormError('');
                  setRuleType(e.target.value as RuleType);
                }}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="keep_together">Keep Selected Guests Together</option>
                <option value="separate">Separate Selected Guests</option>
                <option value="prefer_stage_zone">Prefer Specific Venue Zone</option>
                <option value="keep_family_together">Keep Family Households Together</option>
                <option value="accessibility_priority">Enforce Step-Free Accessibility</option>
                <option value="elderly_priority">Prioritize Elders Near Stage/Quiet</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Priority</label>
              <select
                value={rulePriority}
                onChange={(e) => setRulePriority(e.target.value as 'Required' | 'Preferred')}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="Required">Required Constraint</option>
                <option value="Preferred">Preferred Guideline</option>
              </select>
            </div>
          </div>

          {ruleType === 'prefer_stage_zone' && (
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

          {(ruleType === 'keep_together' ||
            ruleType === 'separate' ||
            ruleType === 'prefer_stage_zone') && (
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Select Guests ({selectedGuestIds.length} selected)
              </label>
              <div className="max-h-48 overflow-y-auto rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] divide-y divide-[#D9C5A5]/45">
                {activeGuests.length === 0 ? (
                  <p className="px-3.5 py-4 text-xs text-[#8D7B68]">
                    No confirmed or pending guests in this celebration yet. Add guests in the Guest Directory first.
                  </p>
                ) : (
                  activeGuests.map((g) => {
                    const checked = selectedGuestIds.includes(g.id);
                    return (
                      <label
                        key={g.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs hover:bg-[#F7F3EA]/60 cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleGuestSelection(g.id)}
                            className="h-4 w-4 accent-[#35463D]"
                          />
                          <span className="font-medium text-[#302C27] truncate">{g.fullName}</span>
                        </span>
                        <span className="text-[#8D7B68] shrink-0">{g.familyGroup}</span>
                      </label>
                    );
                  })
                )}
              </div>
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
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#35463D] px-5 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              Save Rule
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
