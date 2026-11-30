/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Box,
  CheckCircle2,
  GitCompare,
  History as HistoryIcon,
  Loader2,
  Moon,
  OctagonAlert,
  Pause,
  Play,
  PlaySquare,
  RefreshCw,
  ScanSearch,
  Sun,
} from 'lucide-react';
import { DEFAULT_THRESHOLDS, SeverityThresholds } from './lib/crackAnalysis';
import { HealthResponse, HealthStatusKind, RealInspectionResult } from './lib/inspectionContract';
import { fetchInspections, probeHealthStatus } from './lib/realApi';
import { SceneId } from './lib/sim/engineTypes';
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
  | 'simulation'
  | '3d';

const NAV_TABS: readonly {
  id: TabId;
  label: string;
  shortLabel: string;
  Icon: typeof ScanSearch;
}[] = [
  { id: 'inspect', label: 'Inspect', shortLabel: 'Inspect', Icon: ScanSearch },
  { id: 'history', label: 'History', shortLabel: 'History', Icon: HistoryIcon },
  { id: 'compare', label: 'Compare', shortLabel: 'Compare', Icon: GitCompare },
  { id: 'telemetry', label: 'Telemetry', shortLabel: 'Live', Icon: Activity },
  { id: 'simulation', label: 'Simulation', shortLabel: 'Demo', Icon: PlaySquare },
  { id: '3d', label: '3D ROV', shortLabel: '3D', Icon: Box },
];

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';
const IS_LOCAL_MOCK = API_BASE.length === 0;

function getInitialTab(): TabId {
  if (typeof window === 'undefined') return 'inspect';
  const param = new URLSearchParams(window.location.search).get('tab');
  if (param === 'showcase' || param === 'simulation') return 'simulation';
  if (param === 'model-3d' || param === '3d') return '3d';
  if (param === 'overview') return 'overview';
  if (param && NAV_TABS.some((t) => t.id === param)) {
    return param as TabId;
  }
  return 'inspect';
}

export default function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>(getInitialTab);
  const [thresholds, setThresholds] = useState<SeverityThresholds>(DEFAULT_THRESHOLDS);
  const [thresholdsOverride, setThresholdsOverride] = useState<string | null>(null);
  const [chunkRetryKey, setChunkRetryKey] = useState(0);
  const [comparePreselectId, setComparePreselectId] = useState<string | undefined>(undefined);

  // Kept strictly in React JS memory — never persisted to localStorage/sessionStorage
  const [accessToken, setAccessToken] = useState('');

  // Strictly real API / persisted backend records; Simulation & 3D views never pollute here unless triggered explicitly
  const [realInspections, setRealInspections] = useState<RealInspectionResult[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  // Global 4s Auto-Sync polling & unseen count badge
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(true);
  const [unseenCount, setUnseenCount] = useState(0);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initialHistoryLoadedRef = useRef(false);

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

  const loadHistory = useCallback(
    async (silent = false) => {
      if (!silent) setHistoryLoading(true);
      try {
        const items = await fetchInspections({ apiBase: API_BASE, accessToken });
        setRealInspections(items);

        if (!initialHistoryLoadedRef.current) {
          items.forEach((item) => seenIdsRef.current.add(item.id));
          initialHistoryLoadedRef.current = true;
        } else {
          let newlyArrived = 0;
          for (const item of items) {
            if (!seenIdsRef.current.has(item.id)) {
              seenIdsRef.current.add(item.id);
              newlyArrived += 1;
            }
          }
          if (newlyArrived > 0 && activeTab !== 'history') {
            setUnseenCount((prev) => prev + newlyArrived);
          }
        }
      } catch {
        // Keep existing state if protected API needs passcode or backend offline
      } finally {
        if (!silent) setHistoryLoading(false);
      }
    },
    [accessToken, activeTab],
  );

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

  // Global 4-second auto-poll loop
  useEffect(() => {
    if (!autoSyncEnabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadHistory(true);
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [autoSyncEnabled, loadHistory]);

  const handleSelectTab = (tab: TabId) => {
    setActiveTab(tab);
    if (tab === 'history') {
      setUnseenCount(0);
    }
  };

  const handleRealAnalysisComplete = useCallback(
    (result: RealInspectionResult) => {
      if (result.source === 'real-api') {
        seenIdsRef.current.add(result.id);
        setRealInspections((prev) => [result, ...prev.filter((r) => r.id !== result.id)]);
        if (activeTab !== 'history') {
          setUnseenCount((prev) => prev + 1);
        }
      }
    },
    [activeTab],
  );

  const endpointDisplay = IS_LOCAL_MOCK ? '/api/health (Local Sandbox)' : `${API_BASE}/health`;
  const authConfigured = Boolean(health?.dependencies?.authConfigured);

  return (
    <div className="min-h-screen bg-white text-slate-950 dark:bg-[#070B12] dark:text-slate-50 transition-colors duration-150">
      {/* Three-Zone Single-Row Top Navigation Bar */}
      <header className="border-b border-slate-300 dark:border-slate-800 bg-white/95 dark:bg-[#070B12]/95 print:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 sm:gap-6 px-4 py-2 sm:py-3 sm:px-6">
          <button
            type="button"
            onClick={() => handleSelectTab('overview')}
            className="text-lg sm:text-xl font-bold tracking-tight text-slate-950 dark:text-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            S.E.A.-L.I.O.N.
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
                  onClick={() => handleSelectTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-h-[44px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors underline-offset-8 ${
                    isActive
                      ? 'text-sky-700 dark:text-cyan-400 font-semibold underline decoration-2'
                      : 'hover:text-sky-700 dark:hover:text-cyan-400 hover:underline'
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.id === 'history' && unseenCount > 0 && (
                    <span
                      data-testid="history-unseen-badge"
                      className="rounded bg-cyan-500 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-950"
                    >
                      +{unseenCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => {
              void checkHealth();
              handleSelectTab('telemetry');
            }}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-sky-700 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Health</span>
          </button>
        </div>

        {/* Mobile Compact 6-Tab Icon + Short-Label Bar (44px+ targets) */}
        <nav
          aria-label="Mobile Navigation"
          className="grid md:hidden grid-cols-6 gap-0.5 border-t border-slate-200 dark:border-slate-800 px-1 py-1.5"
        >
          {NAV_TABS.map(({ id, label, shortLabel, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectTab(id)}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-0.5 py-1 text-[10px] leading-tight rounded-md text-center whitespace-nowrap cursor-pointer border-b-2 transition-colors ${
                  isActive
                    ? 'border-sky-900 dark:border-cyan-200 bg-sky-700 text-white dark:bg-cyan-500 dark:text-slate-950 font-bold underline underline-offset-2'
                    : 'border-transparent text-slate-700 dark:text-slate-300 font-medium hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{shortLabel}</span>
                {id === 'history' && unseenCount > 0 && (
                  <span className="absolute right-1 top-0.5 rounded bg-cyan-400 px-1 font-mono text-[9px] font-bold text-slate-950">
                    +{unseenCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
        {/* Unboxed ·-Separated Sub-Toolbar */}
        <section
          aria-label="Console environment and display controls"
          className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-300 dark:border-slate-800 pb-4 print:hidden"
        >
          <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
            <span className="font-mono font-semibold" data-testid="env-status-badge">
              Mode:{' '}
              {statusKind === 'CONNECTING' ? (
                <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  CONNECTING
                </span>
              ) : statusKind === 'LOCAL_DEMO' ? (
                <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  LOCAL DEMO
                </span>
              ) : statusKind === 'AWS_LIVE' ? (
                <span className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  AWS LIVE ({health?.region ?? 'ap-south-1'})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-rose-800 dark:text-rose-300">
                  <OctagonAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  {statusKind === 'AWS_UNAVAILABLE' ? 'AWS UNAVAILABLE' : 'API ERROR'}
                </span>
              )}
            </span>

            <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
              ·
            </span>

            <button
              type="button"
              onClick={() => setAutoSyncEnabled((prev) => !prev)}
              aria-pressed={autoSyncEnabled}
              data-testid="auto-sync-toggle-btn"
              className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-sky-800 dark:text-cyan-300 hover:underline cursor-pointer"
            >
              {autoSyncEnabled ? (
                <Pause className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Play className="h-3 w-3" aria-hidden="true" />
              )}
              <span>Auto-Sync: {autoSyncEnabled ? '4s ON' : 'PAUSED'}</span>
            </button>

            <span aria-hidden="true" className="hidden sm:inline text-slate-400 dark:text-slate-600">
              ·
            </span>

            <span className="font-mono text-xs text-slate-700 dark:text-slate-300" data-testid="top-thresholds-line">
              {activeTab === 'simulation' && thresholdsOverride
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

        {activeTab === 'overview' && (
          <OverviewTab
            onNavigate={(tab) => {
              if (tab === 'showcase') handleSelectTab('simulation');
              else if (tab === 'model-3d') handleSelectTab('3d');
              else handleSelectTab(tab);
            }}
            recordCount={realInspections.length}
          />
        )}

        {activeTab === 'simulation' && (
          <ShowcaseTab
            thresholds={thresholds}
            apiBase={API_BASE}
            accessToken={accessToken}
            onRealAnalysisComplete={handleRealAnalysisComplete}
            onThresholdsLineChange={setThresholdsOverride}
          />
        )}

        {activeTab === '3d' && (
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
            recentRecords={realInspections}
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
            autoSyncActive={autoSyncEnabled}
            onCompareRecord={(rec) => {
              setComparePreselectId(rec.id);
              handleSelectTab('compare');
            }}
            onOpenSimulationScene={(sceneId) => {
              if (typeof window !== 'undefined') {
                const url = new URL(window.location.href);
                url.searchParams.set('tab', 'showcase');
                if (sceneId === 'dam') {
                  url.searchParams.delete('scene');
                } else {
                  url.searchParams.set('scene', sceneId);
                }
                window.history.replaceState({}, '', url.toString());
              }
              handleSelectTab('simulation');
            }}
          />
        )}

        {activeTab === 'compare' && (
          <CompareTab
            records={realInspections}
            apiBase={API_BASE}
            accessToken={accessToken}
            initialFollowupId={comparePreselectId}
          />
        )}

        {activeTab === 'telemetry' && (
          <TelemetryTab
            health={health}
            statusKind={statusKind}
            latencyMs={latencyMs}
            loading={loading}
            error={error}
            endpointDisplay={endpointDisplay}
            apiBase={API_BASE}
            accessToken={accessToken}
            onOpenOverview={() => handleSelectTab('overview')}
          />
        )}
      </main>
    </div>
  );
}
