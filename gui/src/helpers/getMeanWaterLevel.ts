import { Bathimetry } from '../store/section/types';

/** Mean water level of the sections that have a bathymetry, or undefined if none has. */
export const getMeanWaterLevel = (bathimetries: Pick<Bathimetry, 'path' | 'level'>[]): number | undefined => {
  const levels = bathimetries
    .filter((bathimetry) => bathimetry.path !== undefined && bathimetry.level !== undefined)
    .map((bathimetry) => bathimetry.level as number);
  if (levels.length === 0) return undefined;
  return levels.reduce((sum, level) => sum + level, 0) / levels.length;
};
