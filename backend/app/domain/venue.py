from pydantic import BaseModel, Field, model_validator

from app.domain.enums import AreaAmbience, TableShape, ThermalZone, ZoneProximity


class GridPosition(BaseModel):
    """Schematic 8x5 floor grid coordinates matching the frontend zone painter."""

    col: int = Field(..., ge=0)
    row: int = Field(..., ge=0)


class SeatingArea(BaseModel):
    """A zone or section inside a wedding venue (e.g., Mandap Courtyard, Baradari Pavilion)."""

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    description: str = ""
    max_capacity: int = Field(..., ge=1)
    is_step_free: bool = True
    ambience: AreaAmbience = AreaAmbience.OPEN_COURTYARD


class SeatingTable(BaseModel):
    """A banquet table with capacity, coordinates, thermal zone, and wheelchair clearance."""

    id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    area_id: str = Field(..., min_length=1)
    capacity: int = Field(..., ge=1, le=50)
    shape: TableShape = TableShape.ROUND
    proximity: ZoneProximity = ZoneProximity.CENTRAL_COURTYARD
    step_free: bool = True
    vip_reserved: bool = False
    thermal_zone: ThermalZone = ThermalZone.NEUTRAL
    near_heater: bool = False
    x: float = 0.0
    y: float = 0.0
    grid_pos: GridPosition | None = None
    wheelchair_capacity: int | None = Field(
        default=None,
        ge=0,
        le=10,
        description="Maximum wheelchair positions supported with proper aisle clearance.",
    )

    @model_validator(mode="after")
    def validate_accessibility_and_coords(self) -> "SeatingTable":
        if self.wheelchair_capacity is None:
            self.wheelchair_capacity = 2 if self.step_free else 0
        elif not self.step_free and self.wheelchair_capacity > 0:
            raise ValueError(
                f"Table '{self.name}' is not step-free, so wheelchair_capacity must be 0."
            )

        if self.grid_pos is not None and self.x == 0.0 and self.y == 0.0:
            self.x = float(self.grid_pos.col)
            self.y = float(self.grid_pos.row)

        return self


class Venue(BaseModel):
    """Complete venue configuration for an event."""

    name: str = Field(..., min_length=1)
    location: str = ""
    total_capacity: int = Field(default=0, ge=0)
    ceremony_type: str = "Heritage Courtyard Banquet"
    notes: str = ""
    areas: list[SeatingArea] = Field(default_factory=list)
    tables: list[SeatingTable] = Field(default_factory=list)
    zone_grid: dict[str, ThermalZone] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_venue_references(self) -> "Venue":
        area_ids = [a.id for a in self.areas]
        if len(area_ids) != len(set(area_ids)):
            raise ValueError("Venue seating areas must have unique IDs.")

        table_ids = [t.id for t in self.tables]
        if len(table_ids) != len(set(table_ids)):
            raise ValueError("Venue tables must have unique IDs.")

        valid_area_ids = set(area_ids)
        for table in self.tables:
            if table.area_id not in valid_area_ids:
                raise ValueError(
                    f"Table '{table.id}' references unknown area_id '{table.area_id}'."
                )

        if self.total_capacity == 0 and self.tables:
            self.total_capacity = sum(t.capacity for t in self.tables)

        return self

    def get_table(self, table_id: str) -> SeatingTable | None:
        return next((t for t in self.tables if t.id == table_id), None)

    def get_area(self, area_id: str) -> SeatingArea | None:
        return next((a for a in self.areas if a.id == area_id), None)