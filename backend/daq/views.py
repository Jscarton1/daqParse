import re

from django.db.models import Count
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import permissions, status
from rest_framework.exceptions import ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from costs.models import BusinessUnit, Job

from .importer import import_file
from .insights import (
    commodity_curve,
    excel_workbook,
    pile_facts,
    reading_tables,
    table_json,
    timing_insights,
)
from .models import FileFormat, Pile, Project, Technique
from .parsers import EXTENSION_FORMATS
from .serializers import ForecastSettingsSerializer, ProjectSerializer, UploadFormSerializer


class DaqOptionsView(APIView):
    """GET /daq/options/: the choices the upload and insights pages need to draw themselves."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        projects = Project.objects.select_related("business_unit").annotate(pile_count=Count("piles"))
        # Won jobs (Costs) carry the same 5-6 digit number as their DAQ project.
        jobs = Job.objects.exclude(job_number=None).select_related("business_unit")
        job_names = {job.job_number: job.name for job in jobs}
        return Response({
            "techniques": [{"value": value, "label": label} for value, label in Technique.choices],
            "file_formats": [
                {"extension": extension, "label": FileFormat(file_format).label}
                for extension, file_format in EXTENSION_FORMATS.items()
            ],
            "business_units": [{"id": unit.id, "name": unit.name} for unit in BusinessUnit.objects.all()],
            "projects": ProjectSerializer(projects, many=True, context={"job_names": job_names}).data,
            "jobs": [
                {
                    "job_number": job.job_number,
                    "name": job.name,
                    "business_unit": job.business_unit_id,
                    "business_unit_name": job.business_unit.name,
                }
                for job in jobs
            ],
        })


class DaqUploadView(APIView):
    """POST /daq/upload/: a form with project_number, technique, business_unit and one or more files."""

    permission_classes = [permissions.IsAuthenticated]
    parser_classes = [MultiPartParser]

    def post(self, request):
        form = UploadFormSerializer(data=request.data)
        form.is_valid(raise_exception=True)  # sends a 400 with the problems if invalid

        files = request.FILES.getlist("files")
        if not files:
            return Response({"detail": "No files were sent."}, status=status.HTTP_400_BAD_REQUEST)

        project_number = form.validated_data["project_number"]
        technique = form.validated_data["technique"]
        business_unit = form.validated_data["business_unit"]
        results = [
            import_file(uploaded, project_number, technique, request.user, business_unit)
            for uploaded in files
        ]

        return Response({
            "project_number": project_number,
            "technique": technique,
            "technique_label": Technique(technique).label,
            "business_unit": business_unit.id,
            "business_unit_name": business_unit.name,
            "results": results,
        })


def scoped_piles(request):
    """The piles a page asked for: ?business_unit=<id> and/or ?project=<number>; neither = the whole company."""
    piles = Pile.objects.all()
    unit = request.query_params.get("business_unit")
    project = request.query_params.get("project")
    if unit:
        if not unit.isdigit():
            raise ValidationError({"business_unit": "Must be a business unit id."})
        piles = piles.filter(project__business_unit_id=int(unit))
    if project:
        piles = piles.filter(project__number=project)
    return piles


class TimingInsightsView(APIView):
    """GET /daq/insights/timing/?business_unit=&project=: pile timing averages (see insights.py)."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        return Response(timing_insights(scoped_piles(request)))


class CommodityCurveView(APIView):
    """/daq/projects/<number>/curve/

    GET: the project's piles per day and running total, plus its forecast
    settings. PATCH: save the forecast settings (target, optimistic and
    pessimistic piles per day, work days per week).
    """

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, number):
        project = get_object_or_404(Project.objects.select_related("business_unit"), number=number)
        job_name = Job.objects.filter(job_number=number).values_list("name", flat=True).first()
        return Response({
            "project": {
                "number": project.number,
                "name": job_name or project.name,
                "business_unit_name": project.business_unit.name if project.business_unit else "",
            },
            "settings": ForecastSettingsSerializer(project).data,
            **commodity_curve(project),
        })

    def patch(self, request, number):
        project = get_object_or_404(Project, number=number)
        form = ForecastSettingsSerializer(project, data=request.data, partial=True)
        form.is_valid(raise_exception=True)
        form.save()
        return Response(form.data)


class PileDataView(APIView):
    """GET /daq/piles/<id>/?limit=1000: one pile's details and its readings as tables.

    limit caps the rows sent per table so the page stays quick; the Excel
    file always has every row.
    """

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        pile = get_object_or_404(Pile.objects.select_related("project__business_unit"), pk=pk)
        try:
            limit = min(max(int(request.query_params.get("limit", 1000)), 1), 20000)
        except ValueError:
            raise ValidationError({"limit": "Must be a whole number."})

        return Response({
            "pile": {
                "id": pile.id,
                "name": pile.name,
                "project": pile.project.number,
                "technique": pile.technique,
                "technique_label": pile.get_technique_display(),
            },
            "facts": [{"label": label, "value": value} for label, value in pile_facts(pile)],
            "tables": [table_json(table, limit) for table in reading_tables(pile)],
        })


class PileExcelView(APIView):
    """GET /daq/piles/<id>/excel/: the pile's details and readings as an Excel file."""

    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, pk):
        pile = get_object_or_404(Pile.objects.select_related("project__business_unit"), pk=pk)
        filename = re.sub(r"[^\w.-]+", "_", f"{pile.project.number}_{pile.name}") + ".xlsx"
        response = HttpResponse(
            excel_workbook(pile),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        response["Content-Disposition"] = f'attachment; filename="{filename}"'
        return response
