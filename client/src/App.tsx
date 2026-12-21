import { Routes, Route, Navigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import Layout from "./components/Layout";
import { Psa10Redirect } from "./components/EbayAuctions";
import LoginPage from "./pages/LoginPage";
import { lazy, Suspense } from "react";
const BinderPage = lazy(() => import("./pages/binder/BinderPage"));
const PrivateReportPage = lazy(() => import("./pages/PrivateReportPage"));
const IntelligencePage = lazy(() => import("./pages/IntelligencePage"));
const CollectorPage = lazy(() => import("./pages/CollectorPage"));
import InventoryPage from "./pages/InventoryPage";
import DatabasePage from "./pages/DatabasePage";
import SettingsPage from "./pages/SettingsPage";
import PublicCollectionPage from "./pages/PublicCollectionPage";
import CardDetailPage from "./pages/CardDetailPage";
import MasterSetPage from "./pages/MasterSetPage";
import PriceMoversPage from "./pages/PriceMoversPage";

export default function App() {
  const { user, isLoading, session } = useAuth();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-gray-400 text-lg">Loading...</div>
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/beta/binder-test" element={
        <Suspense fallback={null}><BinderPage key={session?.id} /></Suspense>
      } />
      <Route path="/psa10" element={<Psa10Redirect />} />
      <Route element={<Layout />}>
        <Route path="/database" element={<DatabasePage />} />
        <Route path="/database/:cardId" element={<CardDetailPage />} />
        <Route path="/market-movers" element={<PriceMoversPage />} />
        <Route path="/master-set" element={<MasterSetPage />} />
        <Route path="/collection/:userId" element={<PublicCollectionPage />} />
        <Route path="/intelligence" element={user ? <Suspense fallback={<div className="p-4">Loading market intelligence…</div>}><IntelligencePage /></Suspense> : <Navigate to="/login" replace />} />
        {user ? (
          <>
            <Route path="/inventory" element={<InventoryPage />} />
            <Route path="/collector" element={<Suspense fallback={<div className="p-4">Loading collector workspace…</div>}><CollectorPage /></Suspense>} />
            <Route path="/profile" element={<SettingsPage />} />
            <Route path="/profile/report" element={<Suspense fallback={null}><PrivateReportPage /></Suspense>} />
            <Route path="/settings" element={<Navigate to="/profile" replace />} />
          </>
        ) : (
          <Route path="/login" element={<LoginPage />} />
        )}
        <Route path="*" element={<Navigate to="/database" replace />} />
      </Route>
    </Routes>
  );
}
