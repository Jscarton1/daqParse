from django.db import transaction
from rest_framework import serializers

from .excel_import import CATEGORIES
from .models import (
    BusinessUnit,
    CostCode,
    CostCodeComponent,
    DailyComponent,
    DailyEquipment,
    DailyHours,
    DailyQuantity,
    DailyReport,
    Employee,
    Equipment,
    Estimate,
    EstimateEquipment,
    EstimateLine,
    Job,
    ManualClaim,
    template_for,
)
from .reports import estimate_totals, job_totals


class BusinessUnitSerializer(serializers.ModelSerializer):
    job_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = BusinessUnit
        fields = ["id", "name", "job_count"]


class JobSerializer(serializers.ModelSerializer):
    business_unit_name = serializers.CharField(source="business_unit.name", read_only=True)
    totals = serializers.SerializerMethodField()
    estimate_count = serializers.SerializerMethodField()

    class Meta:
        model = Job
        fields = [
            "id", "number", "job_number", "name", "client", "location", "estimator", "business_unit",
            "business_unit_name", "phase", "status", "bid_date", "start_date", "end_date", "contract_value",
            "notes", "totals", "estimate_count", "details_verified_by_name", "details_verified_at",
            "created_at", "updated_at",
        ]
        read_only_fields = ["details_verified_at"]

    details_verified_by_name = serializers.CharField(source="details_verified_by.username", default="", read_only=True)
    contract_value = serializers.FloatField(min_value=0, allow_null=True, required=False)

    def validate_job_number(self, value):
        return value or None  # a blank box means "no job number yet"

    def validate(self, attrs):
        # A won bid becomes a job: it needs its job number and its final contract value.
        current = lambda name: attrs[name] if name in attrs else getattr(self.instance, name, None)  # noqa: E731
        if (current("status") or Job.Status.PENDING) == Job.Status.WON:
            problems = {}
            if not current("job_number"):
                problems["job_number"] = "Enter the 5 or 6 digit job number to mark the bid won."
            if not current("contract_value"):
                problems["contract_value"] = "Enter the final contract value to mark the bid won."
            if problems:
                raise serializers.ValidationError(problems)
        return attrs

    def get_totals(self, job):
        return job_totals(job)

    def get_estimate_count(self, job):
        return len(job.estimates.all())


# ---- Estimates ---------------------------------------------------------------

def _crew_hours(estimate):
    return sum(member.get("reg_hours", 0) + member.get("ot_hours", 0) for member in estimate.crew)


class EstimateLineSerializer(serializers.ModelSerializer):
    class Meta:
        model = EstimateLine
        fields = [
            "id", "estimate", "order", "section", "description", "detail", "unit", "quantity",
            *[f"{c}_unit" for c in CATEGORIES], *CATEGORIES, "budget_mh", "note", "cost_code",
        ]
        read_only_fields = [*CATEGORIES, "cost_code"]

    def validate(self, attrs):
        line = self.instance
        current = lambda name, default=0: attrs.get(name, getattr(line, name, default) if line else default)  # noqa: E731
        inputs = ("quantity", "unit", *[f"{c}_unit" for c in CATEGORIES])
        if line is None or any(name in attrs for name in inputs):
            quantity = current("quantity")
            # Extensions follow quantity × unit cost once a line is edited here.
            for category in CATEGORIES:
                attrs[category] = quantity * current(f"{category}_unit")
            # Crew-days of labor carry man-hours: days × the crew's hours per day.
            estimate = attrs.get("estimate") or line.estimate
            if "budget_mh" not in attrs:
                is_crew_days = str(current("unit", "")).upper() in ("DAY", "DAYS") and current("labor_unit") > 0
                attrs["budget_mh"] = quantity * _crew_hours(estimate) if is_crew_days else 0
        return attrs


class EquipmentBriefSerializer(serializers.ModelSerializer):
    class Meta:
        model = Equipment
        fields = ["id", "unit_number", "description", "daily_rate", "weekly_rate", "monthly_rate"]


class EstimateEquipmentSerializer(serializers.ModelSerializer):
    equipment_detail = EquipmentBriefSerializer(source="equipment", read_only=True)
    cost = serializers.FloatField(read_only=True)
    rate = serializers.FloatField(required=False)

    class Meta:
        model = EstimateEquipment
        fields = ["id", "estimate", "equipment", "equipment_detail", "count", "duration", "rate_basis", "rate", "note", "cost", "cost_code"]
        read_only_fields = ["cost_code"]

    def validate(self, attrs):
        # Without a rate, use the equipment list's rate for the chosen basis.
        if "rate" not in attrs and ("equipment" in attrs or "rate_basis" in attrs):
            equipment = attrs.get("equipment") or self.instance.equipment
            basis = attrs.get("rate_basis") or (self.instance.rate_basis if self.instance else "week")
            attrs["rate"] = getattr(equipment, f"{'daily' if basis == 'day' else basis + 'ly'}_rate")
        return attrs


class EstimateSerializer(serializers.ModelSerializer):
    lines = EstimateLineSerializer(many=True, read_only=True)
    equipment_items = EstimateEquipmentSerializer(many=True, read_only=True)
    technique_label = serializers.CharField(source="get_technique_display", read_only=True)
    template_label = serializers.CharField(source="get_template_display", read_only=True)
    totals = serializers.SerializerMethodField()
    # Creating a blank estimate: the id of a company template to fill it from
    # (see estimate_templates.py), or blank for an empty one.
    start_from = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = Estimate
        fields = [
            "id", "job", "technique", "technique_label", "template", "template_label", "title",
            "source_file", "source_sheet", "header", "job_quantities", "crew",
            "labor_markup", "sales_tax_pct", "margin_pct", "bond_pct", "sheet_totals", "import_warnings",
            "lines", "equipment_items", "totals", "created_at", "start_from",
        ]
        read_only_fields = [
            "template", "source_file", "source_sheet", "header", "crew",
            "sheet_totals", "import_warnings", "created_at",
        ]

    def get_totals(self, estimate):
        return estimate_totals(estimate)

    def validate_job_quantities(self, value):
        """The main quantities of the bid, e.g. [{"quantity": 127010, "unit": "LF", "label": "ACIP PILES"}].
        Filled from the sheet's JOB QUANTITIES block, and editable for bids built by hand."""
        if not isinstance(value, list):
            raise serializers.ValidationError("Send a list of {quantity, unit, label}.")
        cleaned = []
        for item in value:
            try:
                quantity = float(item.get("quantity") or 0)
            except (AttributeError, TypeError, ValueError):
                raise serializers.ValidationError("Every job quantity needs a number.")
            cleaned.append({"quantity": quantity, "unit": str(item.get("unit") or "")[:30], "label": str(item.get("label") or "")[:100]})
        return cleaned

    def validate_start_from(self, value):
        from .estimate_templates import TEMPLATES, is_available

        sheets = {entry[0] for entry in TEMPLATES if entry[4]}
        if value and value not in sheets:
            raise serializers.ValidationError("Unknown template.")
        if value and not is_available(value):
            raise serializers.ValidationError("This template's workbook isn't installed (see backend/costs/templates/README.md).")
        return value

    def create(self, validated_data):
        from .estimate_templates import apply_template

        start_from = validated_data.pop("start_from", "")
        validated_data["template"] = template_for(validated_data["technique"])
        estimate = super().create(validated_data)
        if start_from:
            apply_template(estimate, start_from)
        return estimate

    def update(self, instance, validated_data):
        validated_data.pop("job", None)  # an estimate stays with its job
        validated_data.pop("start_from", None)
        if "technique" in validated_data:
            validated_data["template"] = template_for(validated_data["technique"])
        return super().update(instance, validated_data)


# ---- Company databases -------------------------------------------------------

class EquipmentSerializer(serializers.ModelSerializer):
    jobs = serializers.PrimaryKeyRelatedField(many=True, queryset=Job.objects.all(), required=False)

    class Meta:
        model = Equipment
        fields = [
            "id", "unit_number", "description", "model_number", "serial_number", "daily_rate",
            "weekly_rate", "monthly_rate", "owner", "type_code", "comment", "active", "jobs",
        ]


class EmployeeSerializer(serializers.ModelSerializer):
    jobs = serializers.PrimaryKeyRelatedField(many=True, queryset=Job.objects.all(), required=False)

    class Meta:
        model = Employee
        fields = ["id", "employee_number", "name", "craft", "hourly_cost", "active", "jobs"]


class CostCodeSerializer(serializers.ModelSerializer):
    planned_cost = serializers.FloatField(read_only=True)
    component_count = serializers.SerializerMethodField()
    component_total = serializers.SerializerMethodField()

    class Meta:
        model = CostCode
        fields = [
            "id", "job", "cbs", "wbs", "description", "unit", "budget_qty", "budget_mh", "budget_cost",
            "planned_qty", "planned_unit_cost", "planned_cost", "is_labor", "quantity_is_manual",
            "component_count", "component_total",
        ]
        read_only_fields = ["quantity_is_manual"]

    def get_component_count(self, code):
        return len(code.components.all())

    def get_component_total(self, code):
        return sum(component.quantity for component in code.components.all())

    def validate(self, attrs):
        if self.instance and "job" in attrs and attrs["job"] != self.instance.job:
            raise serializers.ValidationError({"job": "A cost code can't move to another job."})
        return attrs


class CostCodeComponentSerializer(serializers.ModelSerializer):
    # Where the component was completed: the daily report's id and date (or null).
    completed_report = serializers.SerializerMethodField()
    completed_on = serializers.SerializerMethodField()

    class Meta:
        model = CostCodeComponent
        fields = ["id", "cost_code", "name", "quantity", "note", "order", "completed_report", "completed_on"]

    @staticmethod
    def _completion(component):
        try:
            return component.completion
        except DailyComponent.DoesNotExist:
            return None

    def get_completed_report(self, component):
        completion = self._completion(component)
        return completion.report_id if completion else None

    def get_completed_on(self, component):
        completion = self._completion(component)
        return completion.report.date.isoformat() if completion else None

    def validate_cost_code(self, code):
        if not code.is_labor:
            raise serializers.ValidationError("Components belong to labor codes.")
        if self.instance and self._completion(self.instance) and code != self.instance.cost_code:
            raise serializers.ValidationError("This component is completed on a daily report, so it stays on its code.")
        return code


# ---- Daily reports -----------------------------------------------------------

def _leaf_codes(job):
    """The job's labor cost items: the only codes daily hours and quantities can be booked to."""
    codes = list(job.cost_codes.all())
    cbs_values = [code.cbs for code in codes]
    return {
        code.id: code for code in codes
        if code.is_labor and not any(other.startswith(f"{code.cbs}.") for other in cbs_values)
    }


class DailyHoursSerializer(serializers.Serializer):
    employee = serializers.PrimaryKeyRelatedField(queryset=Employee.objects.all())
    cost_code = serializers.PrimaryKeyRelatedField(queryset=CostCode.objects.all())
    hours = serializers.FloatField(min_value=0.01, max_value=24)


class DailyQuantitySerializer(serializers.Serializer):
    cost_code = serializers.PrimaryKeyRelatedField(queryset=CostCode.objects.all())
    quantity = serializers.FloatField()


class DailyReportSerializer(serializers.ModelSerializer):
    hours = DailyHoursSerializer(many=True, required=False)
    equipment = serializers.PrimaryKeyRelatedField(many=True, queryset=Equipment.objects.all(), required=False)
    quantities = DailyQuantitySerializer(many=True, required=False)
    # The components (piles) completed that day.
    components = serializers.PrimaryKeyRelatedField(many=True, queryset=CostCodeComponent.objects.select_related("cost_code"), required=False)

    class Meta:
        model = DailyReport
        fields = ["id", "job", "date", "foreman", "notes", "hours", "equipment", "quantities", "components", "created_at", "updated_at"]
        validators = []  # the one-report-per-day rule is checked below with a clearer message

    def to_representation(self, report):
        return {
            "id": report.id,
            "job": report.job_id,
            "date": report.date.isoformat(),
            "foreman": report.foreman,
            "notes": report.notes,
            "hours": [
                {"employee": row.employee_id, "cost_code": row.cost_code_id, "hours": row.hours, "hourly_cost": row.hourly_cost}
                for row in report.hours.all()
            ],
            "equipment": [row.equipment_id for row in report.equipment.all()],
            "quantities": [{"cost_code": row.cost_code_id, "quantity": row.quantity} for row in report.quantities.all()],
            "components": [row.component_id for row in report.components.all()],
            "total_hours": sum(row.hours for row in report.hours.all()),
            "created_at": report.created_at,
            "updated_at": report.updated_at,
        }

    def validate(self, attrs):
        job = attrs.get("job") or self.instance.job
        report_date = attrs.get("date") or self.instance.date
        if self.instance and job != self.instance.job:
            raise serializers.ValidationError({"job": "A daily report can't move to another job."})
        clash = DailyReport.objects.filter(job=job, date=report_date)
        if self.instance:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError(
                {"date": f"There's already a report for {report_date:%b %d, %Y}. Open it and edit it instead."}
            )

        leaves = _leaf_codes(job)
        employee_ids = set(job.employees.values_list("id", flat=True))
        equipment_ids = set(job.equipment.values_list("id", flat=True))
        errors, seen = [], set()

        for row in attrs.get("hours", []):
            if row["employee"].id not in employee_ids:
                errors.append(f"{row['employee'].name} isn't assigned to job {job.number}.")
            if row["cost_code"].id not in leaves:
                errors.append(f"Cost code {row['cost_code'].wbs} isn't a labor cost item of job {job.number}. Only labor codes can be booked on daily reports.")
            pair = (row["employee"].id, row["cost_code"].id)
            if pair in seen:
                errors.append(f"{row['employee'].name} has two entries for cost code {row['cost_code'].wbs}.")
            seen.add(pair)
        for equipment in attrs.get("equipment", []):
            if equipment.id not in equipment_ids:
                errors.append(f"{equipment.unit_number} isn't assigned to job {job.number}.")
        quantity_codes = set()
        for row in attrs.get("quantities", []):
            if row["cost_code"].id not in leaves:
                errors.append(f"Cost code {row['cost_code'].wbs} isn't a labor cost item of job {job.number}. Only labor codes can be booked on daily reports.")
            if row["cost_code"].id in quantity_codes:
                errors.append(f"Cost code {row['cost_code'].wbs} has two quantities.")
            quantity_codes.add(row["cost_code"].id)
        components = attrs.get("components", [])
        done_elsewhere = dict(
            DailyComponent.objects.filter(component__in=components)
            .exclude(report=self.instance)
            .values_list("component_id", "report__date")
        )
        for component in components:
            if component.cost_code_id not in leaves:
                errors.append(f"{component.name} isn't a component of a labor code of job {job.number}.")
            elif component.id in done_elsewhere:
                errors.append(f"{component.name} ({component.cost_code.wbs}) was already completed on {done_elsewhere[component.id]:%b %d, %Y}.")
        if len({component.id for component in components}) != len(components):
            errors.append("A component is listed twice.")
        if errors:
            raise serializers.ValidationError({"detail": " ".join(dict.fromkeys(errors))})
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        rows = {key: validated_data.pop(key, []) for key in ("hours", "equipment", "quantities", "components")}
        report = DailyReport.objects.create(**validated_data)
        self._save_rows(report, rows)
        return report

    @transaction.atomic
    def update(self, report, validated_data):
        rows = {key: validated_data.pop(key, None) for key in ("hours", "equipment", "quantities", "components")}
        for field, value in validated_data.items():
            setattr(report, field, value)
        report.save()
        self._save_rows(report, rows)
        return report

    def _save_rows(self, report, rows):
        # Rates are copied onto the report so later rate changes don't rewrite past costs.
        if rows["hours"] is not None:
            report.hours.all().delete()
            DailyHours.objects.bulk_create(
                DailyHours(report=report, employee=row["employee"], cost_code=row["cost_code"], hours=row["hours"], hourly_cost=row["employee"].hourly_cost)
                for row in rows["hours"]
            )
        if rows["equipment"] is not None:
            report.equipment.all().delete()
            DailyEquipment.objects.bulk_create(
                DailyEquipment(report=report, equipment=equipment, daily_rate=equipment.daily_rate)
                for equipment in rows["equipment"]
            )
        if rows["quantities"] is not None:
            report.quantities.all().delete()
            DailyQuantity.objects.bulk_create(
                DailyQuantity(report=report, cost_code=row["cost_code"], quantity=row["quantity"])
                for row in rows["quantities"]
                if row["quantity"]
            )
        if rows["components"] is not None:
            report.components.all().delete()
            DailyComponent.objects.bulk_create(DailyComponent(report=report, component=component) for component in rows["components"])


class ManualClaimSerializer(serializers.ModelSerializer):
    class Meta:
        model = ManualClaim
        fields = ["id", "job", "cost_code", "date", "quantity", "cost", "man_hours", "note", "created_at"]

    def validate(self, attrs):
        job = attrs.get("job") or self.instance.job
        code = attrs.get("cost_code") or self.instance.cost_code
        if code.job_id != job.id:
            raise serializers.ValidationError({"cost_code": "That cost code belongs to another job."})
        if not any(attrs.get(name, getattr(self.instance, name, 0) if self.instance else 0) for name in ("quantity", "cost", "man_hours")):
            raise serializers.ValidationError({"detail": "Enter a quantity, a cost or man-hours."})
        return attrs
