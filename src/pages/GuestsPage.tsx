import React, { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  Download,
  Edit3,
  Home,
  List,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { useBaithak } from '../context/BaithakContext';
import { isGuestActiveForSeating, needsStepFree } from '../engine/seatingSolver';
import {
  AccessibilityNeed,
  DietaryRequirement,
  Guest,
  GuestCategory,
  RSVPStatus,
  SeatingPreference,
} from '../types/baithak';
import { Modal } from '../components/ui/Modal';
import { CsvImportModal } from '../components/guests/CsvImportModal';

const CATEGORIES: GuestCategory[] = [
  'Bride Family',
  'Groom Family',
  'Close Friends',
  'Elders & Dignitaries',
  'Extended Relatives',
];

const DIETARY_OPTIONS: DietaryRequirement[] = [
  'None',
  'Vegetarian',
  'Jain (No Root/Onion/Garlic)',
  'Vegan',
  'Gluten-Free',
  'Nut Allergy',
  'Diabetic-Friendly',
];

const ACCESSIBILITY_OPTIONS: AccessibilityNeed[] = [
  'None',
  'Wheelchair Access',
  'Step-Free Seating',
  'Hearing Assistance (Near Stage)',
  'Quiet Corner (Low Sound)',
];

const PREFERENCE_OPTIONS: SeatingPreference[] = [
  'No Preference',
  'Near Mandap / Stage',
  'Quiet Courtyard Zone',
  'Near Family Elders',
  'Aisle Access',
];

export const GuestsPage: React.FC = () => {
  const {
    activeWedding,
    addGuest,
    importGuests,
    updateGuest,
    deleteGuest,
    assignGuestToTable,
    toggleGuestLock,
    pushToast,
  } = useBaithak();

  const [search, setSearch] = useState('');
  const [rsvpFilter, setRsvpFilter] = useState<'All' | RSVPStatus>('All');
  const [categoryFilter, setCategoryFilter] = useState<'All' | GuestCategory>('All');
  const [seatFilter, setSeatFilter] = useState<'All' | 'Seated' | 'Unassigned' | 'Accessibility'>('All');
  const [viewMode, setViewMode] = useState<'list' | 'household'>('list');
  const [csvModalOpen, setCsvModalOpen] = useState(false);

  // Guest Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGuestId, setEditingGuestId] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<GuestCategory>('Bride Family');
  const [familyGroup, setFamilyGroup] = useState('');
  const [ageGroup, setAgeGroup] = useState<Guest['ageGroup']>('Adult');
  const [rsvpStatus, setRsvpStatus] = useState<RSVPStatus>('Confirmed');
  const [dietary, setDietary] = useState<DietaryRequirement>('Vegetarian');
  const [accessibility, setAccessibility] = useState<AccessibilityNeed>('None');
  const [seatingPreference, setSeatingPreference] = useState<SeatingPreference>('No Preference');
  const [assignedTableId, setAssignedTableId] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState('');

  useEffect(() => {
    setModalOpen(false);
    setCsvModalOpen(false);
  }, [activeWedding.id]);

  const tablesMap = useMemo(
    () => new Map(activeWedding.venue.tables.map((t) => [t.id, t])),
    [activeWedding.venue.tables]
  );

  const tableSeatedCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of activeWedding.guests) {
      if (isGuestActiveForSeating(g) && g.assignedTableId) {
        map.set(g.assignedTableId, (map.get(g.assignedTableId) ?? 0) + 1);
      }
    }
    return map;
  }, [activeWedding.guests]);

  const filteredGuests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeWedding.guests.filter((g) => {
      if (rsvpFilter !== 'All' && g.rsvpStatus !== rsvpFilter) return false;
      if (categoryFilter !== 'All' && g.category !== categoryFilter) return false;
      if (seatFilter === 'Seated' && !g.assignedTableId) return false;
      if (seatFilter === 'Unassigned' && (g.assignedTableId || g.rsvpStatus === 'Declined')) {
        return false;
      }
      if (seatFilter === 'Accessibility' && g.accessibility === 'None') return false;

      if (!q) return true;
      return (
        g.fullName.toLowerCase().includes(q) ||
        g.familyGroup.toLowerCase().includes(q) ||
        (g.title ?? '').toLowerCase().includes(q) ||
        g.dietary.toLowerCase().includes(q) ||
        g.accessibility.toLowerCase().includes(q)
      );
    });
  }, [activeWedding.guests, search, rsvpFilter, categoryFilter, seatFilter]);

  const householdGroups = useMemo(() => {
    const map = new Map<string, Guest[]>();
    for (const g of filteredGuests) {
      const key = g.familyGroup.trim() || 'Individual Guest';
      const arr = map.get(key) ?? [];
      arr.push(g);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredGuests]);

  const openAddModal = () => {
    setEditingGuestId(null);
    setFullName('');
    setTitle('');
    setCategory('Bride Family');
    setFamilyGroup('');
    setAgeGroup('Adult');
    setRsvpStatus('Confirmed');
    setDietary('Vegetarian');
    setAccessibility('None');
    setSeatingPreference('No Preference');
    setAssignedTableId('');
    setNotes('');
    setFormError('');
    setModalOpen(true);
  };

  const openEditModal = (g: Guest) => {
    setEditingGuestId(g.id);
    setFullName(g.fullName);
    setTitle(g.title ?? '');
    setCategory(g.category);
    setFamilyGroup(g.familyGroup);
    setAgeGroup(g.ageGroup);
    setRsvpStatus(g.rsvpStatus);
    setDietary(g.dietary);
    setAccessibility(g.accessibility);
    setSeatingPreference(g.seatingPreference);
    setAssignedTableId(g.assignedTableId ?? '');
    setNotes(g.notes ?? '');
    setFormError('');
    setModalOpen(true);
  };

  const handleSaveGuest = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      setFormError('Guest full name is required.');
      return;
    }

    const existingGuest = editingGuestId
      ? activeWedding.guests.find((g) => g.id === editingGuestId)
      : undefined;
    const resolvedTableId = rsvpStatus === 'Declined' ? null : assignedTableId || null;
    const preserveLock =
      Boolean(existingGuest?.lockedSeat) && rsvpStatus !== 'Declined' && Boolean(resolvedTableId);
    const tableChanged = existingGuest?.assignedTableId !== resolvedTableId;

    if (resolvedTableId) {
      const targetTable = tablesMap.get(resolvedTableId);
      if (targetTable) {
        const seatedAtTarget = activeWedding.guests.filter(
          (g) =>
            isGuestActiveForSeating(g) &&
            g.assignedTableId === resolvedTableId &&
            g.id !== editingGuestId
        );
        const requiresStepFreeAccess =
          accessibility === 'Wheelchair Access' || accessibility === 'Step-Free Seating';
        const newlyRequiresStepFree =
          requiresStepFreeAccess && (!existingGuest || !needsStepFree(existingGuest));

        if ((tableChanged || !editingGuestId) && seatedAtTarget.length >= targetTable.capacity) {
          setFormError(
            `${targetTable.name} is at full capacity (${seatedAtTarget.length}/${targetTable.capacity} seats filled). Choose another table or leave unassigned.`
          );
          return;
        }
        if ((tableChanged || !editingGuestId || newlyRequiresStepFree) && requiresStepFreeAccess && !targetTable.stepFree) {
          setFormError(
            `${targetTable.name} has heritage steps and does not meet ${accessibility}. Choose a step-free table or set to Unassigned.`
          );
          return;
        }
        if (editingGuestId && (tableChanged || !existingGuest)) {
          const violatingRule = activeWedding.rules.find(
            (r) =>
              r.enabled &&
              r.type === 'separate' &&
              r.guestIds.includes(editingGuestId) &&
              seatedAtTarget.some((sg) => r.guestIds.includes(sg.id))
          );
          if (violatingRule) {
            setFormError(
              `${targetTable.name} conflicts with separation rule "${violatingRule.title}". Choose another table or leave unassigned.`
            );
            return;
          }
        }
      }
    }

    const payload: Omit<Guest, 'id'> = {
      fullName: fullName.trim(),
      title: title.trim() || undefined,
      category,
      familyGroup: familyGroup.trim() || 'Individual Guest',
      ageGroup,
      rsvpStatus,
      dietary,
      accessibility,
      seatingPreference,
      notes: notes.trim() || undefined,
      assignedTableId: resolvedTableId,
      lockedSeat: preserveLock,
      assignmentReason: tableChanged
        ? resolvedTableId
          ? `Assigned to ${tablesMap.get(resolvedTableId)?.name ?? 'table'}`
          : undefined
        : existingGuest?.assignmentReason,
    };

    if (editingGuestId) {
      updateGuest(editingGuestId, payload);
    } else {
      addGuest(payload);
    }
    setModalOpen(false);
  };

  const handleExportCsv = () => {
    const headers = [
      'Full Name',
      'Relation / Role',
      'Category',
      'Family Group',
      'Age Group',
      'RSVP',
      'Dietary',
      'Accessibility',
      'Preference',
      'Assigned Table',
    ];
    const rows = filteredGuests.map((g) => [
      g.fullName,
      g.title ?? '',
      g.category,
      g.familyGroup,
      g.ageGroup,
      g.rsvpStatus,
      g.dietary,
      g.accessibility,
      g.seatingPreference,
      g.assignedTableId ? tablesMap.get(g.assignedTableId)?.name ?? '' : 'Unassigned',
    ]);
    const csv = [headers, ...rows]
      .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const slug = activeWedding.coupleNames.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'celebration';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}-guests.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast({
      type: 'success',
      title: 'Guest directory exported',
      description: `Downloaded ${filteredGuests.length} guest record(s) as CSV.`,
    });
  };

  const confirmedCount = activeWedding.guests.filter((g) => g.rsvpStatus === 'Confirmed').length;
  const pendingCount = activeWedding.guests.filter((g) => g.rsvpStatus === 'Pending').length;
  const declinedCount = activeWedding.guests.filter((g) => g.rsvpStatus === 'Declined').length;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-editorial text-3xl sm:text-4xl font-semibold text-[#302C27]">
            Guest Directory
          </h1>
          <p className="mt-1 text-sm text-[#8D7B68] tabular-nums">
            {activeWedding.guests.length} total guests · {confirmedCount} confirmed · {pendingCount}{' '}
            pending · {declinedCount} declined
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setCsvModalOpen(true)}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <Upload className="h-4 w-4 text-[#B68A50]" />
            <span>Import CSV</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <Download className="h-4 w-4 text-[#8D7B68]" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 rounded-lg bg-[#B68A50] px-4 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#9C733E] whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Add Guest</span>
          </button>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-4 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-5 relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8D7B68]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search guest, family group, dietary need..."
              aria-label="Search guests"
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] py-2 pl-10 pr-3.5 text-sm text-[#302C27] placeholder:text-[#8D7B68]/70 focus:border-[#B68A50] focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <select
              aria-label="Filter by guest category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value as 'All' | GuestCategory)}
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            >
              <option value="All">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4 flex flex-wrap items-center gap-1 rounded-lg bg-[#F7F3EA] p-1">
            {(['All', 'Confirmed', 'Pending', 'Declined'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setRsvpFilter(status)}
                className={`flex-1 min-w-[70px] rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  rsvpFilter === status
                    ? 'bg-[#FFFDF8] text-[#302C27] shadow-xs'
                    : 'text-[#8D7B68] hover:text-[#302C27]'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#D9C5A5]/45">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'All', label: 'Everyone' },
                { id: 'Seated', label: 'Seated' },
                { id: 'Unassigned', label: 'Awaiting Seat' },
                { id: 'Accessibility', label: 'Accessibility Priority' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSeatFilter(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  seatFilter === tab.id
                    ? 'bg-[#35463D] text-[#FFFDF8]'
                    : 'text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#F7F3EA] p-1">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'list'
                    ? 'bg-[#FFFDF8] text-[#302C27] shadow-xs'
                    : 'text-[#8D7B68] hover:text-[#302C27]'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>Guest List</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('household')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'household'
                    ? 'bg-[#FFFDF8] text-[#302C27] shadow-xs'
                    : 'text-[#8D7B68] hover:text-[#302C27]'
                }`}
              >
                <Home className="h-3.5 w-3.5" />
                <span>By Household ({householdGroups.length})</span>
              </button>
            </div>
            <p className="text-xs text-[#8D7B68] tabular-nums">
              Showing {filteredGuests.length} of {activeWedding.guests.length} guests
            </p>
          </div>
        </div>
      </section>

      {/* Guest Table or Household Grouped View */}
      <section className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] overflow-hidden">
        {filteredGuests.length === 0 ? (
          <div className="p-12 text-center">
            <p className="font-editorial text-2xl font-semibold text-[#302C27]">
              No matching guests found
            </p>
            <p className="mt-1 text-sm text-[#8D7B68]">
              Adjust your search terms or filters, or add a new guest to the directory.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setRsvpFilter('All');
                setCategoryFilter('All');
                setSeatFilter('All');
              }}
              className="mt-4 rounded-lg border border-[#D9C5A5] px-4 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Clear Filters
            </button>
          </div>
        ) : viewMode === 'household' ? (
          <div className="divide-y divide-[#D9C5A5]/60">
            {householdGroups.map(([householdName, members]) => {
              const confirmed = members.filter((m) => m.rsvpStatus === 'Confirmed').length;
              const accessMembers = members.filter((m) => m.accessibility !== 'None').length;
              const assignedTables = Array.from(
                new Set(
                  members
                    .map((m) =>
                      m.assignedTableId ? tablesMap.get(m.assignedTableId)?.name : null
                    )
                    .filter((n): n is string => Boolean(n))
                )
              );

              return (
                <div key={householdName} className="p-5 sm:p-6 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-editorial text-xl font-semibold text-[#302C27]">
                        {householdName}
                      </h2>
                      <p className="text-xs text-[#8D7B68] tabular-nums">
                        {members.length} member(s) · {confirmed} confirmed
                        {accessMembers > 0 ? ` · ${accessMembers} accessibility note(s)` : ''}
                        {assignedTables.length > 0
                          ? ` · Seated at ${assignedTables.join(', ')}`
                          : ' · Awaiting table assignment'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {members.map((guest) => (
                      <div
                        key={guest.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D9C5A5]/70 bg-[#F7F3EA]/40 px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#302C27] truncate">
                            {guest.fullName}
                            {guest.title && (
                              <span className="ml-1.5 text-xs font-normal text-[#8D7B68]">
                                · {guest.title}
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-xs text-[#8D7B68] flex items-center gap-1.5 flex-wrap">
                            <span
                              className={
                                guest.rsvpStatus === 'Confirmed'
                                  ? 'text-[#2E6B4E] font-medium'
                                  : guest.rsvpStatus === 'Pending'
                                  ? 'text-[#B4691E] font-medium'
                                  : 'text-[#A93B32] font-medium'
                              }
                            >
                              {guest.rsvpStatus}
                            </span>
                            <span>·</span>
                            <span>{guest.dietary === 'None' ? 'Standard' : guest.dietary}</span>
                            {guest.accessibility !== 'None' && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 text-[#35463D] font-medium">
                                  <Accessibility className="h-3 w-3" />
                                  {guest.accessibility}
                                </span>
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          {guest.rsvpStatus !== 'Declined' && (
                            <select
                              aria-label={`Assign table for ${guest.fullName}`}
                              value={guest.assignedTableId ?? ''}
                              onChange={(e) =>
                                assignGuestToTable(
                                  guest.id,
                                  e.target.value || null,
                                  undefined,
                                  { preventInvalid: true }
                                )
                              }
                              className="max-w-[165px] rounded-md border border-[#D9C5A5] bg-[#FFFDF8] px-2 py-1.5 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                            >
                              <option value="">Unassigned</option>
                              {activeWedding.venue.tables.map((t) => {
                                const count = tableSeatedCounts.get(t.id) ?? 0;
                                return (
                                  <option key={t.id} value={t.id}>
                                    {t.name} ({count}/{t.capacity})
                                  </option>
                                );
                              })}
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditModal(guest)}
                            aria-label={`Edit ${guest.fullName}`}
                            className="rounded p-1.5 text-[#8D7B68] hover:bg-[#FFFDF8] hover:text-[#302C27]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteGuest(guest.id)}
                            aria-label={`Delete ${guest.fullName}`}
                            className="rounded p-1.5 text-[#8D7B68] hover:bg-[#A93B32]/10 hover:text-[#A93B32]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#D9C5A5]/70 bg-[#F7F3EA]/55 text-xs font-medium text-[#8D7B68]">
                  <th className="py-3.5 pl-6 pr-4">Guest & Household</th>
                  <th className="py-3.5 px-4">Category & RSVP</th>
                  <th className="py-3.5 px-4">Dietary & Accessibility</th>
                  <th className="py-3.5 px-4">Assigned Table</th>
                  <th className="py-3.5 pl-4 pr-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D9C5A5]/45 text-sm">
                {filteredGuests.map((guest) => {
                  const rsvpColor =
                    guest.rsvpStatus === 'Confirmed'
                      ? 'text-[#2E6B4E]'
                      : guest.rsvpStatus === 'Pending'
                      ? 'text-[#B4691E]'
                      : 'text-[#A93B32]';

                  return (
                    <tr key={guest.id} className="hover:bg-[#F7F3EA]/35 transition-colors">
                      <td className="py-3.5 pl-6 pr-4 align-top">
                        <p className="font-medium text-[#302C27]">
                          {guest.fullName}
                          {guest.title && (
                            <span className="ml-1.5 text-xs font-normal text-[#8D7B68]">
                              · {guest.title}
                            </span>
                          )}
                        </p>
                        <p className="mt-0.5 text-xs text-[#8D7B68]">
                          {guest.familyGroup} · {guest.ageGroup}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        <p className="text-xs font-medium text-[#302C27]">{guest.category}</p>
                        <p className={`mt-0.5 text-xs font-medium ${rsvpColor}`}>
                          {guest.rsvpStatus}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top text-xs">
                        <p className="text-[#302C27]">
                          {guest.dietary === 'None' ? 'Standard menu' : guest.dietary}
                        </p>
                        <p
                          className={`mt-0.5 ${
                            guest.accessibility !== 'None'
                              ? 'font-medium text-[#35463D]'
                              : 'text-[#8D7B68]'
                          }`}
                        >
                          {guest.accessibility !== 'None'
                            ? guest.accessibility
                            : guest.seatingPreference}
                        </p>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        {guest.rsvpStatus === 'Declined' ? (
                          <span className="text-xs text-[#8D7B68]">Excluded (Declined)</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Assign table for ${guest.fullName}`}
                              value={guest.assignedTableId ?? ''}
                              onChange={(e) =>
                                assignGuestToTable(
                                  guest.id,
                                  e.target.value || null,
                                  undefined,
                                  { preventInvalid: true }
                                )
                              }
                              className="max-w-[190px] rounded-md border border-[#D9C5A5] bg-[#FFFDF8] px-2.5 py-1.5 text-xs text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                            >
                              <option value="">Unassigned</option>
                              {activeWedding.venue.tables.map((t) => {
                                const count = tableSeatedCounts.get(t.id) ?? 0;
                                return (
                                  <option key={t.id} value={t.id}>
                                    {t.name} ({count}/{t.capacity})
                                  </option>
                                );
                              })}
                            </select>
                            {guest.assignedTableId && (
                              <button
                                type="button"
                                onClick={() => toggleGuestLock(guest.id)}
                                title={guest.lockedSeat ? 'Unlock seat' : 'Lock seat'}
                                aria-label={
                                  guest.lockedSeat
                                    ? `Unlock seat for ${guest.fullName}`
                                    : `Lock seat for ${guest.fullName}`
                                }
                                className={`rounded p-1.5 transition-colors ${
                                  guest.lockedSeat
                                    ? 'text-[#B68A50] bg-[#B68A50]/10'
                                    : 'text-[#8D7B68] hover:bg-[#F7F3EA]'
                                }`}
                              >
                                {guest.lockedSeat ? (
                                  <Lock className="h-3.5 w-3.5" />
                                ) : (
                                  <Unlock className="h-3.5 w-3.5" />
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 pl-4 pr-6 text-right align-top">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(guest)}
                            aria-label={`Edit ${guest.fullName}`}
                            className="rounded p-1.5 text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteGuest(guest.id)}
                            aria-label={`Delete ${guest.fullName}`}
                            className="rounded p-1.5 text-[#8D7B68] hover:bg-[#A93B32]/10 hover:text-[#A93B32]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Add/Edit Guest Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingGuestId ? 'Edit Guest Profile' : 'Add Wedding Guest'}
        subtitle="Record household relationships, dietary considerations, and seating accessibility needs."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveGuest} className="space-y-4">
          {formError && (
            <p className="rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
              {formError}
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Full Name *
              </label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g., Padma Deshpande"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Honorific / Relationship Note
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Maternal Aunt / Best Man"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as GuestCategory)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Family / Social Group
              </label>
              <input
                type="text"
                value={familyGroup}
                onChange={(e) => setFamilyGroup(e.target.value)}
                placeholder="e.g., Singhania Household"
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Age Group</label>
              <select
                value={ageGroup}
                onChange={(e) => setAgeGroup(e.target.value as Guest['ageGroup'])}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="Elder (65+)">Elder (65+)</option>
                <option value="Adult">Adult</option>
                <option value="Young Adult">Young Adult</option>
                <option value="Child">Child</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">RSVP Status</label>
              <select
                value={rsvpStatus}
                onChange={(e) => setRsvpStatus(e.target.value as RSVPStatus)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="Confirmed">Confirmed</option>
                <option value="Pending">Pending</option>
                <option value="Declined">Declined</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Dietary Requirement
              </label>
              <select
                value={dietary}
                onChange={(e) => setDietary(e.target.value as DietaryRequirement)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                {DIETARY_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Accessibility Need
              </label>
              <select
                value={accessibility}
                onChange={(e) => setAccessibility(e.target.value as AccessibilityNeed)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                {ACCESSIBILITY_OPTIONS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Seating Preference
              </label>
              <select
                value={seatingPreference}
                onChange={(e) => setSeatingPreference(e.target.value as SeatingPreference)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                {PREFERENCE_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Table Assignment
              </label>
              <select
                value={rsvpStatus === 'Declined' ? '' : assignedTableId}
                disabled={rsvpStatus === 'Declined'}
                onChange={(e) => setAssignedTableId(e.target.value)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] disabled:opacity-50 focus:border-[#B68A50] focus:outline-none"
              >
                <option value="">Unassigned (Let Solver Assign)</option>
                {activeWedding.venue.tables.map((t) => {
                  const count = tableSeatedCounts.get(t.id) ?? 0;
                  return (
                    <option key={t.id} value={t.id}>
                      {t.name} ({count}/{t.capacity}
                      {!t.stepFree ? ' · Steps' : ''})
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">Planner Notes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Special hospitality notes or aisle requirements..."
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
              {editingGuestId ? 'Save Changes' : 'Add Guest'}
            </button>
          </div>
        </form>
      </Modal>

      <CsvImportModal
        isOpen={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        existingGuests={activeWedding.guests}
        venueTables={activeWedding.venue.tables}
        onConfirmImport={(imported, fileName) => importGuests(imported, fileName)}
      />
    </div>
  );
};
