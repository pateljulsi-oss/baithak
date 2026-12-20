import time
import uuid
from typing import Literal

from app.domain.enums import SolverMode, SolverStatus, ThermalZone
from app.domain.event import Event
from app.domain.plan import (
    HouseholdExplanation,
    SeatingPlan,
    TableAssignmentSummary,
    UnassignedEntity,
    ValidationReport,
)
from app.solver.annealer import evaluate_soft_score, optimize_with_simulated_annealing
from app.solver.constraints import ProblemContext
from app.solver.feasible import find_feasible_plan
from app.solver.validator import run_preflight_checks, validate_plan


def _build_table_summaries(
    ctx: ProblemContext,
    household_assignments: dict[str, str | None],
    guest_assignments: dict[str, str | None],
) -> list[TableAssignmentSummary]:
    summaries: list[TableAssignmentSummary] = []
    for table in ctx.tables_by_id.values():
        gids = sorted(
            gid
            for gid, tid in guest_assignments.items()
            if tid == table.id and gid in ctx.attending_guests_by_id
        )
        hh_ids = sorted(
            {
                ctx.guest_to_household[gid]
                for gid in gids
                if gid in ctx.guest_to_household
            }
        )
        used_units = sum(ctx.attending_guests_by_id[gid].seat_units or 1 for gid in gids)
        wc_used = sum(
            1 for gid in gids if ctx.attending_guests_by_id[gid].requires_wheelchair_slot()
        )
        summaries.append(
            TableAssignmentSummary(
                table_id=table.id,
                table_name=table.name,
                area_id=table.area_id,
                thermal_zone=table.thermal_zone,
                step_free=table.step_free,
                capacity=table.capacity,
                wheelchair_capacity=table.wheelchair_capacity or 0,
                occupied_units=used_units,
                remaining_units=table.capacity - used_units,
                wheelchair_used=wc_used,
                household_ids=hh_ids,
                guest_ids=gids,
            )
        )
    return summaries


def _build_explanations(
    ctx: ProblemContext,
    household_assignments: dict[str, str | None],
) -> list[HouseholdExplanation]:
    explanations: list[HouseholdExplanation] = []
    for hid in sorted(ctx.household_specs.keys()):
        spec = ctx.household_specs[hid]
        tid = household_assignments.get(hid)
        table = ctx.tables_by_id.get(tid) if tid else None
        reasons: list[str] = []
        warnings: list[str] = []

        if table is None:
            warnings.append("Household could not be assigned to a compatible table.")
        else:
            if spec.pinned_table_id == table.id:
                reasons.append(f"Preserved pinned placement at {table.name}.")
            if len(spec.attending_guests) > 1 and spec.effective_enforce_integrity:
                reasons.append(
                    f"All {len(spec.attending_guests)} attending household members kept together."
                )
            if spec.requires_step_free and table.step_free:
                reasons.append(
                    f"Verified step-free access ({spec.wheelchair_slots_needed} wheelchair space(s))."
                )
            if spec.has_cold_sensitive:
                if table.thermal_zone == ThermalZone.WARM:
                    reasons.append("Placed in a Warm zone for cold-sensitive comfort.")
                else:
                    reasons.append("Kept out of draughty zones for cold-sensitive comfort.")
            if table.near_heater and (
                spec.has_cold_sensitive or any(g.is_elderly for g in spec.attending_guests)
            ):
                reasons.append("Positioned near a venue heater.")
            if spec.is_vip and (table.vip_reserved or table.proximity == "Near Stage"):
                reasons.append("Prioritized near stage / VIP host zone.")
            if any(
                ctx.are_guests_separated(g.id, other_id)
                for g in spec.attending_guests
                for other_id in ctx.attending_guests_by_id
            ):
                reasons.append("Maintained separation from restricted keep-apart guests.")
            if not reasons:
                reasons.append(
                    f"Matched {table.proximity} ({table.thermal_zone}) with {spec.total_seat_units} seat units."
                )

        explanations.append(
            HouseholdExplanation(
                household_id=hid,
                household_name=spec.household.name,
                assigned_table_id=table.id if table else None,
                assigned_table_name=table.name if table else None,
                guest_ids=[g.id for g in spec.attending_guests],
                reasons=reasons,
                warnings=warnings,
            )
        )
    return explanations


def solve_seating_plan(
    event: Event,
    mode: SolverMode = SolverMode.RESPECT_LOCKS,
    seed: int = 42,
    time_budget_ms: int = 5000,
    version: int = 1,
    parent_plan_id: str | None = None,
    parent_version: int | None = None,
    locked_household_assignments: dict[str, str] | None = None,
    reference_household_assignments: dict[str, str | None] | None = None,
    skip_annealing: bool = False,
    label: str = "",
    source: Literal["solver", "repair", "manual", "restore"] = "solver",
) -> SeatingPlan:
    """Run Stage A -> B -> C -> D and return a verified SeatingPlan."""
    t_start = time.perf_counter()
    plan_id = f"plan-{uuid.uuid4().hex[:10]}"

    preflight = run_preflight_checks(event, mode=mode)
    if preflight.status_override is not None:
        ctx = ProblemContext.build(event, mode=mode)
        unassigned = [
            UnassignedEntity(
                entity_type="household",
                entity_id=hid,
                name=ctx.household_specs[hid].household.name,
                reason="; ".join(preflight.diagnostics),
            )
            for hid in sorted(ctx.household_specs.keys())
        ]
        return SeatingPlan(
            plan_id=plan_id,
            event_id=event.id,
            version=version,
            parent_plan_id=parent_plan_id,
            parent_version=parent_version,
            mode=mode,
            status=preflight.status_override,
            seed=seed,
            runtime_ms=round((time.perf_counter() - t_start) * 1000.0, 2),
            table_summaries=_build_table_summaries(ctx, {}, {}),
            validation_report=ValidationReport(
                is_valid=False,
                summary="; ".join(preflight.diagnostics),
            ),
            explanations=_build_explanations(ctx, {}),
            unassigned_entities=unassigned,
            diagnostics=preflight.diagnostics,
            label=label or f"Plan v{version} ({preflight.status_override})",
            source=source,
        )

    stage_b_budget = max(1, int(time_budget_ms * 0.6))
    feasible_res = find_feasible_plan(
        event=event,
        mode=mode,
        seed=seed,
        time_budget_ms=stage_b_budget,
        locked_household_assignments=locked_household_assignments,
    )

    ctx = ProblemContext.build(event, mode=mode)
    if feasible_res.status in (SolverStatus.INFEASIBLE, SolverStatus.TIMEOUT):
        unassigned = [
            UnassignedEntity(
                entity_type="household",
                entity_id=hid,
                name=ctx.household_specs[hid].household.name,
                reason="; ".join(feasible_res.diagnostics),
            )
            for hid in sorted(ctx.household_specs.keys())
        ]
        return SeatingPlan(
            plan_id=plan_id,
            event_id=event.id,
            version=version,
            parent_plan_id=parent_plan_id,
            parent_version=parent_version,
            mode=mode,
            status=feasible_res.status,
            seed=seed,
            runtime_ms=round((time.perf_counter() - t_start) * 1000.0, 2),
            table_summaries=_build_table_summaries(ctx, {}, {}),
            validation_report=ValidationReport(
                is_valid=False,
                summary="; ".join(feasible_res.diagnostics),
            ),
            explanations=_build_explanations(ctx, {}),
            unassigned_entities=unassigned,
            diagnostics=feasible_res.diagnostics,
            label=label or f"Plan v{version} ({feasible_res.status})",
            source=source,
        )

    elapsed_ms = (time.perf_counter() - t_start) * 1000.0
    remaining_ms = max(20, int(time_budget_ms - elapsed_ms))

    if skip_annealing:
        hh_assign = feasible_res.household_assignments
        guest_assign = feasible_res.guest_assignments
        unit_map = {
            u.unit_id: guest_assign[u.guest_ids[0]]  # type: ignore[misc]
            for u in feasible_res.units
            if guest_assign.get(u.guest_ids[0]) is not None
        }
        soft_score = evaluate_soft_score(
            ctx, feasible_res.units, unit_map, reference_household_assignments
        )
    else:
        hh_assign, guest_assign, soft_score = optimize_with_simulated_annealing(
            ctx=ctx,
            units=feasible_res.units,
            unit_domains=feasible_res.unit_domains,
            initial_guest_assignments=feasible_res.guest_assignments,
            seed=seed,
            time_budget_ms=remaining_ms,
            reference_household_assignments=reference_household_assignments,
        )

    validation = validate_plan(
        event=event,
        household_assignments=hh_assign,
        guest_assignments=guest_assign,
        mode=mode,
    )
    final_status = (
        SolverStatus.VALID if validation.is_valid else SolverStatus.INFEASIBLE
    )

    assigned_hh = sum(1 for tid in hh_assign.values() if tid is not None)
    assigned_guests = sum(1 for tid in guest_assign.values() if tid is not None)

    return SeatingPlan(
        plan_id=plan_id,
        event_id=event.id,
        version=version,
        parent_plan_id=parent_plan_id,
        parent_version=parent_version,
        mode=mode,
        status=final_status,
        seed=seed,
        runtime_ms=round((time.perf_counter() - t_start) * 1000.0, 2),
        household_assignments=hh_assign,
        guest_assignments=guest_assign,
        table_summaries=_build_table_summaries(ctx, hh_assign, guest_assign),
        validation_report=validation,
        soft_score=soft_score,
        explanations=_build_explanations(ctx, hh_assign),
        assigned_households_count=assigned_hh,
        assigned_guests_count=assigned_guests,
        unassigned_entities=[],
        diagnostics=[] if validation.is_valid else [validation.summary],
        label=label or f"Optimized Plan v{version}",
        source=source,
    )