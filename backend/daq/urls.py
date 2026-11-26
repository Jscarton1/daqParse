from django.urls import path

from .views import (
    CommodityCurveView,
    DaqOptionsView,
    DaqUploadView,
    PileDataView,
    PileExcelView,
    TimingInsightsView,
)

urlpatterns = [
    path("options/", DaqOptionsView.as_view()),
    path("upload/", DaqUploadView.as_view()),
    path("insights/timing/", TimingInsightsView.as_view()),
    path("projects/<str:number>/curve/", CommodityCurveView.as_view()),
    path("piles/<int:pk>/", PileDataView.as_view()),
    path("piles/<int:pk>/excel/", PileExcelView.as_view()),
]
