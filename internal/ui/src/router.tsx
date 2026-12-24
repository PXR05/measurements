import React, { Suspense } from "react";
import { Navigate, createBrowserRouter } from "react-router-dom";
import type { QueryClient } from "@tanstack/react-query";
import { apiFetch } from "./lib/api";
import type { Rig } from "./model";
import { AppProvider, WorkspaceShell } from "./components/AppShell";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LabGate } from "./components/LabGate";
import { LoadingState } from "./components/ui";
import { HomePage } from "./pages/HomePage";
import { OverviewPage } from "./pages/OverviewPage";
import { NotFoundPage } from "./pages/NotFoundPage";

const loadExplorer = () => import("./pages/ExplorerPage");
const loadCompare = () => import("./pages/ComparePage");
const loadAnalysis = () => import("./pages/AnalysisPage");
const loadAnalysisDetail = () => import("./pages/AnalysisDetailPage");
const loadResearch = () => import("./pages/ResearchPage");
const loadQuality = () => import("./pages/QualityPage");
const loadRecommendations = () => import("./pages/RecommendationsPage");
const loadEq = () => import("./pages/eq/EqPage");
const loadManageLayout = () => import("./pages/manage/ManageLayout");
const loadJobs = () => import("./pages/manage/JobsPage");
const loadSnapshots = () => import("./pages/manage/SnapshotsPage");
const loadCache = () => import("./pages/manage/CachePage");
const loadSimpleManage = () => import("./pages/manage/SimpleManagePages");
const loadHelp = () => import("./pages/help/HelpPages");

const prefetched = new Set<string>();

export function prefetchRoute(path: string, qc: QueryClient, rig: Rig) {
  if (!prefetched.has(path)) {
    prefetched.add(path);
    if (path.startsWith("/explorer") || path.startsWith("/models/")) loadExplorer();
    else if (path.startsWith("/compare")) loadCompare();
    else if (path.startsWith("/analysis")) loadAnalysis();
    else if (path.startsWith("/research")) loadResearch();
    else if (path.startsWith("/quality")) loadQuality();
    else if (path.startsWith("/recommendations")) loadRecommendations();
    else if (path.startsWith("/eq")) loadEq();
    else if (path.startsWith("/manage")) {
      loadManageLayout();
      loadJobs();
    } else if (path.startsWith("/help")) loadHelp();
  }

  if (path === "/overview") {
    void qc.query({
      queryKey: ["dashboard"],
      queryFn: ({ signal }) => apiFetch("/api/v1/dashboard", { signal }),
      staleTime: Infinity,
    }).catch(() => {});
  } else if (path === "/analysis") {
    void qc.query({
      queryKey: ["analytics", ""],
      queryFn: ({ signal }) => apiFetch("/api/v1/analytics", { signal }),
      staleTime: Infinity,
    }).catch(() => {});
  } else if (path === "/quality") {
    void qc.query({
      queryKey: ["fetch", `/api/v1/quality?rig=${rig}`],
      queryFn: ({ signal }) => apiFetch(`/api/v1/quality?rig=${rig}`, { signal }),
      staleTime: Infinity,
    }).catch(() => {});
  } else if (
    path === "/explorer" ||
    path === "/compare" ||
    path === "/research" ||
    path === "/recommendations" ||
    path === "/eq"
  ) {
    void qc.query({
      queryKey: ["library", rig],
      queryFn: ({ signal }) => apiFetch(`/api/v1/library?rig=${rig}`, { signal }),
      staleTime: Infinity,
    }).catch(() => {});
  }
}

const ExplorerPage = React.lazy(() =>
  loadExplorer().then((m) => ({ default: m.ExplorerPage })),
);
const ProfilePage = React.lazy(() =>
  loadExplorer().then((m) => ({ default: m.ProfilePage })),
);
const ComparePage = React.lazy(() =>
  loadCompare().then((m) => ({ default: m.ComparePage })),
);
const AnalysisPage = React.lazy(() =>
  loadAnalysis().then((m) => ({ default: m.AnalysisPage })),
);
const AnalysisDetailPage = React.lazy(() =>
  loadAnalysisDetail().then((m) => ({ default: m.AnalysisDetailPage })),
);
const ResearchPage = React.lazy(() =>
  loadResearch().then((m) => ({ default: m.ResearchPage })),
);
const QualityPage = React.lazy(() =>
  loadQuality().then((m) => ({ default: m.QualityPage })),
);
const RecommendationsPage = React.lazy(() =>
  loadRecommendations().then((m) => ({ default: m.RecommendationsPage })),
);
const EqPage = React.lazy(() =>
  loadEq().then((m) => ({ default: m.EqPage })),
);
const ManageLayout = React.lazy(() =>
  loadManageLayout().then((m) => ({ default: m.ManageLayout })),
);
const JobsPage = React.lazy(() =>
  loadJobs().then((m) => ({ default: m.JobsPage })),
);
const SnapshotsPage = React.lazy(() =>
  loadSnapshots().then((m) => ({ default: m.SnapshotsPage })),
);
const CachePage = React.lazy(() =>
  loadCache().then((m) => ({ default: m.CachePage })),
);
const SchedulePage = React.lazy(() =>
  loadSimpleManage().then((m) => ({ default: m.SchedulePage })),
);
const ReviewPage = React.lazy(() =>
  loadSimpleManage().then((m) => ({ default: m.ReviewPage })),
);
const CurationPage = React.lazy(() =>
  loadSimpleManage().then((m) => ({ default: m.CurationPage })),
);
const SourcesPage = React.lazy(() =>
  loadSimpleManage().then((m) => ({ default: m.SourcesPage })),
);
const RunsPage = React.lazy(() =>
  loadSimpleManage().then((m) => ({ default: m.RunsPage })),
);
const SettingsPage = React.lazy(() =>
  loadSimpleManage().then((m) => ({ default: m.SettingsPage })),
);
const AuditPage = React.lazy(() =>
  loadSimpleManage().then((m) => ({ default: m.AuditPage })),
);
const HelpLandingPage = React.lazy(() =>
  loadHelp().then((m) => ({ default: m.HelpLandingPage })),
);
const FaqPage = React.lazy(() =>
  loadHelp().then((m) => ({ default: m.FaqPage })),
);
const GlossaryPage = React.lazy(() =>
  loadHelp().then((m) => ({ default: m.GlossaryPage })),
);
const MethodologyPage = React.lazy(() =>
  loadHelp().then((m) => ({ default: m.MethodologyPage })),
);

function lazyEl(el: React.ReactNode, needsLab = false) {
  return (
    <Suspense fallback={<LoadingState label="Loading view…" />}>
      {needsLab ? <LabGate>{el}</LabGate> : el}
    </Suspense>
  );
}

export const router = createBrowserRouter([
  {
    path: "/",
    element: (
      <ErrorBoundary>
        <AppProvider />
      </ErrorBoundary>
    ),
    errorElement: <NotFoundPage />,
    children: [
      { index: true, element: <HomePage /> },
      {
        element: <WorkspaceShell />,
        children: [
          { path: "overview", element: <OverviewPage /> },
          { path: "explorer", element: lazyEl(<ExplorerPage />, true) },
          { path: "models/:id", element: lazyEl(<ProfilePage />, true) },
          { path: "compare", element: lazyEl(<ComparePage />, true) },

          { path: "analysis", element: lazyEl(<AnalysisPage />) },
          { path: "analysis/frequency-response", element: lazyEl(<AnalysisDetailPage kind="frequency-response" />) },
          { path: "analysis/tuning", element: lazyEl(<AnalysisDetailPage kind="tuning" />, true) },
          { path: "analysis/price", element: lazyEl(<AnalysisDetailPage kind="price" />) },
          { path: "analysis/brands", element: lazyEl(<AnalysisDetailPage kind="brands" />) },
          { path: "analysis/sources", element: lazyEl(<AnalysisDetailPage kind="sources" />) },
          { path: "analysis/spread", element: lazyEl(<AnalysisDetailPage kind="spread" />) },
          { path: "analysis/distributions", element: lazyEl(<AnalysisDetailPage kind="distributions" />) },
          { path: "analysis/alternatives", element: lazyEl(<AnalysisDetailPage kind="alternatives" />) },
          { path: "analysis/outliers", element: lazyEl(<AnalysisDetailPage kind="outliers" />) },

          { path: "research", element: lazyEl(<ResearchPage section="hub" />, true) },
          { path: "research/clusters", element: lazyEl(<ResearchPage section="clusters" />, true) },
          { path: "research/brand-fingerprints", element: lazyEl(<ResearchPage section="brand-fingerprints" />, true) },
          { path: "research/price-diversity", element: lazyEl(<ResearchPage section="price-diversity" />, true) },
          { path: "research/rig-correlation", element: lazyEl(<ResearchPage section="rig-correlation" />, true) },

          { path: "quality", element: lazyEl(<QualityPage section="hub" />, true) },
          { path: "quality/channel-imbalance", element: lazyEl(<QualityPage section="channel-imbalance" />, true) },
          { path: "quality/source-agreement", element: lazyEl(<QualityPage section="source-agreement" />, true) },
          { path: "quality/measurement-confidence", element: lazyEl(<QualityPage section="measurement-confidence" />, true) },

          { path: "recommendations", element: lazyEl(<RecommendationsPage />, true) },
          { path: "eq", element: lazyEl(<EqPage />, true) },
          { path: "eq/presets", element: <Navigate to="/eq" replace /> },

          {
            path: "manage",
            element: lazyEl(<ManageLayout />),
            children: [
              { index: true, element: <Navigate to="/manage/jobs" replace /> },
              { path: "jobs", element: lazyEl(<JobsPage />) },
              { path: "schedule", element: lazyEl(<SchedulePage />) },
              { path: "review", element: lazyEl(<ReviewPage />) },
              { path: "snapshots", element: lazyEl(<SnapshotsPage />) },
              { path: "curation", element: lazyEl(<CurationPage />) },
              { path: "sources", element: lazyEl(<SourcesPage />) },
              { path: "cache", element: lazyEl(<CachePage />) },
              { path: "runs", element: lazyEl(<RunsPage />) },
              { path: "settings", element: lazyEl(<SettingsPage />) },
              { path: "audit", element: lazyEl(<AuditPage />) },
            ],
          },
          { path: "admin/*", element: <Navigate to="/manage/jobs" replace /> },

          { path: "help", element: lazyEl(<HelpLandingPage />) },
          { path: "help/faq", element: lazyEl(<FaqPage />) },
          { path: "help/glossary", element: lazyEl(<GlossaryPage />) },
          { path: "help/methodology", element: lazyEl(<MethodologyPage />) },

          { path: "*", element: <NotFoundPage /> },
        ],
      },
    ],
  },
]);
