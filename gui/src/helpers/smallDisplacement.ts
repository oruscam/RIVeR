import type { TFunction } from 'i18next';
import type { Quiver } from '../../commons/types';
import type { StepAlert } from '../store/ui/types';

/** Below this median displacement (px per frame pair) mask_auto biases LSPIV upwards. */
export const SMALL_DISPLACEMENT_PX = 2;

/** Median vector length of the full analysis, in px per frame pair; null when there is none. */
export function medianDisplacementPx(quiver: Quiver | null): number | null {
  const u = quiver?.u_median;
  const v = quiver?.v_median;
  if (!u || !v) return null;

  const lengths = u
    // Masked vectors arrive as null; hypot would read them as 0
    .map((du, i) => (du == null || v[i] == null ? NaN : Math.hypot(du, v[i])))
    .filter((length) => Number.isFinite(length))
    .sort((a, b) => a - b);
  if (lengths.length === 0) return null;

  const mid = Math.floor(lengths.length / 2);
  return lengths.length % 2 ? lengths[mid] : (lengths[mid - 1] + lengths[mid]) / 2;
}

/** Warning card for Results when mask_auto is on and the water barely moves between frames. */
export function smallDisplacementAlert(quiver: Quiver | null, maskAuto: boolean, t: TFunction): StepAlert | null {
  if (!maskAuto) return null;
  const median = medianDisplacementPx(quiver);
  if (median === null || median >= SMALL_DISPLACEMENT_PX) return null;

  return {
    id: 'small-displacement',
    level: 'warning',
    text: t('Results.smallDisplacement', { px: median.toFixed(1), min: SMALL_DISPLACEMENT_PX }),
  };
}
