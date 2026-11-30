import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchInspections,
  probeHealthStatus,
  runRealCrackAnalysis,
  uploadAndAnalyzeInspection,
} from './realApi';

test('runRealCrackAnalysis surfaces clear error when API returns 401 or 501', async () => {
  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('/samples/')) {
      return new Response(new Uint8Array(1200).fill(1), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }
    return new Response(
      JSON.stringify({ error: 'Valid Inspector Access Passcode required.' }),
      { status: 401, headers: { 'Content-Type': 'application/json' } },
    );
  };

  await assert.rejects(
    () =>
      runRealCrackAnalysis({
        sampleImagePath: '/samples/crack-c03-leak.png',
        filename: 'crack-c03-leak.png',
        apiBase: '',
        fetchFn: mockFetch,
        pollIntervalMs: 0,
      }),
    /passcode/i,
  );
});

test('uploadAndAnalyzeInspection completes POST /upload-url -> presigned POST FormData -> poll /inspections/{id}', async () => {
  let pollCount = 0;
  let capturedAuthOnUploadUrl: string | null = null;
  let capturedAuthOnS3: string | null = null;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    if (url === 'https://api.example.com/upload-url' && init?.method === 'POST') {
      const headers = new Headers(init.headers);
      capturedAuthOnUploadUrl = headers.get('Authorization');
      return new Response(
        JSON.stringify({
          inspectionId: 'insp_42',
          uploadMethod: 'POST',
          uploadUrl: 'https://s3.ap-south-1.amazonaws.com/bucket',
          uploadFields: {
            key: 'uploads/insp_42/original.png',
            'Content-Type': 'image/png',
            policy: 'abc',
          },
          expiresInSeconds: 60,
          maxFileSizeBytes: 5242880,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url === 'https://s3.ap-south-1.amazonaws.com/bucket' && init?.method === 'POST') {
      const headers = new Headers(init.headers);
      capturedAuthOnS3 = headers.get('Authorization');
      assert.ok(init.body instanceof FormData);
      return new Response(null, { status: 201 });
    }

    if (url === 'https://api.example.com/inspections/insp_42') {
      pollCount += 1;
      return new Response(
        JSON.stringify({
          id: 'insp_42',
          status: pollCount >= 2 ? 'COMPLETED' : 'PROCESSING',
          filename: 'tank-wall.png',
          calibrationMode: 'uncalibrated-px',
          crackWidthPx: 4.5,
          candidateCount: 2,
          dataSource: 'real-upload',
          createdAt: '2026-11-30T00:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response('Not Found', { status: 404 });
  };

  const blob = new Blob([new Uint8Array(1500)], { type: 'image/png' });
  const result = await uploadAndAnalyzeInspection({
    file: blob,
    filename: 'tank-wall.png',
    inspectionName: 'Municipal OHT Wall',
    infrastructureType: 'water-tank',
    locationLabel: 'Nagpur Ward 6',
    dataSource: 'real-upload',
    apiBase: 'https://api.example.com',
    accessToken: 'secret-passcode-123',
    fetchFn: mockFetch,
    pollIntervalMs: 0,
    maxPolls: 4,
  });

  assert.equal(capturedAuthOnUploadUrl, 'Bearer secret-passcode-123');
  assert.equal(capturedAuthOnS3, null, 'Must never send API Bearer token to external S3 URL');
  assert.equal(result.id, 'insp_42');
  assert.equal(result.status, 'COMPLETED');
  assert.equal(result.crackWidthPx, 4.5);
  assert.equal(result.widthMm, undefined);
  assert.equal(pollCount, 2);
});

test('probeHealthStatus distinguishes LOCAL_DEMO, AWS_LIVE, and AWS_UNAVAILABLE honestly', async () => {
  const localOutcome = await probeHealthStatus({
    apiBase: '',
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          ok: true,
          service: 'sea-lion-api',
          stage: 'local-dev-sandbox',
          region: 'local-node-sandbox',
          mode: 'local',
          timestamp: '2026-11-30T00:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });
  assert.equal(localOutcome.statusKind, 'LOCAL_DEMO');

  const awsOutcome = await probeHealthStatus({
    apiBase: 'https://api.example.com',
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          ok: true,
          service: 'sea-lion-api',
          stage: 'stage-2-screening',
          region: 'ap-south-1',
          mode: 'aws',
          timestamp: '2026-11-30T00:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
  });
  assert.equal(awsOutcome.statusKind, 'AWS_LIVE');

  const downOutcome = await probeHealthStatus({
    apiBase: 'https://api.example.com',
    fetchFn: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  assert.equal(downOutcome.statusKind, 'AWS_UNAVAILABLE');
});

test('fetchInspections returns list of persisted records', async () => {
  const list = await fetchInspections({
    apiBase: '',
    infrastructureType: 'water-tank',
    fetchFn: async (input) => {
      assert.ok(String(input).includes('infrastructureType=water-tank'));
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'insp_1',
              status: 'COMPLETED',
              filename: 'oht.png',
              infrastructureType: 'water-tank',
              createdAt: '2026-11-30T00:00:00Z',
            },
          ],
          total: 1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    },
  });

  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'insp_1');
});
