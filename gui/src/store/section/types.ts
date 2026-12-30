import { Point } from '../../types';
import { WetSegment } from '../../helpers/getBathimetryValues';

type Technique = 'lspiv' | 'stiv' | 'iwave';

interface Bathimetry {
  path: string | undefined;
  name: string | undefined;
  level?: number;
  leftBank?: number;
  line?: Point[];
  width?: number;
  xMin?: number;
  xMax?: number;
  yMin?: number;
  yMax?: number;
  x1Intersection?: number;
  x2Intersection?: number;
  wetSegments?: WetSegment[];
}

interface PixelSize {
  size: number;
  rwLength: number; // Real world length
}

interface SectionData {
  num_stations: number;
  alpha: number;
  id: number[];
  east?: number[];
  north?: number[];
  distance: number[];
  x: number[];
  y: number[];
  displacement_x: number[];
  displacement_y: number[];
  displacement_east?: number[];
  displacement_north?: number[];
  streamwise_east?: number[];
  streamwise_north?: number[];
  crosswise_east?: number[];
  crosswise_north?: number[];
  streamwise_velocity_magnitude: number[];
  depth: number[];
  check: boolean[];
  W?: number[];
  A: number[];
  Q: number[];
  Q_portion: number[];
  minus_std: number[];
  plus_std: number[];
  percentile_5th: number[];
  percentile_95th: number[];
  total_Q: number;
  measured_Q: number;
  interpolated_Q: number;
  total_A: number;
  total_W: number;
  /** Full section width (m), bank to bank. */
  rw_length?: number;
  max_depth: number;
  average_depth: number;
  mean_V: number;
  mean_Vs: number;
  displacement_x_streamwise: number[];
  displacement_y_streamwise: number[];
  filled_streamwise_velocity_magnitude: number[];
  filled_streamwise_east: number[];
  filled_streamwise_north: number[];
  filled_crosswise_east: number[];
  filled_crosswise_north: number[];
  Q_minus_std: number[];
  Q_plus_std: number[];
  total_q_std: number;
  showVelocityStd: boolean;
  showPercentile: boolean;
  showInterpolateProfile: boolean;
  streamwise_x: number[];
  streamwise_y: number[];
  seeded_vel_profile: number[];
  filled_seeded_vel_profile: number[];
  stiv_velocity_profile?: (number | null)[];
  stiv_sigma_profile?: (number | null)[];
  stiv_angle_profile?: (number | null)[];
  stiv_sign_profile?: string[];
  /** Per-station angle set by the user in the STI viewer, in degrees. null = use
   *  the automatic fit. Written only by the GUI; never produced by the pipeline. */
  stiv_angle_manual_profile?: (number | null)[];
  /** Why STIV did not compute a station: 'masked' = its whole search line was under the mask. */
  stiv_skip_profile?: ('masked' | null)[];
  iwave_velocity_profile?: (number | null)[];
  iwave_quality_profile?: (number | null)[];
  iwave_depth_profile?: (number | null)[];
  /** Per-station iWave quality flag from the pipeline: false = low quality, null = no score. */
  iwave_valid_profile?: (boolean | null)[];
  /** Why iWave did not fit a station: its window was mostly dry, or entirely under the mask. */
  iwave_skip_profile?: ('masked' | 'dry' | null)[];
  /** Parameters iWave actually used for this section (pipeline record). Not displayed yet. */
  iwave_params?: Record<string, unknown>;
  showLspiv?: boolean;
  showStiv?: boolean;
  showIwave?: boolean;
  showStivStd?: boolean;
  showIwaveQuality?: boolean;
  /** Results toggle: count low-quality iWave stations in discharge instead of treating them as gaps. */
  includeIwaveLowQuality?: boolean;
  activeMagnitude: number[];
  activeCheck: boolean[];
  interpolated: boolean;
  artificial_seeding: boolean;
}

interface Section {
  name: string;
  drawLine: boolean;
  sectionPoints: Point[]; // Pixel Coordinates Points
  dirPoints: Point[]; // Pixel Coordinates Points
  bathimetry: Bathimetry;
  pixelSize: PixelSize;
  rwPoints: Point[]; // Real World Coordinates Points
  extraFields: boolean;
  alpha: number;
  numStations: number;
  /** ROI height (m). Missing until the first recommendation. */
  roiHeight?: number;
  /** Set by hand: never replaced by a recommendation. */
  roiHeightManual?: boolean;
  /** Own geometry changed since the last recommendation. Not saved. */
  roiHeightStale?: boolean;
  interpolated: boolean;
  artificialSeeding: boolean;
  activeTechnique: Technique;
  sectionPointsRW?: Point[];
  data?: SectionData;
  hasChanged: boolean;
}

interface Processing {
  par: string[];
  maskPath?: string;
  step1: number;
  heightRoi: number;
  grayscale: boolean;
  removeBackground: boolean;
  clahe: boolean;
  clipLimit: number;
  stdFiltering: boolean;
  threshold1: number;
  medianTest: boolean;
  epsilon: number;
  threshold2: number;
  test: boolean;
  artificialSeeding: boolean;
}

interface SummaryStatistics {
  total_W: number;
  total_A: number;
  total_Q: number;
  mean_V: number;
  alpha: number;
  mean_Vs: number;
  max_depth: number;
  average_depth: number;
  measured_Q: number;
}

interface Summary {
  mean: SummaryStatistics;
  std: SummaryStatistics;
  cov: SummaryStatistics;
}

interface PixelSolution {
  image: string;
  extent: number[];
  resolution: number;
}

interface SectionState {
  sections: Section[];
  summary: Summary | undefined;
  activeSection: number;
  sectionsCounter: number;
  transformationMatrix: [number[], number[], number[]] | [];
  pixelSolution?: PixelSolution;
  isSectionWorking: boolean;
  isDraggingPoint: boolean;
}

export type {
  SectionState,
  Section,
  Point,
  Bathimetry,
  PixelSize,
  Processing,
  SectionData,
  Summary,
  SummaryStatistics,
  PixelSolution,
  Technique,
};
