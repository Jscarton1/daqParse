import { BrowserRouter, Routes, Route, Navigate } from 'react-router'
import './App.css'
import LoginPage from "@/pages/LoginPage"
import LandingPage from "@/pages/LandingPage"
import PileInsightsLayout from "@/pages/pile-insights/PileInsightsLayout"
import DaqUploadPage from "@/pages/pile-insights/DaqUploadPage"
import CommodityCurvePage from "@/pages/pile-insights/CommodityCurvePage"
import InsightsPage from "@/pages/pile-insights/InsightsPage"
import DashboardPage from "@/pages/costs/DashboardPage"
import EstimatePage from "@/pages/costs/EstimatePage"
import PlanningPage from "@/pages/costs/PlanningPage"
import ExecutionPage from "@/pages/costs/ExecutionPage"
import DailyPlanningPage from "@/pages/DailyPlanningPage"
import BusinessUnitsPage from "@/pages/databases/BusinessUnitsPage"
import EmployeesPage from "@/pages/databases/EmployeesPage"
import EquipmentPage from "@/pages/databases/EquipmentPage"
import CostCodesPage from "@/pages/databases/CostCodesPage"

function RequireLogin({ children }) {
  const token = localStorage.getItem("access")
  return token ? children : <Navigate to="/" replace />
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LoginPage />} />

        {/* Everything inside this route needs a login and shows the header and footer. */}
        <Route
          element={
            <RequireLogin>
              <LandingPage />
            </RequireLogin>
          }
        >
          {/* The login form sends people to /home; start them on Pile Insights. */}
          <Route path="/home" element={<Navigate to="/pile-insights" replace />} />

          <Route path="/pile-insights" element={<PileInsightsLayout />}>
            <Route index element={<Navigate to="/pile-insights/upload" replace />} />
            <Route path="upload" element={<DaqUploadPage />} />
            <Route path="curves" element={<CommodityCurvePage />} />
            <Route path="insights" element={<InsightsPage />} />
          </Route>

          {/* Costs: a dashboard for the overview (?phase=...&unit=...), then one
              page per phase for a single job (/costs/<phase>/<job id>). */}
          <Route path="/costs">
            <Route index element={<Navigate to="/costs/dashboard" replace />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="estimate/:jobId?" element={<EstimatePage />} />
            <Route path="planning/:jobId?" element={<PlanningPage />} />
            <Route path="execution/:jobId?" element={<ExecutionPage />} />
          </Route>

          <Route path="/planning" element={<DailyPlanningPage />} />

          <Route path="/databases">
            <Route index element={<Navigate to="/databases/business-units" replace />} />
            <Route path="business-units" element={<BusinessUnitsPage />} />
            <Route path="employees" element={<EmployeesPage />} />
            <Route path="equipment" element={<EquipmentPage />} />
            <Route path="cost-codes/:jobId?" element={<CostCodesPage />} />
          </Route>
        </Route>

        {/* Any unknown address goes back to the login page. */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
