import { getMeanWaterLevel } from './getMeanWaterLevel';

describe('getMeanWaterLevel', () => {
  it('averages the levels of the sections with a bathymetry', () => {
    expect(
      getMeanWaterLevel([
        { path: 'a.csv', level: 10 },
        { path: 'b.csv', level: 12 },
      ])
    ).toBe(11);
  });

  it('ignores sections without a bathymetry', () => {
    expect(
      getMeanWaterLevel([
        { path: 'a.csv', level: 10 },
        { path: undefined, level: 0 },
      ])
    ).toBe(10);
  });

  it('returns undefined when no section has a bathymetry', () => {
    expect(getMeanWaterLevel([{ path: undefined, level: 0 }])).toBeUndefined();
  });
});
