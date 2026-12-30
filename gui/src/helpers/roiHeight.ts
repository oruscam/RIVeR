import type { Section } from '../store/section/types';

/** What xsections.json stores about the ROI height of a section. */
export interface SectionRoiHeight {
  roi_height: number;
  roi_height_manual: boolean;
}

type RoiSection = Pick<Section, 'name' | 'roiHeight' | 'roiHeightManual' | 'roiHeightStale'>;

/** A hand-set height is never replaced; a recommended one only after its own geometry changed. */
export const needsRoiHeight = ({ roiHeight, roiHeightManual, roiHeightStale }: RoiSection) =>
  !roiHeight || (!roiHeightManual && !!roiHeightStale);

/** Heights by section name, in the shape saved in xsections.json. Sections without one are left out. */
export const roiHeightsByName = (sections: RoiSection[]): Record<string, SectionRoiHeight> =>
  Object.fromEntries(
    sections
      .filter(({ roiHeight }) => !!roiHeight)
      .map(({ name, roiHeight, roiHeightManual }) => [
        name,
        { roi_height: roiHeight as number, roi_height_manual: !!roiHeightManual },
      ])
  );

/** Largest height: the project-wide value in settings.json (processing.roi_height). 0 = none yet. */
export const maxRoiHeight = (sections: Pick<Section, 'roiHeight'>[]) =>
  Math.max(0, ...sections.map(({ roiHeight }) => roiHeight ?? 0));
