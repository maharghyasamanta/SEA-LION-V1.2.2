import {
  ArrowRight,
  Compass,
  Cpu,
  Droplets,
  PlaySquare,
  ShieldAlert,
  Upload,
} from 'lucide-react';

interface OverviewTabProps {
  onNavigate: (tab: 'inspect' | 'showcase' | 'model-3d' | 'history') => void;
  recordCount: number;
}

const INFRA_TARGETS = [
  {
    title: 'Municipal & Civic Water Tanks',
    detail:
      'Overhead tanks (OHTs) and ground-level concrete sumps where draining thousands of liters wastes water and interrupts ward supply.',
    focus: 'Wall joint seepage · hairline shrinkage cracks',
  },
  {
    title: 'Irrigation Canal Linings',
    detail:
      'Concrete-lined agricultural canals prone to slab cracking, silt-toe undermining, and unchecked water loss across rural command areas.',
    focus: 'Submerged slab cracks · joint separation',
  },
  {
    title: 'Minor Dam & Check-Dam Walls',
    detail:
      'Shallow upstream concrete faces (~1 m screening zone) around sluice gates and masonry-to-concrete interfaces.',
    focus: 'Surface spalling · active leak acoustics',
  },
  {
    title: 'Bridge Piers, Culverts & Aqueducts',
    detail:
      'Monsoon-submerged pier bases and rural culvert walls where sending human divers into turbid water carries safety risk.',
    focus: 'Preliminary visual screening before NDT',
  },
] as const;

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Free-Flooding ROV + Sonar Guard',
    detail:
      'Open 1/2" PVC frame with bottom skid runners, slight positive buoyancy, upper-rail vertical thruster (GPIO18), twin 50 mm lasers, and a downward sonar altimeter for seabed clearance.',
  },
  {
    step: '02',
    title: 'Wired Shore Tether + ESP32',
    detail:
      'Umbilical cable brings USB video and analog piezo/pressure/sonar leads topside because Wi-Fi/RF fails underwater.',
  },
  {
    step: '03',
    title: 'Passcode-Gated Presigned POST',
    detail:
      'Browser uploads JPEG/PNG frames directly via size-bounded (1 KB–5 MB) POST policy into private S3 storage.',
  },
  {
    step: '04',
    title: 'Deterministic CV Screening',
    detail:
      'Pillow + NumPy screening isolates dark linear crack candidates, computes image quality, and checks for 50 mm laser dots.',
  },
  {
    step: '05',
    title: 'Persistent History & Re-Check',
    detail:
      'Verified screening records persist in DynamoDB (or local store) for follow-up baseline comparison.',
  },
] as const;

const ILLUSTRATIVE_BOM_INR = [
  {
    item: '1/2-inch PVC pipes, skid runners & T-joints (free-flooding slightly +buoyant frame)',
    qty: '1 set',
    costInr: '₹450',
  },
  {
    item: 'Submersible DC pump thrusters (2 horizontal + 1 upper-rail vertical dive)',
    qty: '3 units',
    costInr: '₹1,650',
  },
  {
    item: 'Waterproof USB endoscope camera (2 MP OTG, epoxy-sealed)',
    qty: '1 unit',
    costInr: '₹850',
  },
  {
    item: 'Twin 532 nm laser modules in plastic pen barrels (epoxy-potted)',
    qty: '2 units',
    costInr: '₹320',
  },
  {
    item: 'Piezo hydrophone + shallow pressure sensor + downward sonar altimeter (recommended open-water add-on)',
    qty: '2–3 sensors',
    costInr: '₹950',
  },
  {
    item: 'ESP32 DevKit + L298N/MOSFET drivers + tethered control wiring',
    qty: '1 topside kit',
    costInr: '₹1,450',
  },
  {
    item: 'Marine-grade 2-part epoxy, heat-shrink, zip ties, 12V bench supply',
    qty: '1 lot',
    costInr: '₹1,130',
  },
] as const;

export function OverviewTab({ onNavigate, recordCount }: OverviewTabProps) {
  return (
    <div className="space-y-8">
      {/* Hero Banner */}
      <section className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 sm:p-8 grid gap-6 lg:grid-cols-12 items-center">
        <div className="lg:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono font-semibold text-sky-800 dark:text-cyan-300">
            <span>SEA LION · BHARAT INFRASTRUCTURE SCREENING</span>
            <span aria-hidden="true">·</span>
            <span>AWS SERVERLESS ARCHITECTURE</span>
          </div>
          <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-slate-950 dark:text-slate-50 [text-wrap:balance]">
            Low-Cost Underwater Structural Visual Screening for Indian Civic Water Infrastructure
          </h1>
          <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-300 max-w-2xl">
            Sea Lion pairs a ~₹6,800 illustrative student-prototype tethered PVC ROV with an
            AWS serverless screening backend to flag submerged concrete crack candidates in municipal
            tanks, irrigation canals, check dams, and bridge piers—before risking divers or draining tanks.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('inspect')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Upload Inspection Photo</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('showcase')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-4 py-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <PlaySquare className="h-4 w-4 shrink-0 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <span>Open 2D Dam Simulation</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('model-3d')}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#070B12] px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Compass className="h-4 w-4 shrink-0 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
              <span>Inspect 3D PVC Build</span>
            </button>
          </div>
        </div>

        <aside className="lg:col-span-4 rounded-xl border border-slate-300 dark:border-slate-800 bg-white dark:bg-[#070B12] p-5 space-y-3">
          <p className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-400">
            CURRENT WORKSPACE STATE
          </p>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-slate-600 dark:text-slate-400">Stored Records</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-2xl font-bold text-slate-950 dark:text-cyan-300">
                {recordCount}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600 dark:text-slate-400">Laser Calibration</dt>
              <dd className="mt-0.5 font-mono text-sm font-bold text-slate-950 dark:text-slate-100">
                50 mm twin-dot
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600 dark:text-slate-400">Upload Limits</dt>
              <dd className="mt-0.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                JPEG/PNG · 5 MB
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-600 dark:text-slate-400">AWS Target</dt>
              <dd className="mt-0.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                ap-south-1 (Mumbai)
              </dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="w-full min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-[#0F1623] px-3 py-2 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            View Persisted Inspection History ({recordCount})
          </button>
        </aside>
      </section>

      {/* India Civic Infrastructure Targets */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Droplets className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-slate-50">
            Target Indian Submerged Infrastructure
          </h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {INFRA_TARGETS.map((target) => (
            <article
              key={target.title}
              className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-5 space-y-2.5 flex flex-col justify-between"
            >
              <div className="space-y-2">
                <h3 className="text-base font-bold text-slate-950 dark:text-slate-50">
                  {target.title}
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {target.detail}
                </p>
              </div>
              <p className="pt-2 border-t border-slate-300 dark:border-slate-800 font-mono text-xs text-sky-800 dark:text-cyan-300">
                {target.focus}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* 5-Step Hardware-to-Cloud Pipeline */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Cpu className="h-5 w-5 text-sky-700 dark:text-cyan-400" aria-hidden="true" />
          <h2 className="text-xl font-bold tracking-tight text-slate-950 dark:text-slate-50">
            End-to-End Field &amp; Cloud Screening Workflow
          </h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {WORKFLOW_STEPS.map((item) => (
            <div
              key={item.step}
              className="rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-4 space-y-2"
            >
              <p className="font-mono text-xs font-bold text-sky-700 dark:text-cyan-400">
                STEP {item.step}
              </p>
              <h3 className="text-sm font-bold text-slate-950 dark:text-slate-50">
                {item.title}
              </h3>
              <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Illustrative INR Prototype BOM + Honest Scope */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        <section className="lg:col-span-7 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-950 dark:text-slate-50">
                Illustrative Hardware Prototype Bill of Materials (INR)
              </h2>
              <span className="font-mono text-[11px] font-bold text-amber-900 dark:text-amber-300 bg-amber-100 dark:bg-amber-950/70 border border-amber-400 dark:border-amber-700 px-2 py-0.5 rounded">
                ESTIMATED AMOUNT
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Component estimates for an educational free-flooding PVC bench rig (excludes existing field laptop). Not commercial pricing or certified underwater hardware.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-300 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
                  <th className="py-2 pr-3">Component (Canonical Build)</th>
                  <th className="py-2 pr-3">Qty</th>
                  <th className="py-2 text-right">Est. INR</th>
                </tr>
              </thead>
              <tbody>
                {ILLUSTRATIVE_BOM_INR.map((row) => (
                  <tr key={row.item} className="border-b border-slate-200 dark:border-slate-800/60">
                    <td className="py-2.5 pr-3 text-slate-900 dark:text-slate-100">{row.item}</td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.qty}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-slate-950 dark:text-slate-50 whitespace-nowrap">
                      {row.costInr}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 dark:border-slate-700">
                  <td className="pt-3 pr-3 font-bold text-slate-950 dark:text-slate-50" colSpan={2}>
                    Illustrative Prototype Total (excl. laptop)
                  </td>
                  <td className="pt-3 text-right font-mono tabular-nums font-bold text-sky-800 dark:text-cyan-300">
                    ~₹6,800
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <section className="lg:col-span-5 rounded-xl border border-slate-300 dark:border-slate-800 bg-slate-100 dark:bg-[#0F1623] p-6 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <h2 className="text-lg font-bold text-slate-950 dark:text-slate-50">
              Honest Scope &amp; Engineering Limits
            </h2>
          </div>
          <ul className="list-disc pl-5 space-y-2 text-sm text-slate-700 dark:text-slate-300">
            <li>
              <strong>Preliminary Visual Screening Only:</strong> Image processing isolates dark
              linear crack-like candidates; it does not diagnose structural safety or replace
              certified civil engineers or ultrasonic/NDT testing.
            </li>
            <li>
              <strong>Pixel vs. Calibrated Millimeters:</strong> Millimeter crack widths are computed
              ONLY when twin green 50 mm laser dots are detected in the frame; uncalibrated uploads
              strictly report pixel measurements.
            </li>
            <li>
              <strong>Local Sandbox vs. AWS Stack:</strong> Locally, the Express server executes
              pixel-level Node CV and persists files under <span className="font-mono">.sea-lion-data/</span>;
              matching Python 3.12 AWS Lambda &amp; SAM templates are prepared for deployment to{' '}
              <span className="font-mono">ap-south-1</span>.
            </li>
            <li>
              <strong>No Connected Live ROV Hardware Yet:</strong> Showcase &amp; 3D tabs display
              clearly labeled <span className="font-mono">SIMULATED</span> and{' '}
              <span className="font-mono">CONCEPT MODEL</span> views until physical ESP32 hardware
              is wired and calibrated.
            </li>
          </ul>
        </section>
      </div>
    </div>
  );
}
