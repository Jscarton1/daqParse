"""
The /costs/ API used by the Costs, Daily Planning and Databases pages.

Lists can be narrowed with query parameters, e.g.
    /costs/jobs/?business_unit=2&phase=execution&search=kings
    /costs/employees/?job=5          only people assigned to job 5
    /costs/cost-codes/?job=5
    /costs/daily-reports/?job=5&date=2026-11-20
"""

import hashlib
import json
import re
from collections import Counter
from datetime import date

from django.db import IntegrityError, transaction
from django.db.models import Count, ProtectedError, Q
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from daq.models import Technique

from .excel_import import (
    ExcelImportError,
    cbs_sort_key,
    inspect_workbook,
    job_details,
    read_equipment_sheet,
    read_estimate,
)
from .models import (
    BusinessUnit,
    CostCode,
    CostCodeComponent,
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
from .cost_codes import (
    CostCodeError,
    components_workbook,
    import_components,
    merge_codes,
    merge_suggestions,
    sync_budgets,
)
from .cost_report_excel import cost_report_workbook
from .estimate_templates import template_list
from .helpers import HelperError, calculate, estimate_from_helper, helper_definitions
from .reports import build_cost_codes, cost_report, dashboard, unit_prices
from .serializers import (
    BusinessUnitSerializer,
    CostCodeComponentSerializer,
    CostCodeSerializer,
    DailyReportSerializer,
    EmployeeSerializer,
    EquipmentSerializer,
    EstimateEquipmentSerializer,
    EstimateLineSerializer,
    EstimateSerializer,
    JobSerializer,
    ManualClaimSerializer,
)

MAX_EXCEL_SIZE = 20 * 1024 * 1024  # 20 MB


def date_param(request, name):
    value = request.query_params.get(name)
    if not value:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise ValidationError({name: "Use the format YYYY-MM-DD."})


def excel_response(data, filename):
    response = HttpResponse(data, content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    safe_name = re.sub(r"[^\w .-]+", "_", filename)
    response["Content-Disposition"] = f'attachment; filename="{safe_name}"'
    return response


def read_upload(request):
    uploaded = request.FILES.get("file")
    if not uploaded:
        raise ValidationError({"file": "Choose an .xlsx file."})
    if not uploaded.name.lower().endswith((".xlsx", ".xlsm")):
        raise ValidationError({"file": "Only .xlsx workbooks can be read."})
    if uploaded.size > MAX_EXCEL_SIZE:
        raise ValidationError({"file": "The file is larger than 20 MB."})
    return uploaded, uploaded.read()


class CostsViewSet(viewsets.ModelViewSet):
    """Shared behaviour: login required, and a friendly message when a delete is blocked."""

    permission_classes = [permissions.IsAuthenticated]
    protected_message = "This is still in use, so it can't be deleted."

    def destroy(self, request, *args, **kwargs):
        try:
            return super().destroy(request, *args, **kwargs)
        except ProtectedError:
            return Response({"detail": self.protected_message}, status=status.HTTP_400_BAD_REQUEST)

    def filter_by(self, queryset, **params):
        """Apply ?name=value filters, e.g. filter_by(qs, job="job_id")."""
        for param, field in params.items():
            value = self.request.query_params.get(param)
            if value:
                queryset = queryset.filter(**{field: value})
        return queryset

    def filter_active(self, queryset):
        """?active=true / ?active=false"""
        value = self.request.query_params.get("active")
        if value is None:
            return queryset
        return queryset.filter(active=value.lower() in ("1", "true", "yes"))


class BusinessUnitViewSet(CostsViewSet):
    serializer_class = BusinessUnitSerializer
    protected_message = "This business unit still has jobs, so it can't be deleted."

    def get_queryset(self):
        return BusinessUnit.objects.annotate(job_count=Count("jobs"))


class JobViewSet(CostsViewSet):
    serializer_class = JobSerializer

    def get_queryset(self):
        jobs = Job.objects.select_related("business_unit", "details_verified_by").prefetch_related(
            "estimates__lines", "estimates__equipment_items"
        )
        jobs = self.filter_by(jobs, business_unit="business_unit_id", phase="phase", status="status")
        search = self.request.query_params.get("search")
        if search:
            jobs = jobs.filter(
                Q(number__icontains=search) | Q(job_number__icontains=search) | Q(name__icontains=search)
            )
        return jobs

    @action(detail=True, methods=["get"], url_path="cost-report")
    def cost_report(self, request, pk=None):
        return Response(cost_report(self.get_object(), date_param(request, "from"), date_param(request, "to")))

    @action(detail=False, methods=["post"], url_path="inspect-sheet", parser_classes=[MultiPartParser])
    def inspect_sheet(self, request):
        """Step 1 of "Upload job sheet": what the workbook says about the job.

        Returns the job's details found in the sheet headers (with the cell each
        came from, or value None when not found), a suggested business unit
        (a unit named in the sheet's title), the estimate sheets, and the job
        that already has this bid number, if any.
        """
        _, data = read_upload(request)
        try:
            sheets = inspect_workbook(data)
        except ExcelImportError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)

        fields = job_details(sheets)
        titles = " ".join(sheet["header"].get("title", {}).get("value", "") for sheet in sheets).upper()
        # The longest matching name wins, so "Goettle Grouting" beats a unit called "Goettle".
        units = sorted(BusinessUnit.objects.all(), key=lambda unit: -len(unit.name))
        unit = next((unit for unit in units if unit.name.upper() in titles), None)
        number = fields["number"]["value"]
        existing = Job.objects.filter(number__iexact=number).first() if number else None
        return Response({
            "fields": fields,
            "business_unit": {"id": unit.id, "name": unit.name} if unit else None,
            "sheets": [{key: value for key, value in sheet.items() if key != "header"} for sheet in sheets],
            "existing_job": {"id": existing.id, "label": str(existing)} if existing else None,
        })

    @action(detail=False, methods=["post"], url_path="from-sheet", parser_classes=[MultiPartParser])
    def from_sheet(self, request):
        """Step 2 of "Upload job sheet": create the job and its estimates in one go.

        Form fields: file; the job's number, name, business_unit, client,
        location, estimator, bid_date; sheets, a JSON list of
        {"name": sheet name, "technique": technique, "verified": true} to load
        as estimates; and verified=true. Everything read from the sheet has to
        be checked by a person first, so "verified" must be sent for the job's
        details and for each sheet's technique. Nothing is saved unless every
        part succeeds.
        """
        uploaded, data = read_upload(request)
        try:
            chosen = json.loads(request.data.get("sheets") or "[]")
            names = [item["name"] for item in chosen]
        except (ValueError, TypeError, KeyError):
            raise ValidationError({"sheets": "Send the sheets as a list of {name, technique, verified}."})
        if not chosen:
            raise ValidationError({"sheets": "Choose at least one estimate sheet to load."})
        if any(item.get("technique") not in Technique.values for item in chosen):
            raise ValidationError({"sheets": "Choose a technique for every sheet."})
        if request.data.get("verified") != "true":
            raise ValidationError({"verified": "Check every detail read from the sheet before creating the job."})
        if not all(item.get("verified") is True for item in chosen):
            raise ValidationError({"sheets": "Check the technique of every sheet before creating the job."})

        fields = ("number", "name", "business_unit", "client", "location", "estimator", "bid_date")
        job_data = {field: request.data.get(field, "") for field in fields}
        job_data["bid_date"] = job_data["bid_date"] or None
        job_form = JobSerializer(data=job_data)
        job_form.is_valid(raise_exception=True)

        try:
            sheet_data = {name: read_estimate(data, name) for name in names}
        except ExcelImportError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)

        sha256 = hashlib.sha256(data).hexdigest()
        with transaction.atomic():
            job = job_form.save(details_verified_by=request.user, details_verified_at=timezone.now())
            for item in chosen:
                create_estimate_from_sheet(
                    job, item["technique"], item["name"], sheet_data[item["name"]], sha256, uploaded, request.user
                )
        return Response(JobSerializer(self.get_queryset().get(pk=job.pk)).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"], url_path="cost-report-excel")
    def cost_report_excel(self, request, pk=None):
        """The cost report as an editable .xlsx (typed-in numbers + live formulas)."""
        job = self.get_object()
        report = cost_report(job, date_param(request, "from"), date_param(request, "to"))
        return excel_response(cost_report_workbook(report), f"{job.job_number or job.number} Cost Report.xlsx")

    @action(detail=True, methods=["get"], url_path="merge-suggestions")
    def merge_suggestions(self, request, pk=None):
        """Common cost codes to merge before the job moves to Execution."""
        return Response(merge_suggestions(self.get_object()))

    @action(detail=True, methods=["post"], url_path="merge-cost-codes", parser_classes=[JSONParser])
    def merge_cost_codes(self, request, pk=None):
        """Body: {"groups": [{"code_ids": [...], "description": "...", "unit": "...", "quantity": n}]}."""
        try:
            merged = merge_codes(self.get_object(), request.data.get("groups") or [])
        except CostCodeError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"detail": f"Merged {merged} group(s) of cost codes.", "merged": merged})

    @action(detail=True, methods=["get"], url_path="components-template")
    def components_template(self, request, pk=None):
        """The labor components (piles) of the job as a fill-in .xlsx."""
        job = self.get_object()
        return excel_response(components_workbook(job), f"{job.job_number or job.number} Labor Components.xlsx")

    @action(detail=True, methods=["post"], url_path="components-import", parser_classes=[MultiPartParser])
    def components_import(self, request, pk=None):
        """Read a filled-in components template (form field "file")."""
        _, data = read_upload(request)
        try:
            result = import_components(self.get_object(), data)
        except CostCodeError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({**result, "detail": f"Loaded {result['components']} component(s) for {result['codes']} labor code(s)."})

    @action(detail=True, methods=["post"], url_path="build-cost-codes")
    def build_cost_codes(self, request, pk=None):
        job = self.get_object()
        try:
            count = build_cost_codes(job)
        except ValueError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"detail": f"Built {count} cost codes from the estimates.", "count": count})


def create_estimate_from_sheet(job, technique, sheet, sheet_data, sha256, uploaded, user, title=""):
    """Save one sheet of an Excel estimate (already read by read_estimate) as an Estimate with its lines."""
    estimate = Estimate.objects.create(
        job=job,
        technique=technique,
        template=template_for(technique),
        title=(title or sheet)[:255],
        source_sheet=sheet,
        source_sha256=sha256,
        header=sheet_data["header"],
        job_quantities=sheet_data["job_quantities"],
        crew=sheet_data["crew"],
        labor_markup=sheet_data["labor_markup"],
        sales_tax_pct=sheet_data["sales_tax_pct"],
        margin_pct=sheet_data["margin_pct"],
        bond_pct=sheet_data["bond_pct"],
        sheet_totals=sheet_data["sheet_totals"],
        import_warnings=sheet_data["warnings"],
        uploaded_by=user,
    )
    EstimateLine.objects.bulk_create(
        EstimateLine(estimate=estimate, order=index, **{k: v for k, v in line.items() if k != "row"})
        for index, line in enumerate(sheet_data["lines"])
    )
    uploaded.seek(0)
    estimate.source_file.save(f"{job.number}-{uploaded.name}", uploaded, save=True)
    return estimate


class EstimateViewSet(CostsViewSet):
    serializer_class = EstimateSerializer
    parser_classes = [JSONParser, MultiPartParser]

    def get_queryset(self):
        estimates = Estimate.objects.prefetch_related("lines", "equipment_items__equipment")
        return self.filter_by(estimates, job="job_id")

    def perform_create(self, serializer):
        serializer.save(uploaded_by=self.request.user)

    def perform_update(self, serializer):
        sync_budgets(serializer.save())

    @action(detail=False, methods=["get"])
    def templates(self, request):
        """The company templates a blank estimate can start from (and the helper-made ones)."""
        return Response(template_list())

    @action(detail=False, methods=["post"], url_path="from-helper", parser_classes=[JSONParser])
    def from_helper(self, request):
        """Create an estimate from the soil mixing or jet grout calculator.

        Body: {"job", "title", "method": "soil_mixing" | "jet_grouting",
               "options": {...}, "columns": [{field: value}, ...], "prices": {...}}
        The calculation is run again here, so the estimate matches the inputs.
        """
        try:
            job = Job.objects.get(pk=request.data.get("job"))
        except (Job.DoesNotExist, ValueError, TypeError):
            raise ValidationError({"job": "Choose a job."})
        method = request.data.get("method")
        if method not in ("soil_mixing", "jet_grouting"):
            raise ValidationError({"method": "Use soil_mixing or jet_grouting."})
        try:
            calculation = calculate(method, request.data)
            content = estimate_from_helper(method, calculation, request.data.get("prices") or {})
        except HelperError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)

        technique = Technique.SOIL_MIXING if method == "soil_mixing" else Technique.JET_GROUTING
        with transaction.atomic():
            estimate = Estimate.objects.create(
                job=job,
                technique=technique,
                template=template_for(technique),
                title=(request.data.get("title") or Technique(technique).label)[:255],
                header={
                    "helper": method,
                    "options": calculation["options"],
                    "types": calculation["types"],
                    "inputs": calculation["columns"],
                    "totals": calculation["totals"],
                },
                job_quantities=content["job_quantities"],
                crew=content["crew"],
                labor_markup=content["labor_markup"],
                sales_tax_pct=content["sales_tax_pct"],
                margin_pct=content["margin_pct"],
                bond_pct=content["bond_pct"],
                uploaded_by=request.user,
            )
            EstimateLine.objects.bulk_create(
                EstimateLine(estimate=estimate, order=index, **line) for index, line in enumerate(content["lines"])
            )
        estimate = self.get_queryset().get(pk=estimate.pk)
        return Response(self.get_serializer(estimate).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser])
    def inspect(self, request):
        """Which sheets of a workbook are estimates. Step 1 of an upload."""
        _, data = read_upload(request)
        try:
            return Response({"sheets": inspect_workbook(data)})
        except ExcelImportError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser])
    def upload(self, request):
        """Create an estimate from one sheet: form fields job, technique, sheet, file, verified=true (title optional).

        The technique is suggested from the sheet's name, so a person has to
        confirm it (verified=true) before the sheet is loaded.
        """
        uploaded, data = read_upload(request)
        try:
            job = Job.objects.get(pk=request.data.get("job"))
        except (Job.DoesNotExist, ValueError, TypeError):
            raise ValidationError({"job": "Choose a job."})
        technique = request.data.get("technique")
        if technique not in Technique.values:
            raise ValidationError({"technique": "Choose a technique."})
        if request.data.get("verified") != "true":
            raise ValidationError({"verified": "Check the sheet's technique before loading it."})
        sheet = request.data.get("sheet", "")
        sha256 = hashlib.sha256(data).hexdigest()

        earlier = Estimate.objects.filter(job=job, source_sha256=sha256, source_sheet=sheet).first()
        if earlier:
            return Response(
                {"detail": f'The sheet "{sheet}" of this file is already loaded for job {job.number} as "{earlier.title}".'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            sheet_data = read_estimate(data, sheet)
        except ExcelImportError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                estimate = create_estimate_from_sheet(
                    job, technique, sheet, sheet_data, sha256, uploaded, request.user, request.data.get("title")
                )
        except IntegrityError:
            return Response({"detail": "This sheet was just loaded by another upload."}, status=status.HTTP_400_BAD_REQUEST)

        estimate = self.get_queryset().get(pk=estimate.pk)
        return Response(self.get_serializer(estimate).data, status=status.HTTP_201_CREATED)


class EstimateLineViewSet(CostsViewSet):
    serializer_class = EstimateLineSerializer

    def get_queryset(self):
        return self.filter_by(EstimateLine.objects.select_related("estimate"), estimate="estimate_id")

    def perform_update(self, serializer):
        sync_budgets(serializer.save().estimate)


class EstimateEquipmentViewSet(CostsViewSet):
    serializer_class = EstimateEquipmentSerializer

    def get_queryset(self):
        items = EstimateEquipment.objects.select_related("estimate", "equipment")
        return self.filter_by(items, estimate="estimate_id")

    def perform_update(self, serializer):
        sync_budgets(serializer.save().estimate)


class EquipmentViewSet(CostsViewSet):
    serializer_class = EquipmentSerializer
    protected_message = "This equipment is used in estimates or daily reports. Mark it inactive instead."

    def get_queryset(self):
        equipment = Equipment.objects.prefetch_related("jobs")
        equipment = self.filter_active(self.filter_by(equipment, job="jobs__id"))
        search = self.request.query_params.get("search")
        if search:
            equipment = equipment.filter(Q(unit_number__icontains=search) | Q(description__icontains=search))
        return equipment

    @action(detail=False, methods=["post"], url_path="import", parser_classes=[MultiPartParser])
    def import_list(self, request):
        """Load or update the equipment list from a GEC-style workbook (matched on unit #)."""
        _, data = read_upload(request)
        try:
            sheet, items = read_equipment_sheet(data)
        except ExcelImportError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)
        # A unit number listed twice in the file: the later row wins, and we say so.
        by_unit = {item["unit_number"]: item for item in items}
        counts = Counter(item["unit_number"] for item in items)
        repeated = sorted(unit for unit, count in counts.items() if count > 1)

        created = updated = 0
        with transaction.atomic():
            for unit_number, item in by_unit.items():
                fields = {key: value for key, value in item.items() if key != "unit_number"}
                fields["description"] = (fields.get("description") or unit_number)[:255]
                _, was_created = Equipment.objects.update_or_create(unit_number=unit_number, defaults=fields)
                created += was_created
                updated += not was_created
        return Response({"sheet": sheet, "created": created, "updated": updated, "repeated_unit_numbers": repeated})


class EmployeeViewSet(CostsViewSet):
    serializer_class = EmployeeSerializer
    protected_message = "This person has hours on daily reports. Mark them inactive instead."

    def get_queryset(self):
        employees = Employee.objects.prefetch_related("jobs")
        employees = self.filter_active(self.filter_by(employees, job="jobs__id"))
        search = self.request.query_params.get("search")
        if search:
            employees = employees.filter(Q(name__icontains=search) | Q(employee_number__icontains=search))
        return employees


class CostCodeViewSet(CostsViewSet):
    serializer_class = CostCodeSerializer
    protected_message = "Time, quantities or claims are booked to this cost code, so it can't be deleted."

    def get_queryset(self):
        return self.filter_by(CostCode.objects.prefetch_related("components"), job="job_id")

    def list(self, request, *args, **kwargs):
        codes = sorted(self.get_queryset(), key=lambda code: (code.job_id, cbs_sort_key(code.cbs)))
        return Response(self.get_serializer(codes, many=True).data)


class CostCodeComponentViewSet(CostsViewSet):
    """Pieces of a labor code's quantity (usually piles). ?cost_code=5 or ?job=2."""

    serializer_class = CostCodeComponentSerializer
    protected_message = "This component is completed on a daily report. Take it off that report before deleting it."

    def get_queryset(self):
        components = CostCodeComponent.objects.select_related("cost_code", "completion__report")
        return self.filter_by(components, cost_code="cost_code_id", job="cost_code__job_id")


class DailyReportViewSet(CostsViewSet):
    serializer_class = DailyReportSerializer

    def get_queryset(self):
        reports = DailyReport.objects.prefetch_related("hours", "equipment", "quantities", "components")
        reports = self.filter_by(reports, job="job_id", date="date")
        start, end = date_param(self.request, "from"), date_param(self.request, "to")
        if start:
            reports = reports.filter(date__gte=start)
        if end:
            reports = reports.filter(date__lte=end)
        return reports

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


class ManualClaimViewSet(CostsViewSet):
    serializer_class = ManualClaimSerializer

    def get_queryset(self):
        return self.filter_by(ManualClaim.objects.select_related("cost_code"), job="job_id")

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


class DashboardView(APIView):
    """GET /costs/dashboard/?phase=estimate&business_unit=2&from=2026-01-01&to=2026-12-31"""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        phase = request.query_params.get("phase", "estimate")
        try:
            return Response(dashboard(
                phase,
                request.query_params.get("business_unit") or None,
                date_param(request, "from"),
                date_param(request, "to"),
            ))
        except ValueError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)


class UnitPricesView(APIView):
    """GET /costs/dashboard/unit-prices/?business_unit=2&from=2026-01-01&to=2026-12-31

    Every estimate's job quantities and totals, for the dashboard's unit price
    comparison ($ per unit against total quantity, job by job).
    """

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(unit_prices(
            request.query_params.get("business_unit") or None,
            date_param(request, "from"),
            date_param(request, "to"),
        ))


class HelperDefinitionsView(APIView):
    """GET /costs/helpers/: the fields of the soil mixing and jet grout helper forms."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(helper_definitions())


class HelperCalculationView(APIView):
    """POST /costs/helpers/soil-mixing/ and /costs/helpers/jet-grouting/
    Body: {"options": {...}, "columns": [{field: value}, ...]} (one entry per column type).
    Returns the results table: {"types", "rows": [{"group", "label", "unit", "values", "total"}], "totals", ...}."""

    permission_classes = [permissions.IsAuthenticated]
    method = None

    def post(self, request):
        try:
            calculation = calculate(self.method, request.data)
        except HelperError as error:
            return Response({"detail": str(error)}, status=status.HTTP_400_BAD_REQUEST)
        return Response(calculation)
