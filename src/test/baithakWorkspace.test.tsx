import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BaithakProvider, useBaithak } from '../context/BaithakContext';
import { TopHeader } from '../components/layout/TopHeader';
import { RulesPage } from '../pages/RulesPage';
import { SolverPage } from '../pages/SolverPage';
import { RepairReviewPage } from '../pages/RepairReviewPage';
import { ShareExportPage } from '../pages/ShareExportPage';
import { OrganiserAuthModal } from '../components/auth/OrganiserAuthModal';
import { SEED_WEDDINGS } from '../data/seedData';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeBackendEventJson(id = 'evt-remote-1', coupleNames = 'Maya & Rohan', revision = 1) {
  return {
    id,
    owner_sub: 'org-sub-1',
    name: `${coupleNames} Reception`,
    event_date: '2026-12-10',
    city: 'Udaipur',
    couple_names: coupleNames,
    revision,
    latest_plan_version: 0,
    public_lookup_enabled: false,
    venue: {
      name: 'Jagmandir',
      location: 'Udaipur',
      total_capacity: 12,
      ceremony_type: 'Banquet',
      notes: '',
      areas: [
        {
          id: 'area-1',
          name: 'Courtyard',
          description: '',
          max_capacity: 12,
          is_step_free: true,
          ambience: 'Open Courtyard',
        },
      ],
      tables: [
        {
          id: 'tbl-1',
          name: 'Table 01 · Warm',
          area_id: 'area-1',
          capacity: 6,
          shape: 'round',
          proximity: 'Near Stage',
          step_free: true,
          vip_reserved: true,
          thermal_zone: 'warm',
          near_heater: true,
        },
        {
          id: 'tbl-2',
          name: 'Table 02 · Draughty',
          area_id: 'area-1',
          capacity: 6,
          shape: 'rectangular',
          proximity: 'Terrace Edge',
          step_free: false,
          vip_reserved: false,
          thermal_zone: 'draughty',
          near_heater: false,
        },
      ],
      zone_grid: {},
    },
    households: [
      {
        id: 'hh-1',
        name: 'Core Family',
        guest_ids: ['g-1'],
        enforce_integrity: true,
        pinned_table_id: null,
        is_vip: true,
        importance_weight: 5,
        notes: '',
      },
    ],
    guests: [
      {
        id: 'g-1',
        full_name: 'Dadi Gayatri',
        category: 'Elders & Dignitaries',
        household_id: 'hh-1',
        family_group: 'Core Family',
        age_group: 'Elder (65+)',
        cold_sensitive: true,
        is_vip: true,
        rsvp_status: 'Confirmed',
        dietary: 'Vegetarian',
        accessibility: 'Wheelchair Access',
        seat_units: 2,
        seating_preference: 'Near Mandap / Stage',
        assigned_table_id: 'tbl-1',
        locked_seat: false,
      },
    ],
    rules: [],
  };
}

describe('Baithak frontend workspace workflows', () => {
  beforeEach(() => {
    localStorage.clear();
    window.location.hash = '';
    // Ensure .env.local does not leak into local-adapter tests
    vi.stubEnv('VITE_BAITHAK_API_BASE_URL', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('persists pin-to-table assignments and soft rule weights in workspace state and localStorage', () => {
    render(
      <BaithakProvider>
        <RulesPage />
      </BaithakProvider>
    );

    // Pin household to Table 05 · Kamal
    fireEvent.change(screen.getByLabelText('Select household to pin'), {
      target: { value: 'Goenka Associates' },
    });
    fireEvent.change(screen.getByLabelText('Destination table for pin'), {
      target: { value: 'tbl-5' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Pin to Table/i }));

    expect(
      screen.getByLabelText('Change pinned table for Yashwant Goenka')
    ).toHaveValue('tbl-5');
    const persistedAfterPin = JSON.parse(localStorage.getItem('baithak_workspace_v1')!);
    const yashwant = persistedAfterPin.weddings[0].guests.find(
      (g: { id: string }) => g.id === 'g-30'
    );
    expect(yashwant.pinnedTableId).toBe('tbl-5');
    expect(yashwant.assignedTableId).toBe('tbl-5');
    expect(yashwant.lockedSeat).toBe(true);

    // Update soft preference rule weight and verify persistence
    const weightInput = screen.getByLabelText(
      'Weight for Prioritize Elders Near Stage or Quiet Pavilion'
    ) as HTMLInputElement;
    fireEvent.change(weightInput, { target: { value: '6.5' } });
    fireEvent.blur(weightInput);

    expect(screen.getByText('Weight: 6.5×')).toBeInTheDocument();
    const persistedAfterWeight = JSON.parse(localStorage.getItem('baithak_workspace_v1')!);
    const elderRule = persistedAfterWeight.weddings[0].rules.find(
      (r: { id: string }) => r.id === 'rule-elders'
    );
    expect(elderRule.weight).toBe(6.5);
  });

  it('renders Solver soft optimization score breakdown after running the solver', async () => {
    render(
      <BaithakProvider>
        <SolverPage />
      </BaithakProvider>
    );

    expect(screen.getByText(/No solver score breakdown recorded yet/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Run Seating Solver/i }));

    await waitFor(
      () => {
        expect(screen.getByText('Thermal Comfort')).toBeInTheDocument();
      },
      { timeout: 3000 }
    );

    expect(screen.getByText('Overall Soft Score')).toBeInTheDocument();
    expect(screen.getByText('Heater Proximity')).toBeInTheDocument();
    expect(screen.getByText('VIP & Stage Proximity')).toBeInTheDocument();
    expect(screen.getByText('Social Cohesion')).toBeInTheDocument();
    expect(screen.getByText('Keep-Apart Distance')).toBeInTheDocument();
    expect(screen.getByText('Table Balance')).toBeInTheDocument();
    expect(screen.getByText('Disruption Penalty')).toBeInTheDocument();
  });

  it('generates and renders Repair Mode old-vs-updated diff and statistics', async () => {
    render(
      <BaithakProvider>
        <RepairReviewPage />
      </BaithakProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: /Preview Repair Plan/i }));

    await waitFor(() => {
      expect(screen.getByText('Old vs. Updated Seating Plan Comparison')).toBeInTheDocument();
    });

    expect(screen.getByText(/Moved Guests \(/i)).toBeInTheDocument();
    expect(screen.getByText(/Added \/ Newly Seated \(/i)).toBeInTheDocument();
    expect(screen.getByText(/Hard Violations \(Old → New\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Apply Repair & Save Version/i })).toBeInTheDocument();
  });

  it('surfaces backend authentication errors in OrganiserAuthModal and clears expired 401 sessions', async () => {
    vi.stubEnv('VITE_BAITHAK_API_BASE_URL', 'http://127.0.0.1:8000/api/v1');

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return jsonResponse(
          { error_code: 'UNAUTHORIZED', message: 'Invalid email or password.' },
          401
        );
      }
      if (url.includes('/events')) {
        return jsonResponse(
          { error_code: 'UNAUTHORIZED', message: 'Authentication token has expired.' },
          401
        );
      }
      return jsonResponse({}, 404);
    });

    const onClose = vi.fn();
    render(
      <BaithakProvider>
        <OrganiserAuthModal isOpen={true} onClose={onClose} />
      </BaithakProvider>
    );

    fireEvent.change(screen.getByPlaceholderText('planner@baithak.in'), {
      target: { value: 'planner@baithak.in' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), {
      target: { value: 'WrongPassword!' },
    });

    const signInSubmit = screen
      .getAllByRole('button', { name: 'Sign In' })
      .find((btn) => btn.getAttribute('type') === 'submit')!;
    fireEvent.click(signInSubmit);

    await waitFor(() => {
      expect(screen.getByText('Invalid email or password.')).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Now test 401 expiry clearing an active stored auth session on event sync
    localStorage.setItem(
      'baithak_auth_session_v1',
      JSON.stringify({
        accessToken: 'expired-jwt',
        email: 'planner@baithak.in',
        organiserSub: 'org-sub-1',
      })
    );

    render(
      <BaithakProvider>
        <OrganiserAuthModal isOpen={true} onClose={vi.fn()} />
      </BaithakProvider>
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/events?limit=50&offset=0'),
        expect.anything()
      );
      expect(localStorage.getItem('baithak_auth_session_v1')).toBeNull();
    });
  });

  it('displays only minimal privacy-safe fields in public Find-My-Table lookup', async () => {
    vi.stubEnv('VITE_BAITHAK_API_BASE_URL', 'http://127.0.0.1:8000/api/v1');

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/public/find') && url.includes('Dadi')) {
        return jsonResponse({
          found: true,
          event_name: 'Meera & Kabir Reception',
          guest_name: 'Dadi Gayatri',
          table_name: 'Table 01 · Suryavanshi',
          area_name: 'Mandap Courtyard',
          message: 'Welcome to the celebration!',
        });
      }
      if (url.includes('/public/find')) {
        return jsonResponse({
          found: false,
          event_name: null,
          guest_name: null,
          table_name: null,
          area_name: null,
          message: 'No matching seat assignment found.',
        });
      }
      return jsonResponse({}, 404);
    });

    render(
      <BaithakProvider>
        <ShareExportPage />
      </BaithakProvider>
    );

    fireEvent.change(screen.getByPlaceholderText('Event lookup token'), {
      target: { value: 'valid-lookup-token-1234' },
    });
    fireEvent.change(screen.getByPlaceholderText('Guest full name (e.g., Dadi Gayatri)'), {
      target: { value: 'Dadi Gayatri' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Find My Table/i }));

    const lookupHeading = await screen.findByText('Dadi Gayatri · Meera & Kabir Reception');
    const resultCard = lookupHeading.closest('div')!.parentElement!;
    expect(within(resultCard).getByText(/Table 01 · Suryavanshi/i)).toBeInTheDocument();
    expect(within(resultCard).getByText(/Mandap Courtyard/i)).toBeInTheDocument();
    expect(resultCard.textContent).not.toMatch(/Jain|Wheelchair|Singhania Household/i);

    // Non-matching lookup reveals no event metadata
    fireEvent.change(screen.getByPlaceholderText('Guest full name (e.g., Dadi Gayatri)'), {
      target: { value: 'Unknown Stranger' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Find My Table/i }));

    await waitFor(() => {
      expect(screen.getByText('No matching seat assignment found.')).toBeInTheDocument();
    });
  });

  it('requires explicit modal confirmation before deleting a celebration and updates context + backend', async () => {
    vi.stubEnv('VITE_BAITHAK_API_BASE_URL', 'http://127.0.0.1:8000/api/v1');
    localStorage.setItem(
      'baithak_auth_session_v1',
      JSON.stringify({
        accessToken: 'valid-token',
        email: 'planner@baithak.in',
        organiserSub: 'org-sub-1',
      })
    );

    const deleteCalls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/events?limit=50&offset=0') && method === 'GET') {
        return jsonResponse({
          events: [
            makeBackendEventJson('evt-remote-1', 'Maya & Rohan', 1),
            makeBackendEventJson('evt-remote-2', 'Tara & Kabir', 1),
          ],
          total: 2,
          limit: 50,
          offset: 0,
        });
      }
      if (url.endsWith('/events/evt-remote-1') && method === 'DELETE') {
        deleteCalls.push(url);
        return jsonResponse({ deleted: true, event_id: 'evt-remote-1', message: 'Deleted' });
      }
      return jsonResponse({}, 404);
    });

    const ContextProbe: React.FC = () => {
      const { activeWedding, weddings } = useBaithak();
      return (
        <div>
          <span data-testid="active-couple">{activeWedding.coupleNames}</span>
          <span data-testid="wedding-count">{weddings.length}</span>
        </div>
      );
    };

    render(
      <BaithakProvider>
        <TopHeader />
        <ContextProbe />
      </BaithakProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('active-couple')).toHaveTextContent('Maya & Rohan');
      expect(screen.getByTestId('wedding-count')).toHaveTextContent('2');
    });

    // Open My Celebrations menu and click Delete Active Celebration
    fireEvent.click(
      screen.getByRole('button', { name: /My Celebrations — switch or add celebration/i })
    );
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete Active Celebration/i }));

    // Confirmation modal opens; clicking Cancel must NOT delete
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Delete “Maya & Rohan”\?/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(deleteCalls).toHaveLength(0);
    expect(screen.getByTestId('wedding-count')).toHaveTextContent('2');

    // Re-open and confirm deletion
    fireEvent.click(
      screen.getByRole('button', { name: /My Celebrations — switch or add celebration/i })
    );
    fireEvent.click(screen.getByRole('menuitem', { name: /Delete Active Celebration/i }));
    const confirmDialog = screen.getByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: /Permanently Delete/i }));

    await waitFor(() => {
      expect(deleteCalls).toHaveLength(1);
      expect(screen.getByTestId('wedding-count')).toHaveTextContent('1');
      expect(screen.getByTestId('active-couple')).toHaveTextContent('Tara & Kabir');
    });
  });

  it('rejects manual placement in context when server validator returns invalid', async () => {
    vi.stubEnv('VITE_BAITHAK_API_BASE_URL', 'http://127.0.0.1:8000/api/v1');
    localStorage.setItem(
      'baithak_auth_session_v1',
      JSON.stringify({
        accessToken: 'valid-token',
        email: 'planner@baithak.in',
        organiserSub: 'org-sub-1',
      })
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/events?limit=50&offset=0') && method === 'GET') {
        const ev = makeBackendEventJson('evt-val-1', 'Maya & Rohan', 3);
        ev.guests[0].cold_sensitive = false;
        ev.guests[0].accessibility = 'None';
        return jsonResponse({ events: [ev], total: 1, limit: 50, offset: 0 });
      }
      if (url.endsWith('/events/evt-val-1/validate-placement') && method === 'POST') {
        return jsonResponse({
          is_valid: false,
          reason: 'Server rejected placement due to separation constraint.',
        });
      }
      return jsonResponse({}, 404);
    });

    const PlacementProbe: React.FC = () => {
      const { activeWedding, assignGuestToTable, apiError } = useBaithak();
      return (
        <div>
          <span data-testid="assigned-table">
            {activeWedding.guests[0]?.assignedTableId ?? 'none'}
          </span>
          <span data-testid="api-error">{apiError ?? ''}</span>
          <button
            type="button"
            onClick={() => assignGuestToTable('g-1', 'tbl-2')}
          >
            Move Guest
          </button>
        </div>
      );
    };

    render(
      <BaithakProvider>
        <PlacementProbe />
      </BaithakProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('assigned-table')).toHaveTextContent('tbl-1');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Move Guest' }));

    await waitFor(() => {
      expect(screen.getByTestId('api-error')).toHaveTextContent(
        'Server rejected placement due to separation constraint.'
      );
      expect(screen.getByTestId('assigned-table')).toHaveTextContent('tbl-1');
    });

    expect(SEED_WEDDINGS.length).toBeGreaterThan(0);
  });
});