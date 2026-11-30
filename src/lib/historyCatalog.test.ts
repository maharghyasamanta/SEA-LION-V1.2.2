import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_THRESHOLDS } from './crackAnalysis';
import {
  HISTORY_CATEGORY_OPTIONS,
  buildUnifiedHistoryEntries,
  filterUnifiedHistoryEntries,
} from './historyCatalog';
import { RealInspectionResult, TelemetryPacket } from './inspectionContract';

test('HISTORY_CATEGORY_OPTIONS covers CV inspections, ROV telemetry, and all 7 simulation scene types', () => {
  const ids = HISTORY_CATEGORY_OPTIONS.map((o) => o.id);
  assert.deepEqual(ids, [
    'all',
    'cv-inspections',
    'telemetry',
    'dam',
    'offshore',
    'seabed',
    'port',
    'hull',
    'debris',
    'pipeline',
  ]);
});

test('buildUnifiedHistoryEntries includes all 7 simulation domains alongside CV and telemetry records with strict provenance', () => {
  const cvRecord: RealInspectionResult = {
    id: 'insp_demo1234',
    asset_id: 'DAM-SPILLWAY-01',
    status: 'COMPLETED',
    filename: 'frame_01.jpg',
    infrastructureType: 'dam-wall',
    ingestion_source: 'edge_watcher',
    crack_max_width_mm: 1.24,
    water_loss_liters_per_day: 2400,
    risk_index: 68.5,
    risk_tier: 'CRITICAL',
    createdAt: '2026-11-30T10:00:00Z',
    source: 'real-api',
  };

  const telemetryPacket: TelemetryPacket = {
    packet_id: 'pkt_1001',
    asset_id: 'DAM-SPILLWAY-01',
    timestamp: '2026-11-30T10:01:00Z',
    depth_m: 3.1,
    pressure_kpa: 131.6,
    acoustic_hiss_pct: 64,
    acoustic_state: 'Active Leak Detected',
    battery_voltage_v: 14.7,
    power_source_label: 'Topside Shore Power (14.8V 4S LiPo)',
    thruster_port_pct: 48,
    thruster_stbd_pct: 48,
    thruster_vert_pct: 22,
    tether_ok: true,
    source: 'test_packet',
  };

  const all = buildUnifiedHistoryEntries({
    records: [cvRecord],
    telemetryPackets: [telemetryPacket],
    thresholds: DEFAULT_THRESHOLDS,
  });

  const categoriesPresent = new Set(all.map((e) => e.category));
  for (const cat of [
    'cv-inspections',
    'telemetry',
    'dam',
    'offshore',
    'seabed',
    'port',
    'hull',
    'debris',
    'pipeline',
  ] as const) {
    assert.ok(categoriesPresent.has(cat), `missing category ${cat}`);
  }

  // Provenance isolation
  const cvFiltered = filterUnifiedHistoryEntries(all, {
    category: 'cv-inspections',
    infraFilter: 'all',
    sourceFilter: 'all',
    search: '',
  });
  assert.equal(cvFiltered.length, 1);
  assert.equal(cvFiltered[0].provenanceLabel, 'PERSISTED');

  const pipelineFiltered = filterUnifiedHistoryEntries(all, {
    category: 'pipeline',
    infraFilter: 'all',
    sourceFilter: 'all',
    search: 'free span',
  });
  assert.equal(pipelineFiltered.length, 1);
  assert.equal(pipelineFiltered[0].provenanceLabel, 'SIMULATED');
  assert.equal(pipelineFiltered[0].simulationTarget?.code, 'FS-01');
});
