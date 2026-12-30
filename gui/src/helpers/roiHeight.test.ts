import { maxRoiHeight, needsRoiHeight, roiHeightsByName } from './roiHeight';

describe('needsRoiHeight', () => {
  it.each([
    ['new section', {}, true],
    ['recommended, untouched', { roiHeight: 3 }, false],
    ['recommended, own geometry edited', { roiHeight: 3, roiHeightStale: true }, true],
    ['set by hand, own geometry edited', { roiHeight: 3, roiHeightManual: true, roiHeightStale: true }, false],
  ])('%s', (_case, section, expected) => {
    expect(needsRoiHeight({ name: 'CS', ...section })).toBe(expected);
  });
});

it('writes heights by section name and skips sections without one', () => {
  const sections = [
    { name: 'A', roiHeight: 3 },
    { name: 'B', roiHeight: 8, roiHeightManual: true },
    { name: 'C' },
  ];
  expect(roiHeightsByName(sections)).toEqual({
    A: { roi_height: 3, roi_height_manual: false },
    B: { roi_height: 8, roi_height_manual: true },
  });
  expect(maxRoiHeight(sections)).toBe(8);
  expect(maxRoiHeight([{}])).toBe(0);
});
