import React, { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  Edit3,
  Flame,
  Layers,
  MapPin,
  Move,
  Plus,
  RotateCcw,
  Trash2,
  Wind,
} from 'lucide-react';
import { resolveTableGridPositions, useBaithak } from '../context/BaithakContext';
import {
  SeatingArea,
  SeatingTable,
  TableShape,
  ThermalZone,
  ZoneProximity,
} from '../types/baithak';
import { Modal } from '../components/ui/Modal';
import { ImageWithFallback } from '../components/ui/ImageWithFallback';
import { EmptyState } from '../components/ui/StateViews';

const GRID_ROWS = 5;
const GRID_COLS = 8;

type PainterTool = ThermalZone | 'relocate';

const ZONE_META: Record<
  ThermalZone,
  {
    label: string;
    shortDesc: string;
    cellBg: string;
    cellBorder: string;
    badgeText: string;
    dotColor: string;
  }
> = {
  warm: {
    label: 'Warm Zone',
    shortDesc: 'Sheltered & sunlit · ideal for elders',
    cellBg: 'bg-[#F5E6C8]/85 hover:bg-[#F1DCBA]',
    cellBorder: 'border-[#B68A50]/65',
    badgeText: 'text-[#8C6126]',
    dotColor: 'bg-[#B68A50]',
  },
  neutral: {
    label: 'Neutral Zone',
    shortDesc: 'Balanced ambient courtyard comfort',
    cellBg: 'bg-[#F7F3EA]/90 hover:bg-[#EFE8DA]',
    cellBorder: 'border-[#D9C5A5]',
    badgeText: 'text-[#6E5F4F]',
    dotColor: 'bg-[#8D7B68]',
  },
  draughty: {
    label: 'Draughty Zone',
    shortDesc: 'Breezy terrace edge or open archway',
    cellBg: 'bg-[#DDE7E3]/90 hover:bg-[#CFE0DA]',
    cellBorder: 'border-[#54756B]/55',
    badgeText: 'text-[#35463D]',
    dotColor: 'bg-[#54756B]',
  },
};

export const VenuePage: React.FC = () => {
  const {
    activeWedding,
    evaluation,
    updateVenueDetails,
    addArea,
    updateArea,
    deleteArea,
    addTable,
    updateTable,
    deleteTable,
    paintZoneCell,
    paintTableZone,
    moveTableGridPos,
    resetVenueZones,
  } = useBaithak();

  const { venue } = activeWedding;
  const configuredSeats = venue.tables.reduce((acc, t) => acc + t.capacity, 0);

  // Interactive Zone Painter State
  const [activeTool, setActiveTool] = useState<PainterTool>('warm');
  const [isPainting, setIsPainting] = useState(false);
  const [relocatingTableId, setRelocatingTableId] = useState<string | null>(null);
  const [stepFreeFilterOnly, setStepFreeFilterOnly] = useState(false);

  useEffect(() => {
    const stopPainting = () => setIsPainting(false);
    window.addEventListener('pointerup', stopPainting);
    return () => window.removeEventListener('pointerup', stopPainting);
  }, []);

  useEffect(() => {
    setRelocatingTableId(null);
    setIsPainting(false);
    setEditingVenue(false);
    setAreaModalOpen(false);
    setTableModalOpen(false);
  }, [activeWedding.id]);

  // Resolve each table's grid position cleanly (shared with BaithakContext paintZoneCell)
  const tablePositionMap = useMemo(
    () => resolveTableGridPositions(venue.tables),
    [venue.tables]
  );

  // Live Zone Counts
  const zoneStats = useMemo(() => {
    const grid = venue.zoneGrid ?? {};
    let warmCells = 0;
    let draughtyCells = 0;
    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const z = grid[`${r}-${c}`] ?? 'neutral';
        if (z === 'warm') warmCells++;
        else if (z === 'draughty') draughtyCells++;
      }
    }
    const neutralCells = GRID_ROWS * GRID_COLS - warmCells - draughtyCells;

    const warmTables = venue.tables.filter((t) => (t.thermalZone ?? 'neutral') === 'warm').length;
    const draughtyTables = venue.tables.filter(
      (t) => (t.thermalZone ?? 'neutral') === 'draughty'
    ).length;
    const neutralTables = venue.tables.length - warmTables - draughtyTables;
    const stepFreeTables = venue.tables.filter((t) => t.stepFree).length;

    return {
      warmCells,
      neutralCells,
      draughtyCells,
      warmTables,
      neutralTables,
      draughtyTables,
      stepFreeTables,
    };
  }, [venue.zoneGrid, venue.tables]);

  // Venue Details Edit State
  const [editingVenue, setEditingVenue] = useState(false);
  const [venueName, setVenueName] = useState(venue.name);
  const [venueLocation, setVenueLocation] = useState(venue.location);
  const [venueCapacity, setVenueCapacity] = useState(String(venue.totalCapacity));
  const [venueCeremonyType, setVenueCeremonyType] = useState(venue.ceremonyType);
  const [venueNotes, setVenueNotes] = useState(venue.notes);
  const [venueFormError, setVenueFormError] = useState('');

  // Area Modal State
  const [areaModalOpen, setAreaModalOpen] = useState(false);
  const [editingAreaId, setEditingAreaId] = useState<string | null>(null);
  const [areaName, setAreaName] = useState('');
  const [areaDesc, setAreaDesc] = useState('');
  const [areaMaxCap, setAreaMaxCap] = useState('24');
  const [areaStepFree, setAreaStepFree] = useState(true);
  const [areaAmbience, setAreaAmbience] = useState<SeatingArea['ambience']>('Open Courtyard');
  const [areaFormError, setAreaFormError] = useState('');

  // Table Modal State
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [editingTableId, setEditingTableId] = useState<string | null>(null);
  const [tableName, setTableName] = useState('');
  const [tableAreaId, setTableAreaId] = useState(venue.areas[0]?.id ?? '');
  const [tableCapacity, setTableCapacity] = useState('8');
  const [tableShape, setTableShape] = useState<TableShape>('round');
  const [tableProximity, setTableProximity] = useState<ZoneProximity>('Central Courtyard');
  const [tableStepFree, setTableStepFree] = useState(true);
  const [tableVip, setTableVip] = useState(false);
  const [tableThermalZone, setTableThermalZone] = useState<ThermalZone>('neutral');
  const [tableFormError, setTableFormError] = useState('');

  const openVenueEdit = () => {
    setVenueName(venue.name);
    setVenueLocation(venue.location);
    setVenueCapacity(String(venue.totalCapacity));
    setVenueCeremonyType(venue.ceremonyType);
    setVenueNotes(venue.notes);
    setVenueFormError('');
    setEditingVenue(true);
  };

  const handleSaveVenue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!venueName.trim()) {
      setVenueFormError('Venue name is required.');
      return;
    }
    const cap = Number(venueCapacity);
    if (!Number.isFinite(cap) || cap < 1) {
      setVenueFormError('Total capacity must be at least 1 seat.');
      return;
    }
    updateVenueDetails({
      name: venueName.trim(),
      location: venueLocation.trim() || venue.location,
      totalCapacity: Math.round(cap),
      ceremonyType: venueCeremonyType.trim() || venue.ceremonyType,
      notes: venueNotes.trim(),
    });
    setEditingVenue(false);
  };

  const openAddArea = () => {
    setEditingAreaId(null);
    setAreaName('');
    setAreaDesc('');
    setAreaMaxCap('24');
    setAreaStepFree(true);
    setAreaAmbience('Open Courtyard');
    setAreaFormError('');
    setAreaModalOpen(true);
  };

  const openEditArea = (area: SeatingArea) => {
    setEditingAreaId(area.id);
    setAreaName(area.name);
    setAreaDesc(area.description);
    setAreaMaxCap(String(area.maxCapacity));
    setAreaStepFree(area.isStepFree);
    setAreaAmbience(area.ambience);
    setAreaFormError('');
    setAreaModalOpen(true);
  };

  const handleSaveArea = (e: React.FormEvent) => {
    e.preventDefault();
    if (!areaName.trim()) {
      setAreaFormError('Seating area name is required.');
      return;
    }
    const maxCap = Number(areaMaxCap);
    if (!Number.isFinite(maxCap) || maxCap < 2) {
      setAreaFormError('Area capacity must be at least 2 seats.');
      return;
    }
    const payload: Omit<SeatingArea, 'id'> = {
      name: areaName.trim(),
      description: areaDesc.trim() || 'Dedicated seating zone.',
      maxCapacity: Math.round(maxCap),
      isStepFree: areaStepFree,
      ambience: areaAmbience,
    };
    if (editingAreaId) {
      updateArea(editingAreaId, payload);
    } else {
      addArea(payload);
    }
    setAreaModalOpen(false);
  };

  const openAddTable = (presetAreaId?: string) => {
    setEditingTableId(null);
    setTableName(`Table ${String(venue.tables.length + 1).padStart(2, '0')}`);
    setTableAreaId(presetAreaId ?? venue.areas[0]?.id ?? '');
    setTableCapacity('8');
    setTableShape('round');
    setTableProximity('Central Courtyard');
    setTableStepFree(true);
    setTableVip(false);
    setTableThermalZone('neutral');
    setTableFormError('');
    setTableModalOpen(true);
  };

  const openEditTable = (tbl: SeatingTable) => {
    setEditingTableId(tbl.id);
    setTableName(tbl.name);
    setTableAreaId(tbl.areaId);
    setTableCapacity(String(tbl.capacity));
    setTableShape(tbl.shape);
    setTableProximity(tbl.proximity);
    setTableStepFree(tbl.stepFree);
    setTableVip(tbl.vipReserved);
    setTableThermalZone(tbl.thermalZone ?? 'neutral');
    setTableFormError('');
    setTableModalOpen(true);
  };

  const handleSaveTable = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tableName.trim()) {
      setTableFormError('Table name is required.');
      return;
    }
    if (!tableAreaId) {
      setTableFormError('Please select a seating area for this table.');
      return;
    }
    const cap = Number(tableCapacity);
    if (!Number.isFinite(cap) || cap < 2 || cap > 24) {
      setTableFormError('Table seat capacity must be between 2 and 24.');
      return;
    }
    const payload: Omit<SeatingTable, 'id'> = {
      name: tableName.trim(),
      areaId: tableAreaId,
      capacity: Math.round(cap),
      shape: tableShape,
      proximity: tableProximity,
      stepFree: tableStepFree,
      vipReserved: tableVip,
      thermalZone: tableThermalZone,
    };
    if (editingTableId) {
      updateTable(editingTableId, payload);
    } else {
      addTable(payload);
    }
    setTableModalOpen(false);
  };

  const handleCellInteract = (row: number, col: number, occupant?: SeatingTable) => {
    const key = `${row}-${col}`;
    if (activeTool === 'relocate') {
      if (occupant) {
        setRelocatingTableId((prev) => (prev === occupant.id ? null : occupant.id));
      } else if (relocatingTableId) {
        moveTableGridPos(relocatingTableId, col, row);
        setRelocatingTableId(null);
      }
      return;
    }

    paintZoneCell(key, activeTool);
  };

  return (
    <div className="space-y-8">
      {/* Venue Hero Profile */}
      <section className="overflow-hidden rounded-xl border border-[#D9C5A5] bg-[#FFFDF8]">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-5 min-h-[220px]">
            <ImageWithFallback
              src={venue.heroImage}
              alt={venue.name}
              fallbackTitle={venue.name}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium text-[#B68A50]">
                    {venue.ceremonyType} · {venue.location}
                  </p>
                  <h1 className="font-editorial mt-1 text-3xl sm:text-4xl font-semibold text-[#302C27]">
                    {venue.name}
                  </h1>
                </div>
                <button
                  type="button"
                  onClick={openVenueEdit}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#D9C5A5] px-3.5 py-2 text-xs font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  <span>Edit Venue Info</span>
                </button>
              </div>
              <p className="mt-3 text-sm text-[#8D7B68] leading-relaxed">{venue.notes}</p>
            </div>

            <div className="mt-6 pt-5 border-t border-[#D9C5A5]/60 grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <p className="text-xs text-[#8D7B68]">Venue Capacity</p>
                <p className="mt-0.5 font-mono text-lg font-medium text-[#302C27] tabular-nums">
                  {venue.totalCapacity} seats
                </p>
              </div>
              <div>
                <p className="text-xs text-[#8D7B68]">Configured Seats</p>
                <p className="mt-0.5 font-mono text-lg font-medium text-[#302C27] tabular-nums">
                  {configuredSeats} seats
                </p>
              </div>
              <div>
                <p className="text-xs text-[#8D7B68]">Seating Areas</p>
                <p className="mt-0.5 font-mono text-lg font-medium text-[#302C27] tabular-nums">
                  {venue.areas.length} zones
                </p>
              </div>
              <div>
                <p className="text-xs text-[#8D7B68]">Step-Free Tables</p>
                <p className="mt-0.5 font-mono text-lg font-medium text-[#2E6B4E] tabular-nums">
                  {zoneStats.stepFreeTables} / {venue.tables.length}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Venue Floor & Thermal Zone Painter */}
      <section
        aria-label="Interactive Venue Zone Painter"
        className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-5 sm:p-7 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D9C5A5]/60 pb-4">
          <div>
            <h2 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#302C27]">
              Venue Zone & Accessibility Painter
            </h2>
            <p className="mt-1 text-sm text-[#8D7B68]">
              Select a climate brush and click or drag across the floorplan to paint{' '}
              <strong className="font-medium text-[#302C27]">Warm</strong>,{' '}
              <strong className="font-medium text-[#302C27]">Neutral</strong>, or{' '}
              <strong className="font-medium text-[#302C27]">Draughty</strong> microclimate zones,
              or relocate tables across the courtyard grid.
            </p>
          </div>

          <button
            type="button"
            onClick={resetVenueZones}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2 text-xs font-medium text-[#302C27] transition-colors hover:bg-[#F7F3EA] whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5 text-[#8D7B68]" />
            <span>Reset Zones</span>
          </button>
        </div>

        {/* Brush & Mode Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Zone painter tools">
            <button
              type="button"
              onClick={() => {
                setActiveTool('warm');
                setRelocatingTableId(null);
              }}
              aria-pressed={activeTool === 'warm'}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTool === 'warm'
                  ? 'border-[#B68A50] bg-[#F5E6C8] text-[#302C27]'
                  : 'border-[#D9C5A5] bg-[#FFFDF8] text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]'
              }`}
            >
              <Flame className="h-3.5 w-3.5 text-[#B68A50]" />
              <span>Warm ({zoneStats.warmCells})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTool('neutral');
                setRelocatingTableId(null);
              }}
              aria-pressed={activeTool === 'neutral'}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTool === 'neutral'
                  ? 'border-[#8D7B68] bg-[#EFE8DA] text-[#302C27]'
                  : 'border-[#D9C5A5] bg-[#FFFDF8] text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]'
              }`}
            >
              <Layers className="h-3.5 w-3.5 text-[#8D7B68]" />
              <span>Neutral ({zoneStats.neutralCells})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTool('draughty');
                setRelocatingTableId(null);
              }}
              aria-pressed={activeTool === 'draughty'}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTool === 'draughty'
                  ? 'border-[#54756B] bg-[#DDE7E3] text-[#302C27]'
                  : 'border-[#D9C5A5] bg-[#FFFDF8] text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]'
              }`}
            >
              <Wind className="h-3.5 w-3.5 text-[#35463D]" />
              <span>Draughty ({zoneStats.draughtyCells})</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveTool('relocate');
                setRelocatingTableId(null);
              }}
              aria-pressed={activeTool === 'relocate'}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                activeTool === 'relocate'
                  ? 'border-[#35463D] bg-[#35463D] text-[#FFFDF8]'
                  : 'border-[#D9C5A5] bg-[#FFFDF8] text-[#302C27] hover:bg-[#F7F3EA]'
              }`}
            >
              <Move className="h-3.5 w-3.5" />
              <span>Reposition Tables</span>
            </button>
          </div>

          <label className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#D9C5A5]/80 bg-[#F7F3EA]/55 px-3 py-1.5 text-xs font-medium text-[#302C27] cursor-pointer">
            <input
              type="checkbox"
              checked={stepFreeFilterOnly}
              onChange={(e) => setStepFreeFilterOnly(e.target.checked)}
              className="h-4 w-4 accent-[#2E6B4E]"
            />
            <Accessibility className="h-3.5 w-3.5 text-[#2E6B4E]" />
            <span>Highlight Step-Free Tables</span>
          </label>
        </div>

        {/* Reposition status banner */}
        {activeTool === 'relocate' && (
          <div className="rounded-lg border border-[#35463D]/30 bg-[#35463D]/6 px-4 py-2.5 text-xs text-[#302C27]">
            {relocatingTableId ? (
              <span>
                Selected{' '}
                <strong>
                  {venue.tables.find((t) => t.id === relocatingTableId)?.name ?? 'table'}
                </strong>{' '}
                — click any empty floor tile to place it there.
              </span>
            ) : (
              <span>
                Reposition mode active: click any table tile on the grid below, then click an open
                floor tile to move it.
              </span>
            )}
          </div>
        )}

        {/* 8x5 Floorplan Grid */}
        <p className="text-[11px] text-[#8D7B68] sm:hidden">
          Swipe horizontally to view all 8 courtyard columns; tap tiles to paint or place tables.
        </p>
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[640px]">
            {/* Mandap Stage Orientation Header */}
            <div className="mb-2 flex items-center justify-between text-[11px] font-medium text-[#8D7B68] px-1">
              <span>North · Mandap & Sitar Stage Front</span>
              <span className="tabular-nums">8 × 5 Architectural Floor Grid</span>
            </div>

            <div
              className="grid grid-cols-8 gap-2 rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] p-3 select-none"
              onPointerLeave={() => setIsPainting(false)}
            >
              {Array.from({ length: GRID_ROWS }).map((_, row) =>
                Array.from({ length: GRID_COLS }).map((__, col) => {
                  const key = `${row}-${col}`;
                  const cellZone: ThermalZone = venue.zoneGrid?.[key] ?? 'neutral';
                  const occupant = tablePositionMap.get(key);
                  const effectiveZone: ThermalZone = occupant?.thermalZone ?? cellZone;
                  const meta = ZONE_META[effectiveZone];
                  const isRelocatingSource = occupant && relocatingTableId === occupant.id;
                  const dimNonStepFree =
                    stepFreeFilterOnly && occupant && !occupant.stepFree;

                  return (
                    <button
                      key={key}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        if (activeTool !== 'relocate') {
                          setIsPainting(true);
                        }
                        handleCellInteract(row, col, occupant);
                      }}
                      onPointerEnter={() => {
                        if (isPainting && activeTool !== 'relocate') {
                          paintZoneCell(key, activeTool);
                        }
                      }}
                      title={
                        occupant
                          ? `${occupant.name} (${occupant.capacity} seats · ${meta.label} · ${
                              occupant.stepFree ? 'Step-Free' : 'Heritage Steps'
                            })`
                          : `Row ${row + 1}, Col ${col + 1} · ${meta.label}`
                      }
                      className={`relative touch-manipulation flex min-h-[76px] flex-col justify-between rounded-lg border p-2 text-left transition-all duration-150 focus-visible:outline-2 focus-visible:outline-[#B68A50] ${
                        meta.cellBg
                      } ${
                        isRelocatingSource
                          ? 'ring-2 ring-[#35463D] border-[#35463D]'
                          : occupant?.stepFree
                          ? 'border-[#2E6B4E]/75 ring-1 ring-[#2E6B4E]/25'
                          : meta.cellBorder
                      } ${dimNonStepFree ? 'opacity-40' : 'opacity-100'}`}
                    >
                      <div className="flex items-center justify-between gap-1 w-full">
                        <span className={`h-2 w-2 rounded-full ${meta.dotColor} shrink-0`} />
                        {occupant ? (
                          occupant.stepFree ? (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-[#2E6B4E]"
                              title="Step-free accessible table"
                            >
                              <Accessibility className="h-3 w-3" />
                            </span>
                          ) : (
                            <span className="text-[10px] text-[#8D7B68]">Steps</span>
                          )
                        ) : (
                          <span className="font-mono text-[10px] text-[#8D7B68]/60 tabular-nums">
                            {row + 1},{col + 1}
                          </span>
                        )}
                      </div>

                      {occupant ? (
                        <div className="mt-1">
                          <p className="text-[11px] font-semibold text-[#302C27] leading-tight truncate">
                            {occupant.name.replace(/^Table \d+\s*·\s*/i, '')}
                          </p>
                          <p className="mt-0.5 font-mono text-[10px] text-[#8D7B68] tabular-nums">
                            {occupant.capacity} seats
                            {occupant.vipReserved ? ' · VIP' : ''}
                          </p>
                        </div>
                      ) : (
                        <span className={`text-[10px] font-medium ${meta.badgeText}`}>
                          {effectiveZone === 'warm'
                            ? 'Warm'
                            : effectiveZone === 'draughty'
                            ? 'Draught'
                            : ''}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Legend & Zone Distribution */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[#D9C5A5]/60 pt-4 text-xs">
          <div className="flex flex-wrap items-center gap-5">
            {(['warm', 'neutral', 'draughty'] as ThermalZone[]).map((z) => {
              const m = ZONE_META[z];
              const tblCount =
                z === 'warm'
                  ? zoneStats.warmTables
                  : z === 'draughty'
                  ? zoneStats.draughtyTables
                  : zoneStats.neutralTables;
              return (
                <div key={z} className="flex items-center gap-2">
                  <span
                    className={`h-4 w-4 rounded border ${m.cellBg.split(' ')[0]} ${m.cellBorder}`}
                  />
                  <div>
                    <span className="font-medium text-[#302C27]">{m.label}</span>
                    <span className="text-[#8D7B68] ml-1.5 tabular-nums">
                      ({tblCount} tables)
                    </span>
                  </div>
                </div>
              );
            })}

            <div className="flex items-center gap-1.5 text-[#2E6B4E] font-medium">
              <Accessibility className="h-3.5 w-3.5" />
              <span>Step-Free Accessible ({zoneStats.stepFreeTables})</span>
            </div>
          </div>

          <p className="text-[11px] text-[#8D7B68]">
            Zone comfort informs elder seating recommendations in the Seating Solver.
          </p>
        </div>
      </section>

      {/* Seating Areas & Tables Management */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-editorial text-2xl sm:text-3xl font-semibold text-[#302C27]">
              Seating Areas & Banquet Tables
            </h2>
            <p className="text-sm text-[#8D7B68]">
              Define architectural zones, step-free accessibility, thermal comfort, and table
              capacities.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={openAddArea}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA] whitespace-nowrap"
            >
              <MapPin className="h-4 w-4 text-[#B68A50]" />
              <span>Add Area</span>
            </button>
            <button
              type="button"
              onClick={() => openAddTable()}
              disabled={venue.areas.length === 0}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#35463D] px-4 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830] disabled:opacity-50 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>Add Table</span>
            </button>
          </div>
        </div>

        {venue.areas.length === 0 ? (
          <EmptyState
            icon={MapPin}
            title="No Seating Areas Defined Yet"
            description="Begin by creating a courtyard, pavilion, or dining hall area to organize your banquet tables."
            actionLabel="Create First Seating Area"
            onAction={openAddArea}
          />
        ) : (
          <div className="space-y-6">
            {venue.areas.map((area) => {
              const areaTables = venue.tables.filter((t) => t.areaId === area.id);
              const areaTableSeats = areaTables.reduce((acc, t) => acc + t.capacity, 0);

              return (
                <div
                  key={area.id}
                  className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] overflow-hidden"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#D9C5A5]/60 px-5 sm:px-6 py-5 bg-[#F7F3EA]/45">
                    <div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="font-editorial text-2xl font-semibold text-[#302C27]">
                          {area.name}
                        </h3>
                        <span className="text-xs text-[#8D7B68]">
                          {area.ambience} ·{' '}
                          <span className={area.isStepFree ? 'text-[#2E6B4E] font-medium' : ''}>
                            {area.isStepFree ? 'Step-Free Zone' : 'Has Heritage Steps'}
                          </span>{' '}
                          ·{' '}
                          <span className="font-mono tabular-nums">
                            {areaTableSeats} / {area.maxCapacity} seats
                          </span>
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#8D7B68] max-w-2xl">{area.description}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openAddTable(area.id)}
                        className="rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-1.5 text-xs font-medium text-[#35463D] hover:bg-[#F7F3EA]"
                      >
                        + Table
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditArea(area)}
                        aria-label={`Edit ${area.name}`}
                        className="rounded-lg p-2 text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteArea(area.id)}
                        aria-label={`Delete ${area.name}`}
                        className="rounded-lg p-2 text-[#8D7B68] hover:bg-[#A93B32]/10 hover:text-[#A93B32]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {areaTables.length === 0 ? (
                    <div className="px-6 py-8 text-center text-sm text-[#8D7B68]">
                      No tables placed in {area.name} yet.{' '}
                      <button
                        type="button"
                        onClick={() => openAddTable(area.id)}
                        className="font-medium text-[#B68A50] underline underline-offset-4"
                      >
                        Add a table
                      </button>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-[#D9C5A5]/60 text-xs font-medium text-[#8D7B68]">
                            <th className="py-3 pl-6 pr-4">Table Name</th>
                            <th className="py-3 px-4">Shape & Proximity</th>
                            <th className="py-3 px-4">Comfort Zone</th>
                            <th className="py-3 px-4">Accessibility</th>
                            <th className="py-3 px-4 text-right">Assigned / Capacity</th>
                            <th className="py-3 pl-4 pr-6 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#D9C5A5]/45 text-sm">
                          {areaTables.map((tbl) => {
                            const seatedCount = evaluation.activeGuests.filter(
                              (g) => g.assignedTableId === tbl.id
                            ).length;
                            const z = tbl.thermalZone ?? 'neutral';

                            return (
                              <tr key={tbl.id} className="hover:bg-[#F7F3EA]/40 transition-colors">
                                <td className="py-3.5 pl-6 pr-4 font-medium text-[#302C27]">
                                  {tbl.name}
                                  {tbl.vipReserved && (
                                    <span className="ml-2 text-xs font-normal text-[#B68A50]">
                                      · Host / VIP
                                    </span>
                                  )}
                                </td>
                                <td className="py-3.5 px-4 text-xs text-[#8D7B68] capitalize">
                                  {tbl.shape} · {tbl.proximity}
                                </td>
                                <td className="py-3.5 px-4">
                                  <select
                                    aria-label={`Thermal comfort zone for ${tbl.name}`}
                                    value={z}
                                    onChange={(e) =>
                                      paintTableZone(tbl.id, e.target.value as ThermalZone)
                                    }
                                    className="rounded-md border border-[#D9C5A5] bg-[#FFFDF8] px-2 py-1 text-xs font-medium text-[#302C27] focus:border-[#B68A50] focus:outline-none"
                                  >
                                    <option value="warm">Warm</option>
                                    <option value="neutral">Neutral</option>
                                    <option value="draughty">Draughty</option>
                                  </select>
                                </td>
                                <td className="py-3.5 px-4 text-xs">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateTable(tbl.id, { stepFree: !tbl.stepFree })
                                    }
                                    title="Toggle step-free accessibility"
                                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 transition-colors ${
                                      tbl.stepFree
                                        ? 'bg-[#2E6B4E]/10 text-[#2E6B4E] font-medium hover:bg-[#2E6B4E]/18'
                                        : 'bg-[#F7F3EA] text-[#8D7B68] hover:text-[#302C27]'
                                    }`}
                                  >
                                    <Accessibility className="h-3.5 w-3.5" />
                                    <span>{tbl.stepFree ? 'Step-Free' : 'Heritage Steps'}</span>
                                  </button>
                                </td>
                                <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-[#302C27]">
                                  <span
                                    className={
                                      seatedCount > tbl.capacity
                                        ? 'font-semibold text-[#A93B32]'
                                        : ''
                                    }
                                  >
                                    {seatedCount}
                                  </span>{' '}
                                  / {tbl.capacity}
                                </td>
                                <td className="py-3.5 pl-4 pr-6 text-right">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => openEditTable(tbl)}
                                      aria-label={`Edit ${tbl.name}`}
                                      className="rounded p-1.5 text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27]"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => deleteTable(tbl.id)}
                                      aria-label={`Delete ${tbl.name}`}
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
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Venue Details Modal */}
      <Modal
        isOpen={editingVenue}
        onClose={() => setEditingVenue(false)}
        title="Edit Venue Details"
        subtitle="Update architectural layout metadata and maximum venue capacity."
      >
        <form onSubmit={handleSaveVenue} className="space-y-4">
          {venueFormError && (
            <p className="rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
              {venueFormError}
            </p>
          )}
          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">Venue Name *</label>
            <input
              type="text"
              value={venueName}
              onChange={(e) => setVenueName(e.target.value)}
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Location</label>
              <input
                type="text"
                value={venueLocation}
                onChange={(e) => setVenueLocation(e.target.value)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Total Capacity
              </label>
              <input
                type="number"
                min={1}
                value={venueCapacity}
                onChange={(e) => setVenueCapacity(e.target.value)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">
              Setting / Ceremony Format
            </label>
            <input
              type="text"
              value={venueCeremonyType}
              onChange={(e) => setVenueCeremonyType(e.target.value)}
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">
              Accessibility & Acoustics Notes
            </label>
            <textarea
              rows={3}
              value={venueNotes}
              onChange={(e) => setVenueNotes(e.target.value)}
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            />
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setEditingVenue(false)}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#35463D] px-5 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              Save Venue
            </button>
          </div>
        </form>
      </Modal>

      {/* Area Modal */}
      <Modal
        isOpen={areaModalOpen}
        onClose={() => setAreaModalOpen(false)}
        title={editingAreaId ? 'Edit Seating Area' : 'Add Seating Area'}
        subtitle="Group tables within a courtyard, pavilion, or dining hall zone."
      >
        <form onSubmit={handleSaveArea} className="space-y-4">
          {areaFormError && (
            <p className="rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
              {areaFormError}
            </p>
          )}
          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">Area Name *</label>
            <input
              type="text"
              value={areaName}
              onChange={(e) => setAreaName(e.target.value)}
              placeholder="e.g., Lotus Courtyard"
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Ambience</label>
              <select
                value={areaAmbience}
                onChange={(e) => setAreaAmbience(e.target.value as SeatingArea['ambience'])}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="Open Courtyard">Open Courtyard</option>
                <option value="Covered Pavilion">Covered Pavilion</option>
                <option value="Heritage Hall">Heritage Hall</option>
                <option value="Garden Lawn">Garden Lawn</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Max Seat Capacity
              </label>
              <input
                type="number"
                min={2}
                value={areaMaxCap}
                onChange={(e) => setAreaMaxCap(e.target.value)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">Description</label>
            <textarea
              rows={2}
              value={areaDesc}
              onChange={(e) => setAreaDesc(e.target.value)}
              placeholder="Sightlines, shade, or acoustic qualities..."
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
            />
          </div>
          <label className="flex items-center gap-2.5 text-sm text-[#302C27] cursor-pointer">
            <input
              type="checkbox"
              checked={areaStepFree}
              onChange={(e) => setAreaStepFree(e.target.checked)}
              className="h-4 w-4 accent-[#35463D]"
            />
            <span>Step-free wheelchair accessible pathways</span>
          </label>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setAreaModalOpen(false)}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#35463D] px-5 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              {editingAreaId ? 'Save Area' : 'Add Area'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Table Modal */}
      <Modal
        isOpen={tableModalOpen}
        onClose={() => setTableModalOpen(false)}
        title={editingTableId ? 'Configure Table' : 'Add Banquet Table'}
        subtitle="Specify seating capacity, layout shape, thermal zone, and proximity to the mandap."
      >
        <form onSubmit={handleSaveTable} className="space-y-4">
          {tableFormError && (
            <p className="rounded-lg border border-[#A93B32]/30 bg-[#A93B32]/8 px-3 py-2 text-xs text-[#A93B32]">
              {tableFormError}
            </p>
          )}
          <div>
            <label className="block text-xs font-medium text-[#302C27] mb-1.5">Table Name *</label>
            <input
              type="text"
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              placeholder="e.g., Table 09 · Jasmine"
              className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              required
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Seating Area *
              </label>
              <select
                value={tableAreaId}
                onChange={(e) => setTableAreaId(e.target.value)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                {venue.areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Seat Capacity
              </label>
              <input
                type="number"
                min={2}
                max={24}
                value={tableCapacity}
                onChange={(e) => setTableCapacity(e.target.value)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">Shape</label>
              <select
                value={tableShape}
                onChange={(e) => setTableShape(e.target.value as TableShape)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="round">Round Banquet</option>
                <option value="rectangular">Rectangular Estate</option>
                <option value="royal">Royal Head Table</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Zone Proximity
              </label>
              <select
                value={tableProximity}
                onChange={(e) => setTableProximity(e.target.value as ZoneProximity)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="Near Stage">Near Stage</option>
                <option value="Central Courtyard">Central Courtyard</option>
                <option value="Quiet Pavilion">Quiet Pavilion</option>
                <option value="Terrace Edge">Terrace Edge</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#302C27] mb-1.5">
                Thermal Comfort
              </label>
              <select
                value={tableThermalZone}
                onChange={(e) => setTableThermalZone(e.target.value as ThermalZone)}
                className="w-full rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-3 py-2.5 text-sm text-[#302C27] focus:border-[#B68A50] focus:outline-none"
              >
                <option value="warm">Warm</option>
                <option value="neutral">Neutral</option>
                <option value="draughty">Draughty</option>
              </select>
            </div>
          </div>
          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2.5 text-sm text-[#302C27] cursor-pointer">
              <input
                type="checkbox"
                checked={tableStepFree}
                onChange={(e) => setTableStepFree(e.target.checked)}
                className="h-4 w-4 accent-[#35463D]"
              />
              <span>Step-free wheelchair accessible table</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm text-[#302C27] cursor-pointer">
              <input
                type="checkbox"
                checked={tableVip}
                onChange={(e) => setTableVip(e.target.checked)}
                className="h-4 w-4 accent-[#B68A50]"
              />
              <span>Reserve as Host / VIP family table</span>
            </label>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setTableModalOpen(false)}
              className="rounded-lg border border-[#D9C5A5] px-4 py-2 text-sm font-medium text-[#302C27] hover:bg-[#F7F3EA]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-[#35463D] px-5 py-2 text-sm font-medium text-[#FFFDF8] hover:bg-[#2A3830]"
            >
              {editingTableId ? 'Save Table' : 'Add Table'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
