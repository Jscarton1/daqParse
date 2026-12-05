"""
Tables for the Costs section: jobs and their estimates, the company databases
(employees, equipment, cost codes) and the foremen's daily reports.

How they connect:

    BusinessUnit ──< Job ──< Estimate ──< EstimateLine          (budget, from Excel)
                      │          └──────< EstimateEquipment     (company equipment)
                      ├──< CostCode  (the job's WBS / cost breakdown)
                      ├──< DailyReport ──< DailyHours     (employee × cost code × hours)
                      │                ├──< DailyEquipment (equipment on site, by name)
                      │                └──< DailyQuantity  (quantity installed per cost code)
                      └──< ManualClaim

    Employee and Equipment are company-wide lists. Each is assigned to the
    jobs it may be used on (their `jobs` field); daily reports only offer the
    people and machines assigned to that job.

Money is stored as plain numbers (FloatField) to keep things simple.
"""

from django.conf import settings
from django.core.validators import RegexValidator
from django.db import models

from daq.models import Technique


class BusinessUnit(models.Model):
    name = models.CharField(max_length=100, unique=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class Job(models.Model):
    """One project, from bid to completion."""

    class Phase(models.TextChoices):
        ESTIMATE = "estimate", "Estimate"
        PLANNING = "planning", "Planning"
        EXECUTION = "execution", "Execution"

    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        WON = "won", "Won"
        LOST = "lost", "Lost"

    # The bid number, used while the job is being estimated (e.g. "B26.001").
    number = models.CharField("bid number", max_length=50, unique=True)
    # The 5 or 6 digit job number the job is given when the bid is won. DAQ
    # uploads use the same number, which is how a job is linked to its piles.
    job_number = models.CharField(
        max_length=6,
        unique=True,
        null=True,  # many pending bids have none yet; NULLs don't clash with unique
        blank=True,
        validators=[RegexValidator(r"^[0-9]{5,6}$", "Enter a 5 or 6 digit job number.")],
    )
    name = models.CharField(max_length=255)
    client = models.CharField(max_length=255, blank=True)
    location = models.CharField(max_length=255, blank=True)
    estimator = models.CharField(max_length=100, blank=True)
    business_unit = models.ForeignKey(BusinessUnit, on_delete=models.PROTECT, related_name="jobs")
    phase = models.CharField(max_length=20, choices=Phase.choices, default=Phase.ESTIMATE)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    bid_date = models.DateField(null=True, blank=True)
    start_date = models.DateField(null=True, blank=True)
    end_date = models.DateField(null=True, blank=True)
    # The final contract value, entered when the bid is won. It can differ
    # from the total bid (scope changes, negotiation).
    contract_value = models.FloatField(null=True, blank=True)
    notes = models.TextField(blank=True)
    # For a job started from an Excel job sheet: who checked the details read
    # from the sheet (bid number, job name, techniques...) and when.
    details_verified_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    details_verified_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["number"]

    def __str__(self):
        return f"{self.job_number or self.number} - {self.name}"


class EstimateTemplate(models.TextChoices):
    """The estimate spreadsheet layouts. Every technique is estimated with one
    of these (see TECHNIQUE_TEMPLATES). They share the same column layout, so
    one reader handles them all (estimate_import.py)."""

    ACIP = "acip", "ACIP piles bid form"
    LAGGING = "lagging", "Lagging / earth retention"
    UNIT_COST = "unit_cost", "Standard unit-cost estimate"


TECHNIQUE_TEMPLATES = {
    Technique.AUGER_CAST: EstimateTemplate.ACIP,
    Technique.EARTH_RETENTION: EstimateTemplate.LAGGING,
}


def template_for(technique):
    return TECHNIQUE_TEMPLATES.get(technique, EstimateTemplate.UNIT_COST)


class Equipment(models.Model):
    """Company equipment (the GEC rental-rate list)."""

    unit_number = models.CharField(max_length=50, unique=True)  # e.g. "A-01"
    description = models.CharField(max_length=255)
    model_number = models.CharField(max_length=100, blank=True)
    serial_number = models.CharField(max_length=100, blank=True)
    daily_rate = models.FloatField(default=0)
    weekly_rate = models.FloatField(default=0)
    monthly_rate = models.FloatField(default=0)
    owner = models.CharField(max_length=100, blank=True)  # e.g. AXIOM / GEC
    type_code = models.CharField(max_length=20, blank=True)
    comment = models.CharField(max_length=255, blank=True)
    active = models.BooleanField(default=True)
    jobs = models.ManyToManyField(Job, blank=True, related_name="equipment")

    class Meta:
        ordering = ["unit_number"]
        verbose_name_plural = "equipment"

    def __str__(self):
        return f"{self.unit_number} {self.description}"


class Employee(models.Model):
    employee_number = models.CharField(max_length=50, blank=True)
    name = models.CharField(max_length=255)
    craft = models.CharField(max_length=100, blank=True)  # e.g. Operator, Laborer
    # What an hour of this person costs the job (wage plus burden), used to
    # price the hours on daily reports.
    hourly_cost = models.FloatField(default=0)
    active = models.BooleanField(default=True)
    jobs = models.ManyToManyField(Job, blank=True, related_name="employees")

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class CostCode(models.Model):
    """One line of a job's cost breakdown, like a row of the cost report.

    `cbs` is the position in the breakdown ("1", "1.2", "1.2.3"); rows with
    deeper codes under them are group rows, the rest are the cost items time
    and quantities are booked to.
    """

    job = models.ForeignKey(Job, on_delete=models.CASCADE, related_name="cost_codes")
    cbs = models.CharField("CBS position", max_length=50)
    wbs = models.CharField("WBS", max_length=50)
    description = models.CharField(max_length=255)
    unit = models.CharField("UOM", max_length=20, blank=True)
    # CB, the current budget: from the estimate (kept in step with it).
    budget_qty = models.FloatField(default=0)
    budget_mh = models.FloatField(default=0)
    budget_cost = models.FloatField(default=0)
    # CE, the current estimate: the quantity and unit cost the job team plans
    # on (Planning page). Starts equal to the budget when the codes are built.
    planned_qty = models.FloatField(default=0)
    planned_unit_cost = models.FloatField(default=0)
    # Labor codes are the ones foremen book hours and quantities to.
    is_labor = models.BooleanField(default=False)
    # Set when codes with different UOMs were merged: the quantity was typed
    # in, so it isn't recalculated from the estimate lines.
    quantity_is_manual = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["job", "wbs"], name="unique_wbs_per_job"),
            models.UniqueConstraint(fields=["job", "cbs"], name="unique_cbs_per_job"),
        ]

    def __str__(self):
        return f"{self.wbs} {self.description}"

    @property
    def planned_cost(self):
        """CE $: planned quantity × planned unit cost."""
        return self.planned_qty * self.planned_unit_cost


class CostCodeComponent(models.Model):
    """A piece of a labor code's quantity, usually one pile: P-101 · 65 LF.
    A code's components add up to its planned quantity."""

    cost_code = models.ForeignKey(CostCode, on_delete=models.CASCADE, related_name="components")
    name = models.CharField(max_length=100)
    quantity = models.FloatField(default=0)
    note = models.CharField(max_length=255, blank=True)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["cost_code", "order", "id"]
        constraints = [models.UniqueConstraint(fields=["cost_code", "name"], name="component_name_once_per_code")]

    def __str__(self):
        return f"{self.name} ({self.cost_code.wbs})"


class Estimate(models.Model):
    """One estimate sheet for a job. A job can have several, e.g. one for its
    ACIP piles and one for its lagging wall; the cost report combines them."""

    job = models.ForeignKey(Job, on_delete=models.CASCADE, related_name="estimates")
    technique = models.CharField(max_length=30, choices=Technique.choices)
    template = models.CharField(max_length=30, choices=EstimateTemplate.choices)
    title = models.CharField(max_length=255)
    source_file = models.FileField(upload_to="estimates/", max_length=255, blank=True)
    source_sheet = models.CharField(max_length=100, blank=True)
    source_sha256 = models.CharField(max_length=64, blank=True)
    # As written at the top of the sheet: job name, for, location, estimator...
    header = models.JSONField(default=dict, blank=True)
    # The "JOB QUANTITIES" block: [{"label", "unit", "quantity"}]
    job_quantities = models.JSONField(default=list, blank=True)
    # The crew table: [{"position", "wage", "reg_hours", "ot_hours", "daily_cost"}]
    crew = models.JSONField(default=list, blank=True)
    labor_markup = models.FloatField(default=0)  # fraction, e.g. 0.55
    sales_tax_pct = models.FloatField(default=0)  # percent, e.g. 7.25
    margin_pct = models.FloatField(default=0)  # percent, e.g. 25
    bond_pct = models.FloatField(default=0)  # percent
    # Totals as the spreadsheet calculated them, kept to check the import.
    sheet_totals = models.JSONField(default=dict, blank=True)
    import_warnings = models.JSONField(default=list, blank=True)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["job", "id"]
        constraints = [
            # The same sheet of the same file can't be loaded twice for a job.
            models.UniqueConstraint(
                fields=["job", "source_sha256", "source_sheet"],
                condition=~models.Q(source_sha256=""),
                name="unique_estimate_sheet_per_job",
            ),
        ]

    def __str__(self):
        return f"{self.job.number} {self.title}"


COST_CATEGORIES = ("labor", "material", "equipment", "sub", "misc")


class EstimateLine(models.Model):
    """One priced line of an estimate sheet."""

    estimate = models.ForeignKey(Estimate, on_delete=models.CASCADE, related_name="lines")
    order = models.PositiveIntegerField(default=0)
    section = models.CharField(max_length=100, blank=True)  # MOBILIZATION, MATERIAL, LABOR...
    description = models.CharField(max_length=255, blank=True)  # blank while a new row is being filled in
    detail = models.CharField(max_length=255, blank=True)
    unit = models.CharField(max_length=20, blank=True)
    quantity = models.FloatField(default=0)
    # Unit costs...
    labor_unit = models.FloatField(default=0)
    material_unit = models.FloatField(default=0)
    equipment_unit = models.FloatField(default=0)
    sub_unit = models.FloatField(default=0)
    misc_unit = models.FloatField(default=0)
    # ...and extensions (normally quantity × unit cost).
    labor = models.FloatField(default=0)
    material = models.FloatField(default=0)
    equipment = models.FloatField(default=0)
    sub = models.FloatField(default=0)
    misc = models.FloatField(default=0)
    budget_mh = models.FloatField(default=0)
    note = models.CharField(max_length=255, blank=True)
    cost_code = models.ForeignKey(CostCode, on_delete=models.SET_NULL, null=True, blank=True, related_name="estimate_lines")

    class Meta:
        ordering = ["estimate", "order", "id"]

    def __str__(self):
        return self.description


class EstimateEquipment(models.Model):
    """Company equipment priced into an estimate."""

    class RateBasis(models.TextChoices):
        DAY = "day", "Day"
        WEEK = "week", "Week"
        MONTH = "month", "Month"

    estimate = models.ForeignKey(Estimate, on_delete=models.CASCADE, related_name="equipment_items")
    equipment = models.ForeignKey(Equipment, on_delete=models.PROTECT, related_name="estimate_items")
    count = models.FloatField(default=1)  # how many of this unit
    duration = models.FloatField(default=0)  # in days / weeks / months
    rate_basis = models.CharField(max_length=10, choices=RateBasis.choices, default=RateBasis.WEEK)
    rate = models.FloatField(default=0)  # per day / week / month, copied from the equipment list
    note = models.CharField(max_length=255, blank=True)
    cost_code = models.ForeignKey(CostCode, on_delete=models.SET_NULL, null=True, blank=True, related_name="estimate_equipment")

    class Meta:
        ordering = ["estimate", "id"]

    @property
    def cost(self):
        return self.count * self.duration * self.rate


class DailyReport(models.Model):
    """A foreman's report for one job and day."""

    job = models.ForeignKey(Job, on_delete=models.CASCADE, related_name="daily_reports")
    date = models.DateField()
    foreman = models.CharField(max_length=255, blank=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-date"]
        constraints = [models.UniqueConstraint(fields=["job", "date"], name="one_daily_report_per_job_and_day")]


class DailyHours(models.Model):
    """One cell of the hours grid: an employee's hours on one cost code."""

    report = models.ForeignKey(DailyReport, on_delete=models.CASCADE, related_name="hours")
    employee = models.ForeignKey(Employee, on_delete=models.PROTECT, related_name="daily_hours")
    cost_code = models.ForeignKey(CostCode, on_delete=models.PROTECT, related_name="daily_hours")
    hours = models.FloatField()
    hourly_cost = models.FloatField(default=0)  # the employee's rate on the day, so later changes don't rewrite history

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["report", "employee", "cost_code"], name="one_hours_cell_per_employee_and_code"),
        ]


class DailyEquipment(models.Model):
    """A piece of equipment on site that day (no hours)."""

    report = models.ForeignKey(DailyReport, on_delete=models.CASCADE, related_name="equipment")
    equipment = models.ForeignKey(Equipment, on_delete=models.PROTECT, related_name="daily_uses")
    daily_rate = models.FloatField(default=0)  # the rate on the day

    class Meta:
        constraints = [models.UniqueConstraint(fields=["report", "equipment"], name="equipment_once_per_report")]


class DailyQuantity(models.Model):
    """Quantity installed that day against one cost code."""

    report = models.ForeignKey(DailyReport, on_delete=models.CASCADE, related_name="quantities")
    cost_code = models.ForeignKey(CostCode, on_delete=models.PROTECT, related_name="daily_quantities")
    quantity = models.FloatField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["report", "cost_code"], name="one_quantity_per_code_per_report")]


class DailyComponent(models.Model):
    """A component (pile) completed on a daily report. Each component is
    completed once, so it can be on one report only."""

    report = models.ForeignKey(DailyReport, on_delete=models.CASCADE, related_name="components")
    # PROTECT: a completed pile can't be deleted (or re-imported away) while a report claims it.
    component = models.OneToOneField(CostCodeComponent, on_delete=models.PROTECT, related_name="completion")

    def __str__(self):
        return f"{self.component} on {self.report.date}"


class ManualClaim(models.Model):
    """Quantities, costs or hours entered by hand against a cost code,
    e.g. a material invoice or a signed-off test."""

    job = models.ForeignKey(Job, on_delete=models.CASCADE, related_name="manual_claims")
    cost_code = models.ForeignKey(CostCode, on_delete=models.PROTECT, related_name="manual_claims")
    date = models.DateField()
    quantity = models.FloatField(default=0)
    cost = models.FloatField(default=0)
    man_hours = models.FloatField(default=0)
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-date", "-id"]
