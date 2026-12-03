import { getTransformationFromCameraMatrix } from '../../commons/coordinates';
import { Bathimetry } from '../store/section/types';

/**
 * Pixel -> real-world matrix of one section.
 * IPcam (cameraMatrix given): camera homography at the section's own water level.
 * Otherwise, or before the section has a bathymetry: the project matrix.
 */
export const getSectionMatrix = (
  bathimetry: Pick<Bathimetry, 'path' | 'level'>,
  cameraMatrix: number[][] | undefined,
  globalMatrix: number[][]
): number[][] =>
  cameraMatrix && bathimetry.path !== undefined && bathimetry.level !== undefined
    ? getTransformationFromCameraMatrix(cameraMatrix, bathimetry.level)
    : globalMatrix;
