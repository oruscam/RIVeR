import type { TFunction } from 'i18next';
import type { Quiver } from '../../commons/types';
import { medianDisplacementPx, smallDisplacementAlert } from './smallDisplacement';

const t = ((key: string, opts: { px: string }) => `${key}:${opts.px}`) as unknown as TFunction;

const quiver = (u: (number | null)[], v: (number | null)[]): Quiver =>
  ({ x: [], y: [], u: [], v: [], typevector: [], test: false, u_median: u, v_median: v }) as unknown as Quiver;

describe('medianDisplacementPx', () => {
  it('returns the median vector length', () => {
    expect(medianDisplacementPx(quiver([3, 0, 1], [4, 1, 0]))).toBe(1);
    expect(medianDisplacementPx(quiver([1, 3], [0, 0]))).toBe(2);
  });

  it('skips masked (null) vectors instead of counting them as zero', () => {
    expect(medianDisplacementPx(quiver([null, null, 3], [null, null, 4]))).toBe(5);
  });

  it('is null without a full analysis', () => {
    expect(medianDisplacementPx(null)).toBeNull();
    expect(medianDisplacementPx(quiver([null], [null]))).toBeNull();
  });
});

describe('smallDisplacementAlert', () => {
  it('warns below 2 px while mask_auto is on', () => {
    expect(smallDisplacementAlert(quiver([1.5], [0]), true, t)).toEqual({
      id: 'small-displacement',
      level: 'warning',
      text: 'Results.smallDisplacement:1.5',
    });
  });

  it('stays quiet from 2 px on', () => {
    expect(smallDisplacementAlert(quiver([2], [0]), true, t)).toBeNull();
  });

  it('stays quiet when mask_auto is off', () => {
    expect(smallDisplacementAlert(quiver([0.5], [0]), false, t)).toBeNull();
  });

  it('stays quiet without results', () => {
    expect(smallDisplacementAlert(null, true, t)).toBeNull();
  });
});
