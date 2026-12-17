import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Clock, Eye, History, RotateCcw, Save, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useBaithak } from '../../context/BaithakContext';
import { SeatingVersion } from '../../types/baithak';

const SOURCE_LABELS: Record<SeatingVersion['source'], string> = {
  manual: 'Manual Checkpoint',
  solver: 'Solver Run',
  repair: 'Repair Pass',
  restore: 'Restored Plan',
  import: 'Pre-Import Baseline',
};

function formatVersionTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const VersionTimelinePanel: React.FC<{
  onAfterRestore?: () => void;
}> = ({ onAfterRestore }) => {
  const {
    activeWedding,
    versions,
    backendConfigured,
    isSavingVersion,
    isRestoringVersion,
    apiError,
    clearApiError,
    saveVersionSnapshot,
    restoreVersionSnapshot,
  } = useBaithak();

  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [inspectingVersionId, setInspectingVersionId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [restoringVersionId, setRestoringVersionId] = useState<string | null>(null);

  const liveTableByGuestId = useMemo(
    () => new Map(activeWedding.guests.map((g) => [g.id, g.assignedTableId ?? null])),
    [activeWedding.guests]
  );

  const inspectedVersion = useMemo(
    () => versions.find((v) => v.id === inspectingVersionId) ?? null,
    [versions, inspectingVersionId]
  );

  const inspectedTableGroups = useMemo(() => {
    if (!inspectedVersion) return [];
    const groups = new Map<string, string[]>();
    for (const a of inspectedVersion.guestAssignments) {
      const key = a.assignedTableName ?? 'Unassigned';
      const list = groups.get(key) ?? [];
      list.push(a.guestName);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).sort((a, b) => {
      if (a[0] === 'Unassigned') return 1;
      if (b[0] === 'Unassigned') return -1;
      return a[0].localeCompare(b[0]);
    });
  }, [inspectedVersion]);

  const handleSaveSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await saveVersionSnapshot(snapshotLabel, 'manual');
      setSnapshotLabel('');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestore = async (versionId: string) => {
    setRestoringVersionId(versionId);
    try {
      await restoreVersionSnapshot(versionId);
      setInspectingVersionId(null);
      onAfterRestore?.();
    } finally {
      setRestoringVersionId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Persistence Status Notice */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D9C5A5] bg-[#F7F3EA]/65 px-4 py-2.5 text-xs">
        <span className="text-[#302C27]">
          Persistence Mode:{' '}
          <strong className="font-semibold">
            {backendConfigured
              ? 'Remote Backend API'
              : 'Local Version Adapter (Browser Workspace)'}
          </strong>
        </span>
        <span className="text-[#8D7B68] tabular-nums">
          {versions.length} saved version(s)
        </span>
      </div>

      {apiError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-lg border border-[#A93B32]/45 bg-[#A93B32]/8 px-3.5 py-2.5 text-xs text-[#A93B32]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{apiError}</span>
          </div>
          <button
            type="button"
            onClick={clearApiError}
            aria-label="Dismiss error"
            className="rounded-md p-1 hover:bg-[#A93B32]/10"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Save Current Plan Form */}
      <form
        onSubmit={handleSaveSnapshot}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
      >
        <input
          type="text"
          value={snapshotLabel}
          onChange={(e) => setSnapshotLabel(e.target.value)}
          placeholder="Optional checkpoint note (e.g., After Kapoor family confirmation)"
          aria-label="Version snapshot note"
          className="flex-1 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-sm text-[#302C27] placeholder:text-[#8D7B68]/70 focus:border-[#B68A50] focus:outline-none"
        />
        <button
          type="submit"
          disabled={isSaving || isSavingVersion}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#35463D] px-4 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830] disabled:opacity-60 whitespace-nowrap"
        >
          <Save className="h-4 w-4" />
          <span>{isSaving || isSavingVersion ? 'Saving...' : 'Save Version Snapshot'}</span>
        </button>
      </form>

      {/* Version Timeline */}
      {versions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#D9C5A5] bg-[#FFFDF8] p-8 text-center">
          <History className="mx-auto h-6 w-6 text-[#8D7B68]" />
          <p className="mt-2 font-editorial text-xl font-semibold text-[#302C27]">
            No seating versions saved yet
          </p>
          <p className="mt-1 text-xs text-[#8D7B68] max-w-md mx-auto">
            Save a snapshot above or run the Seating Solver / Repair Mode to automatically record
            versioned checkpoints you can inspect or restore at any time.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {versions.map((ver, index) => {
            const isInspecting = inspectingVersionId === ver.id;
            const snapTableByGuestId = new Map(
              ver.guestAssignments.map((a) => [a.guestId, a.assignedTableId ?? null])
            );
            const snapshotDiffs = ver.guestAssignments.filter(
              (a) => (liveTableByGuestId.get(a.guestId) ?? null) !== (a.assignedTableId ?? null)
            ).length;
            const newSeatedGuestDiffs = activeWedding.guests.filter(
              (g) => !snapTableByGuestId.has(g.id) && Boolean(g.assignedTableId)
            ).length;
            const diffsFromLive = snapshotDiffs + newSeatedGuestDiffs;

            return (
              <div
                key={ver.id}
                className={`rounded-xl border bg-[#FFFDF8] p-4 transition-colors ${
                  isInspecting ? 'border-[#B68A50]' : 'border-[#D9C5A5]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-semibold tabular-nums ${
                        index === 0
                          ? 'border-[#B68A50] bg-[#B68A50]/12 text-[#8C6432]'
                          : 'border-[#D9C5A5] bg-[#F7F3EA] text-[#302C27]'
                      }`}
                    >
                      v{ver.versionNumber}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-[#302C27]">{ver.label}</h3>
                        <span className="text-[11px] font-medium text-[#8D7B68]">
                          · {SOURCE_LABELS[ver.source]}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-[#8D7B68] flex flex-wrap items-center gap-2 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {formatVersionTimestamp(ver.createdAt)}
                        </span>
                        <span>·</span>
                        <span>
                          {ver.summary.seatedCount}/{ver.summary.totalGuests} seated
                        </span>
                        <span>·</span>
                        <span
                          className={
                            ver.summary.conflictCount > 0 ? 'text-[#A93B32]' : 'text-[#2E6B4E]'
                          }
                        >
                          {ver.summary.conflictCount} conflict(s)
                        </span>
                        {diffsFromLive === 0 && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-[#2E6B4E] font-medium">
                              <Check className="h-3 w-3" />
                              Matches live plan
                            </span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setInspectingVersionId((prev) => (prev === ver.id ? null : ver.id))
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        isInspecting
                          ? 'border-[#35463D] bg-[#35463D] text-[#FFFDF8]'
                          : 'border-[#D9C5A5] bg-[#FFFDF8] text-[#302C27] hover:bg-[#F7F3EA]'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{isInspecting ? 'Hide Snapshot' : 'View'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={diffsFromLive === 0 || isRestoringVersion}
                      onClick={() => void handleRestore(ver.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#B68A50]/60 bg-[#F7F3EA] px-3 py-1.5 text-xs font-medium text-[#302C27] hover:bg-[#B68A50] hover:text-[#FFFDF8] disabled:opacity-45 disabled:hover:bg-[#F7F3EA] disabled:hover:text-[#302C27] transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>
                        {isRestoringVersion && restoringVersionId === ver.id
                          ? 'Restoring...'
                          : 'Restore'}
                      </span>
                    </button>
                  </div>
                </div>

                {/* Expanded Version Preview */}
                {isInspecting && (
                  <div className="mt-4 border-t border-[#D9C5A5]/60 pt-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8D7B68]">
                      <span>
                        Table snapshot breakdown ({diffsFromLive} guest placement(s) differ from
                        current live plan)
                      </span>
                      <span className="font-mono text-[11px]">
                        Origin: {ver.adapterOrigin === 'backend-api' ? 'Backend API' : 'Local Adapter'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[260px] overflow-y-auto pr-1">
                      {inspectedTableGroups.map(([tableName, guestNames]) => (
                        <div
                          key={tableName}
                          className="rounded-lg border border-[#D9C5A5]/70 bg-[#F7F3EA]/50 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 border-b border-[#D9C5A5]/50 pb-1.5 mb-1.5">
                            <span className="font-semibold text-[#302C27] truncate">
                              {tableName}
                            </span>
                            <span className="font-mono text-[11px] text-[#8D7B68] tabular-nums">
                              {guestNames.length}
                            </span>
                          </div>
                          <ul className="space-y-0.5 text-[11px] text-[#302C27]">
                            {guestNames.map((name, i) => (
                              <li key={`${tableName}-${i}`} className="truncate">
                                {name}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface VersionHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const VersionHistoryModal: React.FC<VersionHistoryModalProps> = ({ isOpen, onClose }) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Seating Plan Version History"
      subtitle="Save checkpoints, inspect past seating arrangements by table, and restore earlier plans safely."
      maxWidthClass="max-w-4xl"
    >
      <VersionTimelinePanel onAfterRestore={onClose} />
    </Modal>
  );
};
