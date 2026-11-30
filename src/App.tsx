/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Box,
  CheckCircle2,
  Compass,
  GitCompare,
  History as HistoryIcon,
  Loader2,
  Moon,
  OctagonAlert,
  PlaySquare,
  RefreshCw,
  ScanSearch,
  Sun,
} from 'lucide-react';
import { DEFAULT_THRESHOLDS, SeverityThresholds } from './lib/crackAnalysis';
import { HealthResponse, HealthStatusKind, RealInspectionResult } from './lib/inspectionContract';
import { fetchInspections, probeHealthStatus } from './lib/realApi';
import { ChunkErrorBoundary } from './components/ChunkErrorBoundary';
import { OverviewTab } from './components/OverviewTab';
import { ShowcaseTab } from './components/ShowcaseTab';
import {
  CompareTab,
  HistoryTab,
  InspectTab,
  TelemetryTab,
} from './components/WorkspaceTabs';

const Model3DTab = lazy(() => import('./components/Model3DTab'));

type TabId =
  | 'overview'
  | 'inspect'
  | 'history'
  | 'compare'
  | 'telemetry'
  | 'showcase'
  | 'model-3d';

const NAV_TABS: readonly {
  id: TabId;
  label: string;
  shortLabel: string;
  Icon: typeof Compass;
}[] = [
  { id: 'overview', label: 'Overview', shortLabel: 'Home', Icon: Compass },
  { id: 'inspect', label: 'Inspect', shortLabel: 'Inspect', Icon: ScanSearch },
  { id: 'history', label: 'History', shortLabel: 'History', Icon: HistoryIcon },
  { id: 'compare', label: 'Compare', shortLabel: 'Compare', Icon: GitCompare },
  { id: 'telemetry', label: 'Telemetry', shortLabel: 'Live', Icon: Activity },
  { id: 'showcase', label: 'Showcase', shortLabel: 'Demo', Icon: PlaySquare },
  { id: 'model-3d', label: '3D Model', shortLabel: '3D', Icon: Box },
];

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';
const IS_LOCAL_MOCK = API_BASE.length === 0;

function getInitialTab(): TabId {
  if (typeof window === 'undefined') return 'overview';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param && NAV_TABS.some((t) => t.id === param)) {
    return param as TabId;
  }
  return 'overview';
}

export default function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>(getInitialTab);
  const [thresholds, setThresholds] = useState<SeverityThresholds>(DEFAULT_THRESHOLDS);
  const [thresholdsOverride, setThresholdsOverride] = useState<string | null>(null);
  const [chunkRetryKey, setChunkRetryKey] = useState(0);

  // Kept strictly in React JS memory — never persisted to localStorage/sessionStorage
  const [accessToken, setAccessToken] = useState('');

  // Strictly real API / persisted backend records; Showcase and 3D simulations are never written here.
  const [realInspections, setRealInspections] = useState<RealInspectionResult[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Honest health check state
  const [statusKind, setStatusKind] = useState<HealthStatusKind>('CONNECTING');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const items = await fetchInspections({ apiBase: API_BASE, accessToken });
      setRealInspections(items);
    } catch {
      // Keep existing state if protected API needs passcode or backend offline
    } finally {
      setHistoryLoading(false);
    }
  }, [accessToken]);

  const checkHealth = useCallback(async () => {
    setLoading(true);
    setStatusKind('CONNECTING');
    const outcome = await probeHealthStatus({ apiBase: API_BASE });
    setStatusKind(outcome.statusKind);
    setHealth(outcome.health);
    setLatencyMs(outcome.latencyMs);
    setError(outcome.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const handleRealAnalysisComplete = useCallback((result: RealInspectionResult) => {
    if (result.source === 'real-api') {
      setRealInspections((prev) => [result, ...prev.filter((r) => r.id !== result.id)]);
    }
  }, []);

  const endpointDisplay = IS_LOCAL_MOCK ? '/api/health (Local Sandbox)' : `${API_BASE}/health`;
  const authConfigured = Boolean(health?.dependencies?.authConfigured);

  return (
    <div className="min-h-screen bg-white text-slate-950 dark:bg-[#070B12] dark:text-slate-50 transition-colors duration-150">
      {/* Three-Zone Top Navigation Bar */}
      <header className="border-b border-slate-300 dark:border-slate-800 bg-white/95 dark:bg-[#070B12]/95 print:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 sm:gap-8 px-4 py-2 sm:py-3 sm:px-6">
          <button
            type="button"
            onClick={() => setActiveTab('overview')}
            className="text-xl font-bold tracking-tight text-slate-950 dark:text-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Sea Lion
          </button>

          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-4 lg:gap-6 text-sm font-medium text-slate-700 dark:text-slate-300"
          >
            {NAV_TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-h-[44px] inline-flex items-center whitespace-nowrap shrink-0 cursor-pointer transition-colors underline-offset-8 ${
                    isActive
                      ? 'text-sky-700 dark:text-cyan-400 font-semibold underline decoration-2'
                      : 'hover:text-sky-700 dark:hover:text-cyan-400 hover:underline'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => {
              void checkHealth();
              setActiveTab('telemetry');
            }}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-sky-700 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Test /health</span>
          </button>
        </div>

        {/* Mobile Compact 7-Tab Icon + Short-Label Bar (44px+ targets) */}
        <nav
          aria-label="Mobile Navigation"
          className="grid md:hidden grid-cols-7 gap-0.5 border-t border-slate-200 dark:border-slate-800 px-1 py-1.5"
        >
          {NAV_TABS.map(({ id, label, shortLabel, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-[10px] leading-tight rounded-md text-center whitespace-nowrap cursor-pointer border-b-2 transition-colors ${
                  isActive
                    ? 'border-sky-900 dark:border-cyan-200 bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950 font-bold underline underline-offset-2'
                    : 'border-transparent text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{shortLabel}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
        {/* Workspace Toolbar with Honest Runtime Status Pill */}
        <section
          aria-label="Console environment and display controls"
          className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-300 dark:border-slate-800 pb-4 print:hidden"
        >
          <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700 dark:text-slate-300">
            {statusKind === 'CONNECTING' ? (
              <span
                data-testid="env-status-badge"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 px-2.5 py-1 rounded"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>CONNECTING...</span>
              </span>
            ) : statusKind === 'LOCAL_DEMO' ? (
              <span
                data-testid="env-status-badge"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-amber-800 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/60 border border-amber-400 dark:border-amber-700 px-2.5 py-1 rounded"
              >
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>LOCAL DEMO</span>
              </span>
            ) : statusKind === 'AWS_LIVE' ? (
              <span
                data-testid="env-status-badge"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-emerald-900 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-400 dark:border-emerald-700 px-2.5 py-1 rounded"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>AWS LIVE ({health?.region ?? 'ap-south-1'})</span>
              </span>
            ) : (
              <span
                data-testid="env-status-badge"
                className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-rose-900 dark:text-rose-200 bg-rose-100 dark:bg-rose-950/60 border border-rose-400 dark:border-rose-700 px-2.5 py-1 rounded"
              >
                <OctagonAlert className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{statusKind === 'AWS_UNAVAILABLE' ? 'AWS UNAVAILABLE' : 'API ERROR'}</span>
              </span>
            )}

            <span aria-hidden="true" className="hidden sm:inline text-slate-400 dark:text-slate-600">
              ·
            </span>
            <span className="font-mono text-xs text-slate-700 dark:text-slate-300" data-testid="top-thresholds-line">
              {activeTab === 'showcase' && thresholdsOverride
                ? thresholdsOverride
                : `Thresholds: Minor \u2264 ${thresholds.minorMaxMm.toFixed(2)} mm · Moderate \u2264 ${thresholds.moderateMaxMm.toFixed(2)} mm · Critical > ${thresholds.moderateMaxMm.toFixed(2)} mm`}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setDarkMode((prev) => !prev)}
            aria-pressed={darkMode}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0F1623] px-4 py-2 text-sm font-medium text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
          >
            {darkMode ? (
              <>
                <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
                <span>Daylight High-Contrast</span>
              </>
            ) : (
              <>
                <Moon className="h-4 w-4 text-sky-700" aria-hidden="true" />
                <span>Deep Ocean Dark</span>
              </>
            )}
          </button>
        </section>

        {/* Active Tab Workspace */}
        {activeTab === 'overview' && (
          <OverviewTab
            onNavigate={(tab) => setActiveTab(tab)}
            recordCount={realInspections.length}
          />
        )}

        {activeTab === 'showcase' && (
          <ShowcaseTab
            thresholds={thresholds}
            apiBase={API_BASE}
            accessToken={accessToken}
            onRealAnalysisComplete={handleRealAnalysisComplete}
            onThresholdsLineChange={setThresholdsOverride}
          />
        )}

        {activeTab === 'model-3d' && (
          <ChunkErrorBoundary
            key={chunkRetryKey}
            onRetry={() => setChunkRetryKey((k) => k + 1)}
          >
            <Suspense
              fallback={
                <div
                  role="status"
                  className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-8 text-center space-y-2"
                >
                  <p className="text-base font-semibold text-slate-950 dark:text-slate-50">
                    Loading Interactive 3D ROV Model...
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Initializing procedural Three.js hardware geometry.
                  </p>
                </div>
              }
            >
              <Model3DTab darkMode={darkMode} />
            </Suspense>
          </ChunkErrorBoundary>
        )}

        {activeTab === 'inspect' && (
          <InspectTab
            thresholds={thresholds}
            onThresholdsChange={setThresholds}
            apiBase={API_BASE}
            accessToken={accessToken}
            onAccessTokenChange={setAccessToken}
            authConfigured={authConfigured}
            onRealAnalysisComplete={handleRealAnalysisComplete}
          />
        )}

        {activeTab === 'history' && (
          <HistoryTab
            records={realInspections}
            thresholds={thresholds}
            apiBase={API_BASE}
            accessToken={accessToken}
            onRefresh={() => void loadHistory()}
            loading={historyLoading}
          />
        )}

        {activeTab === 'compare' && <CompareTab records={realInspections} />}

        {activeTab === 'telemetry' && (
          <TelemetryTab
            health={health}
            statusKind={statusKind}
            latencyMs={latencyMs}
            loading={loading}
            error={error}
            endpointDisplay={endpointDisplay}
          />
        )}
      </main>
    </div>
  );
}
