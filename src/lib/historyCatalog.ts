import {
  DEMO_DAM_CRACKS,
  SeverityLevel,
  SeverityThresholds,
  classifySeverity,
} from './crackAnalysis';
import {
  INGESTION_SOURCE_LABELS,
  RealInspectionResult,
  TelemetryPacket,
} from './inspectionContract';
import { SceneId } from './sim/engineTypes';
import { DOMAIN_SCENE_CONFIGS } from './sim/sceneConfigs';

export type HistoryCategoryId =
  | 'all'
  | 'cv-inspections'
  | 'telemetry'
  | 'dam'
  | 'offshore'
  | 'seabed'
  | 'port'
  | 'hull'
  | 'debris'
  | 'pipeline';

export const HISTORY_CATEGORY_OPTIONS: readonly {
  id: HistoryCategoryId;
  label: string;
}[] = [
  { id: 'all', label: 'All History' },
  { id: 'cv-inspections', label: 'CV Inspections' },
  { id: 'telemetry', label: 'ROV Telemetry' },
  { id: 'dam', label: 'Demo Dam' },
  { id: 'offshore', label: 'Offshore Jacket' },
  { id: 'seabed', label: 'Seabed Search' },
  { id: 'port', label: 'Port Security' },
  { id: 'hull', label: 'Ship Hull' },
  { id: 'debris', label: 'Marine Debris' },
  { id: 'pipeline', label: 'Pipeline Route' },
];

export interface UnifiedHistoryEntry {
  uid: string;
  category: Exclude<HistoryCategoryId, 'all'>;
  kind: 'cv' | 'telemetry' | 'simulation';
  provenanceLabel: 'PERSISTED' | 'TELEMETRY' | 'SIMULATED';
  title: string;
  subtitle: string;
  sourceLabel: string;
  sourceFilterKey: string;
  infrastructureMatchKey?: string;
  primaryMetric: string;
  severity?: SeverityLevel;
  secondaryLabel: string;
  statusLabel: string;
  searchText: string;
  cvRecord?: RealInspectionResult;
  telemetryPacket?: TelemetryPacket;
  simulationTarget?: {
    sceneId: SceneId;
    sceneShortLabel: string;
    sceneName: string;
    code: string;
    label: string;
    targetClass: string;
    depthM: number;
    sizeLabel: string;
    severity: SeverityLevel;
    hasLeak?: boolean;
    note: string;
    recommendation?: string;
    sampleImagePath?: string;
  };
}

const SCENE_INFRA_MAP: Record<SceneId, string> = {
  dam: 'dam-wall',
  offshore: 'other',
  seabed: 'other',
  port: 'bridge-pier',
  hull: 'other',
  debris: 'other',
  pipeline: 'culvert',
};

export function buildSimulationHistoryEntries(
  thresholds: SeverityThresholds,
): UnifiedHistoryEntry[] {
  const entries: UnifiedHistoryEntry[] = [];

  for (const crack of DEMO_DAM_CRACKS) {
    const sev = classifySeverity(crack.trueWidthMm, thresholds);
    entries.push({
      uid: `sim-dam-${crack.id}`,
      category: 'dam',
      kind: 'simulation',
      provenanceLabel: 'SIMULATED',
      title: `Demo Dam · ${crack.id} ${crack.label}`,
      subtitle: `Fictional concrete dam wall · Depth ${crack.depthM.toFixed(2)} m · ${
        crack.hasLeak ? 'Acoustic leak' : 'Dry crack'
      }`,
      sourceLabel: 'Demo Dam (Sim)',
      sourceFilterKey: 'simulation',
      infrastructureMatchKey: 'dam-wall',
      primaryMetric: `${crack.trueWidthMm.toFixed(2)} mm`,
      severity: sev,
      secondaryLabel: crack.hasLeak ? 'Active Seepage (SIM)' : 'Crack Aperture (SIM)',
      statusLabel: 'SIMULATED',
      searchText: `demo dam ${crack.id} ${crack.label} ${crack.description} ${crack.recommendation} ${sev}`.toLowerCase(),
      simulationTarget: {
        sceneId: 'dam',
        sceneShortLabel: 'Demo Dam',
        sceneName: 'Demo Dam Inspection Simulation',
        code: crack.id,
        label: crack.label,
        targetClass: 'Crack',
        depthM: crack.depthM,
        sizeLabel: `${crack.trueWidthMm.toFixed(2)} mm (SIM)`,
        severity: sev,
        hasLeak: crack.hasLeak,
        note: crack.description,
        recommendation: crack.recommendation,
        sampleImagePath: crack.sampleImagePath,
      },
    });
  }

  for (const cfg of DOMAIN_SCENE_CONFIGS) {
    for (const target of cfg.targets) {
      const sev: SeverityLevel =
        target.targetClass === 'Crack' && typeof target.sizeMm === 'number'
          ? classifySeverity(target.sizeMm, thresholds)
          : target.severity;

      entries.push({
        uid: `sim-${cfg.id}-${target.id}`,
        category: cfg.id,
        kind: 'simulation',
        provenanceLabel: 'SIMULATED',
        title: `${cfg.shortLabel} · ${target.code} ${target.label}`,
        subtitle: `${cfg.sceneName} · Depth ${target.depthM.toFixed(1)} m`,
        sourceLabel: `${cfg.shortLabel} (Sim)`,
        sourceFilterKey: 'simulation',
        infrastructureMatchKey: SCENE_INFRA_MAP[cfg.id],
        primaryMetric: target.sizeLabel,
        severity: sev,
        secondaryLabel: target.hasLeak ? `${target.targetClass} · Flagged` : target.targetClass,
        statusLabel: 'SIMULATED',
        searchText: `${cfg.shortLabel} ${cfg.sceneName} ${target.code} ${target.label} ${target.targetClass} ${target.note} ${sev}`.toLowerCase(),
        simulationTarget: {
          sceneId: cfg.id,
          sceneShortLabel: cfg.shortLabel,
          sceneName: cfg.sceneName,
          code: target.code,
          label: target.label,
          targetClass: target.targetClass,
          depthM: target.depthM,
          sizeLabel: target.sizeLabel,
          severity: sev,
          hasLeak: target.hasLeak,
          note: target.note,
        },
      });
    }
  }

  return entries;
}

export function buildUnifiedHistoryEntries(opts: {
  records: RealInspectionResult[];
  telemetryPackets: TelemetryPacket[];
  thresholds: SeverityThresholds;
}): UnifiedHistoryEntry[] {
  const { records, telemetryPackets, thresholds } = opts;

  const cvEntries: UnifiedHistoryEntry[] = records.map((rec) => {
    const p90Width = rec.crack_max_width_mm ?? rec.widthMm;
    const sev =
      p90Width !== undefined ? classifySeverity(p90Width, thresholds) : undefined;
    const sourceKey =
      rec.ingestion_source ??
      (rec.dataSource === 'demo-synthetic' ? 'demo_sample' : 'manual_upload');
    const sourceLabel = rec.ingestion_source
      ? INGESTION_SOURCE_LABELS[rec.ingestion_source]
      : rec.dataSource === 'demo-synthetic'
        ? 'Judge Sample'
        : 'Manual Upload';

    return {
      uid: `cv-${rec.id}`,
      category: 'cv-inspections',
      kind: 'cv',
      provenanceLabel: 'PERSISTED',
      title: `${rec.asset_id ?? 'UNASSIGNED'} · ${rec.inspectionName || rec.filename}`,
      subtitle: `${rec.id} · ${new Date(rec.createdAt).toLocaleString()}`,
      sourceLabel,
      sourceFilterKey: sourceKey,
      infrastructureMatchKey: rec.infrastructureType ?? 'other',
      primaryMetric:
        p90Width !== undefined
          ? `${p90Width.toFixed(2)} mm`
          : rec.crackWidthPx !== undefined
            ? `${rec.crackWidthPx.toFixed(1)} px`
            : '—',
      severity: sev,
      secondaryLabel:
        rec.water_loss_liters_per_day !== undefined
          ? `${rec.water_loss_liters_per_day.toFixed(0)} L/day`
          : rec.risk_tier ?? 'Screened',
      statusLabel: rec.status,
      searchText: `${rec.id} ${rec.asset_id ?? ''} ${rec.filename} ${rec.inspectionName ?? ''} ${rec.locationLabel ?? ''} ${sourceLabel}`.toLowerCase(),
      cvRecord: rec,
    };
  });

  const telemetryEntries: UnifiedHistoryEntry[] = telemetryPackets.map((pkt) => {
    const sev: SeverityLevel =
      pkt.acoustic_state === 'Active Leak Detected'
        ? 'Critical'
        : pkt.acoustic_state === 'Elevated Hiss'
          ? 'Moderate'
          : 'Minor';
    const sourceName =
      pkt.source === 'esp32_tether'
        ? 'ESP32 Tether'
        : pkt.source === 'cli_stream'
          ? 'CLI Stream'
          : 'Test Packet';

    return {
      uid: `tel-${pkt.packet_id}`,
      category: 'telemetry',
      kind: 'telemetry',
      provenanceLabel: 'TELEMETRY',
      title: `${pkt.asset_id} · Acoustic ${pkt.acoustic_hiss_pct.toFixed(1)}% (${pkt.acoustic_state})`,
      subtitle: `${pkt.packet_id} · ${new Date(pkt.timestamp).toLocaleString()}`,
      sourceLabel: `ROV Telemetry (${sourceName})`,
      sourceFilterKey: 'telemetry',
      primaryMetric: `${pkt.depth_m.toFixed(2)} m · ${pkt.pressure_kpa.toFixed(1)} kPa`,
      severity: sev,
      secondaryLabel: `${pkt.battery_voltage_v.toFixed(2)} V · PWM ${pkt.thruster_port_pct}/${pkt.thruster_stbd_pct}/${pkt.thruster_vert_pct}%`,
      statusLabel: pkt.tether_ok ? 'TETHER OK' : 'TETHER FAULT',
      searchText: `${pkt.packet_id} ${pkt.asset_id} ${pkt.acoustic_state} ${sourceName} telemetry`.toLowerCase(),
      telemetryPacket: pkt,
    };
  });

  const simEntries = buildSimulationHistoryEntries(thresholds);

  return [...cvEntries, ...telemetryEntries, ...simEntries];
}

export function filterUnifiedHistoryEntries(
  entries: UnifiedHistoryEntry[],
  filters: {
    category: HistoryCategoryId;
    infraFilter: string;
    sourceFilter: string;
    search: string;
  },
): UnifiedHistoryEntry[] {
  const q = filters.search.trim().toLowerCase();
  return entries.filter((entry) => {
    if (filters.category !== 'all' && entry.category !== filters.category) {
      return false;
    }
    if (
      filters.infraFilter !== 'all' &&
      entry.infrastructureMatchKey !== filters.infraFilter
    ) {
      return false;
    }
    if (filters.sourceFilter !== 'all' && entry.sourceFilterKey !== filters.sourceFilter) {
      return false;
    }
    if (q && !entry.searchText.includes(q)) {
      return false;
    }
    return true;
  });
}
