from django.urls import include, path
from rest_framework import routers

from . import views

# Each register() line gives a list address (e.g. /costs/jobs/) and a
# per-item address (e.g. /costs/jobs/5/).
router = routers.DefaultRouter()
router.register("business-units", views.BusinessUnitViewSet, basename="business-unit")
router.register("jobs", views.JobViewSet, basename="job")
router.register("estimates", views.EstimateViewSet, basename="estimate")
router.register("estimate-lines", views.EstimateLineViewSet, basename="estimate-line")
router.register("estimate-equipment", views.EstimateEquipmentViewSet, basename="estimate-equipment")
router.register("equipment", views.EquipmentViewSet, basename="equipment")
router.register("employees", views.EmployeeViewSet, basename="employee")
router.register("cost-codes", views.CostCodeViewSet, basename="cost-code")
router.register("cost-code-components", views.CostCodeComponentViewSet, basename="cost-code-component")
router.register("daily-reports", views.DailyReportViewSet, basename="daily-report")
router.register("manual-claims", views.ManualClaimViewSet, basename="manual-claim")

urlpatterns = [
    path("dashboard/", views.DashboardView.as_view()),
    path("dashboard/unit-prices/", views.UnitPricesView.as_view()),
    path("helpers/", views.HelperDefinitionsView.as_view()),
    path("helpers/soil-mixing/", views.HelperCalculationView.as_view(method="soil_mixing")),
    path("helpers/jet-grouting/", views.HelperCalculationView.as_view(method="jet_grouting")),
    path("", include(router.urls)),
]
