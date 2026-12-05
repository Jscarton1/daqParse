import { Outlet } from "react-router"

// The frame shared by the three Pile Insights screens. The header's
// "DAQ Pile Insights" dropdown switches between them (lib/navigation.js);
// <Outlet /> draws whichever one is selected.
export default function PileInsightsLayout() {
  return <Outlet />
}
