// src/helpers/reportModel.ts
import type { Section } from '../store/section/types';
import { getEffectiveTechniqueData, type Technique } from './techniqueDischarge';

export const TECHNIQUE_ORDER: Technique[] = ['lspiv', 'stiv', 'iwave'];
export const TECHNIQUE_LABEL: Record<Technique, string> = { lspiv: 'LSPIV', stiv: 'STIV', iwave: 'iWave' };

export interface TechniqueQ {
  technique: Technique;
  totalQ: number;
  active: boolean;
}

export interface SectionResult {
  index: number;
  name: string;
  technique: Technique;
  /** m³/s, the active technique's live total. */
  totalQ: number;
  /** m³/s; LSPIV only, from the backend's total_q_std. */
  qStd: number | null;
  /** 0-100 */
  measuredPct: number;
  interpolatedPct: number;
  seeded: boolean;
  /** Surface-to-mean velocity coefficient used for the discharge (all techniques). */
  alpha: number | null;
  numStations: number;
  /** m, the section's water level; undefined without a bathymetry. */
  level: number | undefined;
  comparison: TechniqueQ[];
  /** Backend values of the section, in SI units. */
  properties: Partial<Record<'width' | 'area' | 'meanV' | 'meanVs' | 'maxDepth' | 'meanDepth', number>>;
}

export interface AppliedCorrections {
  lensCorrection: string | null;
  /** Number of regions, or null when stabilization was not applied. */
  stabilizationRegions: number | null;
  step: number;
  resizeFactor: number;
}

/** What iWave actually ran with on one section, read from the pipeline's iwave_params record. */
export interface IwaveRecord {
  /** The operator froze the values; otherwise the pipeline estimated them. */
  manual: boolean;
  /** Techniques the automatic estimate was drawn from. */
  sources: Technique[];
  /** m/s */
  smax: number;
  /** m */
  windowM: number;
  windowPx: number;
  gravityWaves: boolean;
  /** Length of one spectrum's time window, in seconds; null when the record lacks it. */
  timeS: number | null;
}

export function parseIwaveRecord(raw: unknown): IwaveRecord | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!num(r.smax) || !num(r.window_m) || !num(r.window_px) || typeof r.gravity_waves !== 'boolean') return null;
  const mode = (r.mode ?? {}) as Record<string, unknown>;
  const sources = Array.isArray(r.u_sources) ? r.u_sources : [];
  return {
    manual: mode.window === 'user' || mode.smax === 'user',
    sources: TECHNIQUE_ORDER.filter((t) => sources.includes(t)),
    smax: r.smax,
    windowM: r.window_m,
    windowPx: r.window_px,
    gravityWaves: r.gravity_waves,
    timeS: num(r.time_size) && num(r.fps_eff) && r.fps_eff > 0 ? r.time_size / r.fps_eff : null,
  };
}

export interface ReportModel {
  sections: SectionResult[];
  skipped: string[];
  techniquesUsed: Technique[];
  /** Every technique computed on a reported section, whether or not its discharge was the one reported. */
  techniquesComputed: Technique[];
  /** iWave's recorded parameters, per section that has them. */
  iwaveParams: { section: string; params: IwaveRecord }[];
  /** Stations whose STIV angle the operator set by hand, per section. */
  stivManualAngles: { section: string; stations: number[] }[];
  /** Stations STIV/iWave skipped because they were entirely under the mask, from the run's skip profiles. */
  maskedStations: Partial<Record<'stiv' | 'iwave', { section: string; stations: number[] }[]>>;
}

export interface ReportModelInput {
  sections: Pick<Section, 'name' | 'data' | 'activeTechnique' | 'interpolated' | 'artificialSeeding' | 'alpha'>[];
  step: number;
  fps: number;
}

export function buildReportModel({ sections, step, fps }: ReportModelInput): ReportModel {
  const results: SectionResult[] = [];
  const skipped: string[] = [];
  const maskedStations: ReportModel['maskedStations'] = {};
  const iwaveParams: ReportModel['iwaveParams'] = [];
  const stivManualAngles: ReportModel['stivManualAngles'] = [];

  sections.forEach((section, index) => {
    const { data, activeTechnique, interpolated, artificialSeeding, alpha } = section;
    if (!data) {
      skipped.push(section.name);
      return;
    }
    const options = { interpolated, artificialSeeding, alpha, step, fps };
    const comparison: TechniqueQ[] = [];
    let active: ReturnType<typeof getEffectiveTechniqueData> = null;
    TECHNIQUE_ORDER.forEach((technique) => {
      const effective = getEffectiveTechniqueData(data, technique, options);
      if (!effective) return;
      if (technique === activeTechnique) active = effective;
      comparison.push({ technique, totalQ: effective.total_Q, active: technique === activeTechnique });
    });
    if (!active) {
      skipped.push(section.name);
      return;
    }
    (['stiv', 'iwave'] as const).forEach((technique) => {
      const profile = technique === 'stiv' ? data.stiv_skip_profile : data.iwave_skip_profile;
      const stations = (profile ?? []).flatMap((reason, i) => (reason === 'masked' ? [i + 1] : []));
      if (stations.length) (maskedStations[technique] ??= []).push({ section: section.name, stations });
    });
    if (comparison.some((c) => c.technique === 'iwave')) {
      const params = parseIwaveRecord(data.iwave_params);
      if (params) iwaveParams.push({ section: section.name, params });
    }
    if (comparison.some((c) => c.technique === 'stiv')) {
      const stations = (data.stiv_angle_manual_profile ?? []).flatMap((angle, i) =>
        angle != null ? [i + 1] : []
      );
      if (stations.length) stivManualAngles.push({ section: section.name, stations });
    }
    const isLspiv = activeTechnique === 'lspiv';
    const { total_Q, measured_Q, interpolated_Q } = active;
    results.push({
      index,
      name: section.name,
      technique: activeTechnique,
      totalQ: total_Q,
      qStd: isLspiv && typeof data.total_q_std === 'number' ? data.total_q_std : null,
      measuredPct: measured_Q * 100,
      interpolatedPct: interpolated_Q * 100,
      seeded: isLspiv && artificialSeeding,
      alpha,
      numStations: data.num_stations,
      level: section.bathimetry?.level,
      comparison,
      properties: {
        width: data.rw_length,
        area: data.total_A,
        meanV: data.mean_V,
        meanVs: data.mean_Vs,
        maxDepth: data.max_depth,
        meanDepth: data.average_depth,
      },
    });
  });

  const techniquesUsed = TECHNIQUE_ORDER.filter((t) => results.some((r) => r.technique === t));
  const techniquesComputed = TECHNIQUE_ORDER.filter((t) =>
    results.some((r) => r.comparison.some((c) => c.technique === t))
  );

  return {
    sections: results,
    skipped,
    techniquesUsed,
    techniquesComputed,
    iwaveParams,
    stivManualAngles,
    maskedStations,
  };
}

export function lensLabel(path: string | null): string | null {
  if (!path) return null;
  const base = path.split(/[\\/]/).pop() ?? path;
  return base.replace(/\.[^.]+$/, '');
}

/**
 * The footage row of a frames project. The interval is what the operator entered and the
 * discharge was computed with, so it is printed as stored, never rounded.
 */
export function imageSequenceText(
  frameCount: number | undefined,
  intervalMs: number | undefined,
  t: (key: string, values: Record<string, unknown>) => string
): string {
  return t('Report.Doc.imageSequence', { count: frameCount ?? 0, ms: String(intervalMs ?? 0) });
}

export function appliedCorrections(p: {
  committedLensCorrection: string | null;
  committedStabilization: boolean;
  committedStabilizationRegions: unknown[];
  step: number;
  committedFactor: number;
}): AppliedCorrections {
  return {
    lensCorrection: lensLabel(p.committedLensCorrection),
    stabilizationRegions: p.committedStabilization ? p.committedStabilizationRegions.length : null,
    step: p.step,
    resizeFactor: p.committedFactor,
  };
}

export type SummaryKey = 'W' | 'A' | 'Q' | 'meanV' | 'alpha' | 'meanVs' | 'maxD' | 'meanD' | 'measured';
export type SummaryUnit = 'longitude' | 'area' | 'flow' | 'velocity' | 'percent' | 'none';

export interface SummaryRow {
  key: SummaryKey;
  unit: SummaryUnit;
  /** The backend computes this from LSPIV whatever technique is active. */
  lspivOnly: boolean;
  /** One per reported section, in order. */
  values: (number | null)[];
  mean: number | null;
  std: number | null;
  cov: number | null;
}

/** Same as the backend's summary: np.mean, np.std (ddof=0), std / mean. */
const populationStats = (all: (number | null)[]) => {
  const values = all.filter((v): v is number => v !== null);
  if (values.length === 0) return { mean: null, std: null, cov: null };
  const mean = values.reduce((a, v) => a + v, 0) / values.length;
  const std = Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length);
  return { mean, std, cov: mean !== 0 ? std / mean : null };
};

const SUMMARY_ROWS: {
  key: SummaryKey;
  unit: SummaryUnit;
  lspivOnly?: boolean;
  value: (s: SectionResult) => number | null | undefined;
}[] = [
  { key: 'W', unit: 'longitude', value: (s) => s.properties.width },
  { key: 'A', unit: 'area', value: (s) => s.properties.area },
  { key: 'Q', unit: 'flow', value: (s) => s.totalQ },
  { key: 'meanV', unit: 'velocity', lspivOnly: true, value: (s) => s.properties.meanV },
  { key: 'alpha', unit: 'none', value: (s) => s.alpha },
  { key: 'meanVs', unit: 'velocity', lspivOnly: true, value: (s) => s.properties.meanVs },
  { key: 'maxD', unit: 'longitude', value: (s) => s.properties.maxDepth },
  { key: 'meanD', unit: 'longitude', value: (s) => s.properties.meanDepth },
  { key: 'measured', unit: 'percent', value: (s) => s.measuredPct },
];

/** Every section's values with their statistics; null with fewer than 2 sections. */
export function summaryRows(model: ReportModel): SummaryRow[] | null {
  if (model.sections.length < 2) return null;
  return SUMMARY_ROWS.map(({ key, unit, lspivOnly = false, value }) => {
    const values = model.sections.map((s) => {
      // transformData delivers some totals as text ("12.34").
      const v = parseFloat(String(value(s)));
      return Number.isFinite(v) ? v : null;
    });
    return { key, unit, lspivOnly, values, ...populationStats(values) };
  });
}
