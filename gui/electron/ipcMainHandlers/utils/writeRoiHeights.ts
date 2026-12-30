import * as fs from 'fs';
import { sanitizeNonStandardJsonTokens } from './sanitizeJson';

export type RoiHeights = Record<string, { roi_height: number; roi_height_manual: boolean }>;

/** Saves each section's ROI height in xsections.json. Returns the previous content, to undo it. */
export async function writeRoiHeights(xsectionsPath: string, roiHeights: RoiHeights): Promise<string> {
  const previous = await fs.promises.readFile(xsectionsPath, 'utf-8');
  const xsections = JSON.parse(sanitizeNonStandardJsonTokens(previous));
  for (const [name, values] of Object.entries(roiHeights)) {
    if (xsections[name]) Object.assign(xsections[name], values);
  }
  await fs.promises.writeFile(xsectionsPath, JSON.stringify(xsections, null, 4), 'utf-8');
  return previous;
}
