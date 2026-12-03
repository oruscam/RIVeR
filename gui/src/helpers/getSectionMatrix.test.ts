import { getSectionMatrix } from './getSectionMatrix';
import { getTransformationFromCameraMatrix } from '../../commons/coordinates';

const CAMERA = [
  [800, 0, 50, 1000],
  [0, 800, 300, 2000],
  [0, 0.2, 1, 30],
];
const GLOBAL = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

describe('getSectionMatrix', () => {
  it('uses the camera at the section level when there is a camera and a bathymetry', () => {
    const matrix = getSectionMatrix({ path: 'a.csv', name: 'a', level: 2.5 }, CAMERA, GLOBAL);
    expect(matrix).toEqual(getTransformationFromCameraMatrix(CAMERA, 2.5));
  });

  it('gives different matrices for different levels', () => {
    const low = getSectionMatrix({ path: 'a.csv', name: 'a', level: 1 }, CAMERA, GLOBAL);
    const high = getSectionMatrix({ path: 'a.csv', name: 'a', level: 3 }, CAMERA, GLOBAL);
    expect(low).not.toEqual(high);
  });

  it('falls back to the global matrix without a camera (UAV / oblique)', () => {
    expect(getSectionMatrix({ path: 'a.csv', name: 'a', level: 2 }, undefined, GLOBAL)).toBe(GLOBAL);
  });

  it('falls back to the global matrix before a bathymetry is loaded', () => {
    expect(getSectionMatrix({ path: undefined, name: undefined, level: 0 }, CAMERA, GLOBAL)).toBe(GLOBAL);
    expect(getSectionMatrix({ path: 'a.csv', name: 'a' }, CAMERA, GLOBAL)).toBe(GLOBAL);
  });
});
