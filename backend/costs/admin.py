from django.contrib import admin

from .models import (
    BusinessUnit,
    CostCode,
    DailyReport,
    Employee,
    Equipment,
    Estimate,
    EstimateEquipment,
    EstimateLine,
    Job,
    ManualClaim,
)


@admin.register(BusinessUnit)
class BusinessUnitAdmin(admin.ModelAdmin):
    search_fields = ["name"]


@admin.register(Job)
class JobAdmin(admin.ModelAdmin):
    list_display = ["number", "job_number", "name", "business_unit", "phase", "status", "bid_date"]
    list_filter = ["business_unit", "phase", "status"]
    search_fields = ["number", "job_number", "name", "client"]


class EstimateLineInline(admin.TabularInline):
    model = EstimateLine
    extra = 0
    fields = ["section", "description", "unit", "quantity", "labor", "material", "equipment", "sub", "misc", "cost_code"]
    raw_id_fields = ["cost_code"]


@admin.register(Estimate)
class EstimateAdmin(admin.ModelAdmin):
    list_display = ["job", "title", "technique", "template", "created_at"]
    list_filter = ["technique", "template"]
    inlines = [EstimateLineInline]


@admin.register(EstimateEquipment)
class EstimateEquipmentAdmin(admin.ModelAdmin):
    list_display = ["estimate", "equipment", "count", "duration", "rate_basis", "rate"]


@admin.register(Equipment)
class EquipmentAdmin(admin.ModelAdmin):
    list_display = ["unit_number", "description", "daily_rate", "weekly_rate", "monthly_rate", "owner", "active"]
    list_filter = ["owner", "active", "type_code"]
    search_fields = ["unit_number", "description", "model_number", "serial_number"]
    filter_horizontal = ["jobs"]


@admin.register(Employee)
class EmployeeAdmin(admin.ModelAdmin):
    list_display = ["name", "employee_number", "craft", "hourly_cost", "active"]
    list_filter = ["craft", "active"]
    search_fields = ["name", "employee_number"]
    filter_horizontal = ["jobs"]


@admin.register(CostCode)
class CostCodeAdmin(admin.ModelAdmin):
    list_display = ["job", "cbs", "wbs", "description", "unit", "is_labor", "budget_cost", "planned_qty", "planned_unit_cost"]
    list_filter = ["job", "is_labor"]
    search_fields = ["wbs", "description"]


@admin.register(DailyReport)
class DailyReportAdmin(admin.ModelAdmin):
    list_display = ["job", "date", "foreman"]
    list_filter = ["job"]
    date_hierarchy = "date"


@admin.register(ManualClaim)
class ManualClaimAdmin(admin.ModelAdmin):
    list_display = ["job", "cost_code", "date", "quantity", "cost", "man_hours"]
    list_filter = ["job"]
