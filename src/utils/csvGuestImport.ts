import {
  AccessibilityNeed,
  DietaryRequirement,
  Guest,
  GuestCategory,
  RSVPStatus,
  SeatingPreference,
  SeatingTable,
} from '../types/baithak';

export type CsvRowStatus = 'valid' | 'duplicate' | 'invalid';

export interface ParsedCsvGuestRow {
  rowNumber: number;
  rawName: string;
  status: CsvRowStatus;
  errors: string[];
  duplicateReason?: string;
  guestPayload?: Omit<Guest, 'id'>;
  assignedTableLabel?: string;
}

export interface CsvImportPreview {
  fileName: string;
  headers: string[];
  totalRows: number;
  validRows: ParsedCsvGuestRow[];
  duplicateRows: ParsedCsvGuestRow[];
  invalidRows: ParsedCsvGuestRow[];
  rows: ParsedCsvGuestRow[];
  fatalError?: string;
}

const VALID_CATEGORIES: GuestCategory[] = [
  'Bride Family',
  'Groom Family',
  'Close Friends',
  'Elders & Dignitaries',
  'Extended Relatives',
];

const VALID_RSVP: RSVPStatus[] = ['Confirmed', 'Pending', 'Declined'];

const VALID_AGE_GROUPS: Guest['ageGroup'][] = ['Elder (65+)', 'Adult', 'Young Adult', 'Child'];

const VALID_DIETARY: DietaryRequirement[] = [
  'None',
  'Vegetarian',
  'Jain (No Root/Onion/Garlic)',
  'Vegan',
  'Gluten-Free',
  'Nut Allergy',
  'Diabetic-Friendly',
];

const VALID_ACCESSIBILITY: AccessibilityNeed[] = [
  'None',
  'Wheelchair Access',
  'Step-Free Seating',
  'Hearing Assistance (Near Stage)',
  'Quiet Corner (Low Sound)',
];

const VALID_PREFERENCES: SeatingPreference[] = [
  'No Preference',
  'Near Mandap / Stage',
  'Quiet Courtyard Zone',
  'Near Family Elders',
  'Aisle Access',
];

/**
 * RFC-4180 aware CSV parser supporting quoted fields, escaped quotes, and CRLF/LF.
 */
export function parseCsvMatrix(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentCell.trim());
      if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((c) => c.length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function matchExactOrPrefix<T extends string>(
  raw: string,
  allowed: readonly T[],
  fallback?: T
): { value?: T; matched: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return fallback ? { value: fallback, matched: true } : { matched: false };
  }
  const lower = trimmed.toLowerCase();
  const exact = allowed.find((item) => item.toLowerCase() === lower);
  if (exact) return { value: exact, matched: true };

  if (allowed === (VALID_DIETARY as readonly string[])) {
    if (lower === 'veg') return { value: 'Vegetarian' as T, matched: true };
    if (lower === 'jain') return { value: 'Jain (No Root/Onion/Garlic)' as T, matched: true };
    if (lower === 'standard' || lower === 'standard menu') {
      return { value: 'None' as T, matched: true };
    }
  }
  if (allowed === (VALID_ACCESSIBILITY as readonly string[])) {
    if (lower === 'wheelchair') return { value: 'Wheelchair Access' as T, matched: true };
    if (lower === 'step-free' || lower === 'step free') {
      return { value: 'Step-Free Seating' as T, matched: true };
    }
    if (lower === 'hearing' || lower === 'hearing assistance') {
      return { value: 'Hearing Assistance (Near Stage)' as T, matched: true };
    }
    if (lower === 'quiet' || lower === 'quiet corner') {
      return { value: 'Quiet Corner (Low Sound)' as T, matched: true };
    }
  }
  if (allowed === (VALID_AGE_GROUPS as readonly string[])) {
    if (lower === 'elder' || lower === 'senior' || lower === '65+') {
      return { value: 'Elder (65+)' as T, matched: true };
    }
  }
  if (allowed === (VALID_PREFERENCES as readonly string[])) {
    if (lower === 'near stage' || lower === 'near mandap') {
      return { value: 'Near Mandap / Stage' as T, matched: true };
    }
  }

  return { matched: false };
}

function normalizeWeddingSide(raw: string, category?: GuestCategory): string | undefined {
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'bride' || cleaned === 'bride side' || cleaned === 'bride family') {
    return 'Bride';
  }
  if (cleaned === 'groom' || cleaned === 'groom side' || cleaned === 'groom family') {
    return 'Groom';
  }
  if (cleaned === 'both' || cleaned === 'mutual' || cleaned === 'shared') {
    return 'Both';
  }
  if (raw.trim()) return raw.trim();
  if (category === 'Bride Family') return 'Bride';
  if (category === 'Groom Family') return 'Groom';
  return undefined;
}

function parseBoolFlag(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === 'yes' || v === '1';
}

function normalizeGuestKey(fullName: string, familyGroup: string): string {
  return `${fullName.trim().toLowerCase()}::${familyGroup.trim().toLowerCase()}`;
}

function normalizeNameOnlyKey(fullName: string): string {
  return fullName.trim().toLowerCase();
}

export function validateAndPreviewGuestCsv(
  csvText: string,
  fileName: string,
  existingGuests: Guest[],
  venueTables: SeatingTable[]
): CsvImportPreview {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    return {
      fileName,
      headers: matrix[0] ?? [],
      totalRows: 0,
      validRows: [],
      duplicateRows: [],
      invalidRows: [],
      rows: [],
      fatalError:
        matrix.length === 0
          ? 'The uploaded CSV file appears empty.'
          : 'CSV must include a header row and at least one guest row.',
    };
  }

  const headers = matrix[0];
  const headerMap = new Map<string, number>();
  headers.forEach((h, idx) => {
    headerMap.set(normalizeHeader(h), idx);
  });

  const findCol = (aliases: string[]): number => {
    for (const alias of aliases) {
      const found = headerMap.get(normalizeHeader(alias));
      if (found !== undefined) return found;
    }
    return -1;
  };

  const colName = findCol(['Full Name', 'Name', 'Guest Name', 'Guest']);
  const colTitle = findCol(['Relation / Role', 'Relation', 'Role', 'Title', 'Honorific']);
  const colCategory = findCol(['Category', 'Group Category', 'Side']);
  const colSide = findCol(['Wedding Side', 'WeddingSide', 'Side']);
  const colFamily = findCol(['Family Group', 'Household', 'Family', 'Family / Social Group']);
  const colAge = findCol(['Age Group', 'Age', 'Cohort']);
  const colRsvp = findCol(['RSVP', 'RSVP Status', 'Status']);
  const colDietary = findCol(['Dietary', 'Dietary Requirement', 'Diet', 'Menu']);
  const colAccess = findCol(['Accessibility', 'Accessibility Need', 'Mobility']);
  const colPref = findCol(['Preference', 'Seating Preference']);
  const colCold = findCol(['Cold Sensitive', 'ColdSensitive']);
  const colVip = findCol(['VIP', 'Is VIP']);
  const colTable = findCol(['Assigned Table', 'Table']);
  const colNotes = findCol(['Notes', 'Planner Notes']);

  if (colName === -1) {
    return {
      fileName,
      headers,
      totalRows: matrix.length - 1,
      validRows: [],
      duplicateRows: [],
      invalidRows: [],
      rows: [],
      fatalError:
        'Missing required "Full Name" (or "Name" / "Guest Name") column in CSV header.',
    };
  }

  const existingExact = new Set(
    existingGuests.map((g) => normalizeGuestKey(g.fullName, g.familyGroup))
  );
  const existingNames = new Set(existingGuests.map((g) => normalizeNameOnlyKey(g.fullName)));
  const seenInCsvExact = new Set<string>();
  const seenInCsvNames = new Set<string>();

  const tableByName = new Map(venueTables.map((t) => [t.name.trim().toLowerCase(), t]));
  const rows: ParsedCsvGuestRow[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const cells = matrix[r];
    const rowNumber = r + 1;
    const get = (idx: number) => (idx >= 0 && idx < cells.length ? cells[idx].trim() : '');

    const rawName = get(colName);
    const rawTitle = get(colTitle);
    const rawCategory = get(colCategory);
    const rawSide = colSide !== colCategory ? get(colSide) : get(colSide);
    const rawFamily = get(colFamily);
    const rawAge = get(colAge);
    const rawRsvp = get(colRsvp);
    const rawDietary = get(colDietary);
    const rawAccess = get(colAccess);
    const rawPref = get(colPref);
    const rawCold = get(colCold);
    const rawVip = get(colVip);
    const rawTable = get(colTable);
    const rawNotes = get(colNotes);

    const errors: string[] = [];

    if (!rawName) {
      errors.push('Missing required Full Name.');
    }

    const categoryMatch = matchExactOrPrefix(rawCategory, VALID_CATEGORIES);
    if (!rawCategory) {
      errors.push('Missing required Category (e.g., Bride Family, Groom Family, Close Friends).');
    } else if (!categoryMatch.matched) {
      errors.push(
        `Invalid Category "${rawCategory}". Expected: ${VALID_CATEGORIES.join(', ')}.`
      );
    }

    const rsvpMatch = matchExactOrPrefix(rawRsvp, VALID_RSVP, 'Confirmed');
    if (rawRsvp && !rsvpMatch.matched) {
      errors.push(`Invalid RSVP "${rawRsvp}". Expected: Confirmed, Pending, or Declined.`);
    }

    const ageMatch = matchExactOrPrefix(rawAge, VALID_AGE_GROUPS, 'Adult');
    if (rawAge && !ageMatch.matched) {
      errors.push(`Invalid Age Group "${rawAge}". Expected: Elder (65+), Adult, Young Adult, or Child.`);
    }

    const dietaryMatch = matchExactOrPrefix(rawDietary, VALID_DIETARY, 'Vegetarian');
    if (rawDietary && !dietaryMatch.matched) {
      errors.push(`Unrecognized Dietary value "${rawDietary}".`);
    }

    const accessMatch = matchExactOrPrefix(rawAccess, VALID_ACCESSIBILITY, 'None');
    if (rawAccess && !accessMatch.matched) {
      errors.push(`Unrecognized Accessibility value "${rawAccess}".`);
    }

    const prefMatch = matchExactOrPrefix(rawPref, VALID_PREFERENCES, 'No Preference');
    if (rawPref && !prefMatch.matched) {
      errors.push(`Unrecognized Seating Preference "${rawPref}".`);
    }

    let matchedTable: SeatingTable | undefined;
    if (rawTable && rawTable.toLowerCase() !== 'unassigned') {
      matchedTable =
        tableByName.get(rawTable.toLowerCase()) ??
        venueTables.find((t) => t.name.toLowerCase().includes(rawTable.toLowerCase()));
      if (!matchedTable) {
        errors.push(`Assigned Table "${rawTable}" does not match any table in this venue.`);
      }
    }

    const resolvedFamily = rawFamily || 'Individual Guest';
    const resolvedRsvp = rsvpMatch.value ?? 'Confirmed';

    if (errors.length > 0) {
      rows.push({
        rowNumber,
        rawName: rawName || `(Row ${rowNumber})`,
        status: 'invalid',
        errors,
      });
      continue;
    }

    const resolvedSide = normalizeWeddingSide(
      colSide !== colCategory ? rawSide : '',
      categoryMatch.value
    );

    const guestPayload: Omit<Guest, 'id'> = {
      fullName: rawName,
      title: rawTitle || undefined,
      category: categoryMatch.value!,
      familyGroup: resolvedFamily,
      weddingSide: resolvedSide,
      ageGroup: ageMatch.value ?? 'Adult',
      coldSensitive: rawCold ? parseBoolFlag(rawCold) : false,
      isVip: rawVip ? parseBoolFlag(rawVip) : false,
      rsvpStatus: resolvedRsvp,
      dietary: dietaryMatch.value ?? 'Vegetarian',
      accessibility: accessMatch.value ?? 'None',
      seatingPreference: prefMatch.value ?? 'No Preference',
      notes: rawNotes || undefined,
      assignedTableId: resolvedRsvp === 'Declined' ? null : matchedTable?.id ?? null,
      lockedSeat: false,
      assignmentReason:
        resolvedRsvp !== 'Declined' && matchedTable
          ? `Imported from CSV (${matchedTable.name})`
          : undefined,
    };

    const exactKey = normalizeGuestKey(rawName, resolvedFamily);
    const nameKey = normalizeNameOnlyKey(rawName);

    let duplicateReason: string | undefined;
    if (existingExact.has(exactKey) || existingNames.has(nameKey)) {
      duplicateReason = 'Already exists in current celebration guest directory.';
    } else if (seenInCsvExact.has(exactKey) || seenInCsvNames.has(nameKey)) {
      duplicateReason = 'Repeated guest entry within this CSV file.';
    }

    seenInCsvExact.add(exactKey);
    seenInCsvNames.add(nameKey);

    rows.push({
      rowNumber,
      rawName,
      status: duplicateReason ? 'duplicate' : 'valid',
      errors: [],
      duplicateReason,
      guestPayload,
      assignedTableLabel: matchedTable?.name,
    });
  }

  return {
    fileName,
    headers,
    totalRows: rows.length,
    validRows: rows.filter((r) => r.status === 'valid'),
    duplicateRows: rows.filter((r) => r.status === 'duplicate'),
    invalidRows: rows.filter((r) => r.status === 'invalid'),
    rows,
  };
}

export function buildSampleGuestsCsv(): string {
  const headers = [
    'Full Name',
    'Relation / Role',
    'Category',
    'Wedding Side',
    'Family Group',
    'Age Group',
    'RSVP',
    'Dietary',
    'Accessibility',
    'Preference',
    'Cold Sensitive',
    'Assigned Table',
  ];
  const sampleRows = [
    [
      'Nandini Kulkarni',
      'Bride Maternal Aunt',
      'Bride Family',
      'Bride',
      'Kulkarni Household',
      'Elder (65+)',
      'Confirmed',
      'Jain (No Root/Onion/Garlic)',
      'Step-Free Seating',
      'Near Mandap / Stage',
      'true',
      'Unassigned',
    ],
    [
      'Siddharth Kulkarni',
      'Bride Uncle',
      'Bride Family',
      'Bride',
      'Kulkarni Household',
      'Elder (65+)',
      'Confirmed',
      'Vegetarian',
      'None',
      'Near Family Elders',
      'false',
      'Unassigned',
    ],
    [
      'Ananya Rao',
      'College Friend',
      'Close Friends',
      'Both',
      'Rao Circle',
      'Young Adult',
      'Pending',
      'Vegan',
      'None',
      'No Preference',
      'false',
      'Unassigned',
    ],
  ];
  return [headers, ...sampleRows]
    .map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(','))
    .join('\n');
}