/**
 * @file useSectionSlice.ts
 * @description This file contains the custom hook to interact with the section slice.
 */

import { useSelector, useDispatch } from 'react-redux';
import { RootState } from '../store/store';
import {
  setDirPoints,
  setDrawLine,
  setIsDraggingPoint,
  addSection,
  setActiveSection,
  setPixelSize,
  setRealWorldPoints,
  setRealWorldPointsAt,
  updateSection,
  changeSectionData,
  setSectionPoints,
  setBathimetry,
  setHasChanged,
  setRoiHeight,
  deleteSection,
  updateSectionsCounter,
  setTransformationMatrix,
  setDefaultSectionState,
  setSectionWorking,
  clearResults,
} from '../store/section/sectionSlice';
import { clearMessage, setLoading, setMessage } from '../store/ui/uiSlice';
import { resolveSectionBathymetry } from '../store/project/projectSlice';
import { FieldValues } from 'react-hook-form';
import {
  adapterCrossSections,
  findWetSegments,
  getBathimetryValues,
  getDirectionVector,
  getNewCanvasPositions,
  setChangesByForm,
} from '../helpers';
import { setProcessingMask, setQuiver } from '../store/data/dataSlice';
import { DEFAULT_ALPHA, DEFAULT_NUM_STATIONS, DEFAULT_POINTS, UNIT_CONVERSIONS } from '../constants/constants';
import { CanvasPoint, FormPoint, onGetBathimetryTypes, Point } from '../types';
import { Bathimetry, Section, SectionData, Technique } from '../store/section/types';
import { ResourceNotFoundError } from '../errors/errors';
import { canSwapBanks, swapEnds } from '../helpers/swapSectionBanks';
import { maxRoiHeight, needsRoiHeight, roiHeightsByName } from '../helpers/roiHeight';
import { getMeanWaterLevel } from '../helpers/getMeanWaterLevel';
import { useTranslation } from 'react-i18next';
import {
  transformPixelToRealWorld,
  transformRealWorldToPixel,
  computePixelSize,
  getTransformationFromCameraMatrix,
} from '../../commons/coordinates';

/**
 * Interface to define the methods and attributes to interact with the section slice.
 * The section slice contains the information of the pixel_size section (step4) and the cross sections (step5).
 * By default, we have pixel_size and CS_default_1.
 * @returns - Object with the methods and attributes to interact with the section slice
 */

export const useSectionSlice = () => {
  const {
    sections,
    activeSection,
    summary,
    sectionsCounter,
    transformationMatrix,
    pixelSolution,
    isSectionWorking,
    isDraggingPoint,
  } = useSelector((state: RootState) => state.section);
  const { processing } = useSelector((state: RootState) => state.data);
  // The store always holds real-world coordinates in SI (m). We need the user's
  // selected unit to convert their input back to SI before dispatching.
  const unitSistem = useSelector((state: RootState) => state.project.projectDetails.unitSistem);
  const toSI = (value: number) => (unitSistem === 'imperial' ? value * UNIT_CONVERSIONS.FT_TO_M : value);
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const ipcamCameraMatrix = useSelector((state: RootState) =>
    state.project.type === 'ipcam' ? state.ipcam.cameraSolution?.cameraMatrix : undefined
  );

  /**
   * IPcam: one matrix for all sections, built at the mean of their water levels.
   * Saves it and remaps every section's points with it.
   * @param list - The sections as they will be in the store (index = store index).
   * @param bathimetries - Their bathymetries, with any pending change applied.
   */
  const applyMeanLevelMatrix = async (cameraMatrix: number[][], list: Section[], bathimetries: Bathimetry[]) => {
    const meanLevel = getMeanWaterLevel(bathimetries);
    if (meanLevel === undefined) return;

    const matrix = getTransformationFromCameraMatrix(cameraMatrix, meanLevel);
    dispatch(setTransformationMatrix({ transformationMatrix: matrix as [number[], number[], number[]] }));
    await window.ipcRenderer.invoke('save-transformation-matrix', { transformationMatrix: matrix });

    list.forEach(({ dirPoints, pixelSize }, index) => {
      if (dirPoints.length < 2) return;
      const par1 = transformPixelToRealWorld(dirPoints[0].x, dirPoints[0].y, matrix);
      const par2 = transformPixelToRealWorld(dirPoints[1].x, dirPoints[1].y, matrix);
      const rwCalculated = [
        { x: par1[0], y: par1[1] },
        { x: par2[0], y: par2[1] },
      ];
      dispatch(setRealWorldPointsAt({ points: rwCalculated, index }));
      dispatch(setHasChanged({ value: true, index }));
      const { width, leftBank } = bathimetries[index];
      onUpdateSectionPoints(rwCalculated, matrix, pixelSize.rwLength, width, leftBank, index);
    });
  };

  /**
   *
   * @param canvasPoint | null - Object with the points in pixels and the factor to convert to real world coordinates.
   * @param formPoint | null - Object with the real world coordinates and the position to update. This can be passed in formPixelSize or formCrossSections, by the child component pixelCoordinates.
   */

  const onSetDirPoints = async (canvasPoint: CanvasPoint | null, formPoint: FormPoint | null) => {
    const { rwPoints, dirPoints, bathimetry } = sections[activeSection];

    // Unchanged form value (e.g. blur after Enter): nothing to do. Going on would
    // reset pixelSize to 0 and wipe sectionPoints.
    if (formPoint) {
      const { firstFlag, secondFlag } = setChangesByForm(formPoint, dirPoints);
      if (!firstFlag && !secondFlag) return;
    }

    // Clean section points for better visualization.
    onUpdateSectionPoints([]);
    dispatch(setHasChanged({ value: true }));

    // Moving a marker changes the geometry every downstream result was computed
    // from, so those results are now wrong. Drop them here rather than waiting
    // for the next run: until they are cleared the UI keeps rendering them as
    // if they described the new geometry — most visibly the station search
    // lines, which take their positions from data.east/data.north and would
    // otherwise stay pinned where the markers used to be.
    // The mask is rebuilt from ALL sections in onSetSections,
    // which is why this invalidates every section's results, not just this one.
    dispatch(clearResults());

    /**
     * The flags are used to avoid unnecessary calculations.
     * If flag1 is true, the first point is being modified.
     * If flag2 is true, the second point is being modified.
     */

    let flag1 = false;
    let flag2 = false;

    /**
     * The newPoints variable is used to store the new points after the modification.
     */

    let newPoints;

    /**
     * If canvasPoint is not null, the points are being modified by the user in the canvas.
     */

    if (canvasPoint) {
      const { points, firstFlag, secondFlag } = getNewCanvasPositions(canvasPoint, flag1, flag2);
      newPoints = points;
      flag1 = firstFlag;
      flag2 = secondFlag;
    }

    /**
     * If formPoint is not null, the real world coordinates are being modified by the user in the form.
     * The newPoints variable is calculated by updating the point in the position specified in the formPoint object.
     */

    if (formPoint) {
      const { points, firstFlag, secondFlag } = setChangesByForm(formPoint, dirPoints);
      newPoints = points;
      flag1 = firstFlag;
      flag2 = secondFlag;
    }

    /**
     * The new points are stored in the section slice, if the points are different from the current points.
     */

    if (newPoints) {
      if (newPoints[0].x === newPoints[1].x && newPoints[0].y === newPoints[1].y) {
        console.error('Los puntos no pueden ser iguales.');
        newPoints = dirPoints; // Revertir a los puntos originales
        flag1 = false;
        flag2 = false;
        dispatch(setDirPoints(newPoints as Point[]));
        // Releasing the mouse always ends "draw direction" mode, whether the
        // line just drawn is valid (below) or degenerate (reverted, here).
        dispatch(setDrawLine(false));
      } else {
        dispatch(setDirPoints(newPoints as Point[]));
        dispatch(setDrawLine(false));
      }
    }

    if (canvasPoint?.mode === 'only-pixel') return;

    /**
     * If the active section is greater than 0, the real world coordinates are calculated.
     * by converting the pixel points to real world coordinates.
     * The real world coordinates are stored in the section slice.
     * The pixel size is calculated by the difference between the real world coordinates.
     * The pixel size is stored in the section slice.
     */

    if (activeSection >= 0) {
      let rwCalculated: Point[] = [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ];

      dispatch(setSectionWorking(true));
      if (newPoints && flag1 && flag2) {
        const par1 = transformPixelToRealWorld(newPoints[0].x, newPoints[0].y, transformationMatrix);
        const par2 = transformPixelToRealWorld(newPoints[1].x, newPoints[1].y, transformationMatrix);
        rwCalculated = [
          { x: par1[0], y: par1[1] },
          { x: par2[0], y: par2[1] },
        ];
        dispatch(setRealWorldPoints(rwCalculated));
      } else if (newPoints && flag1) {
        const par1 = transformPixelToRealWorld(newPoints[0].x, newPoints[0].y, transformationMatrix);
        rwCalculated = [{ x: par1[0], y: par1[1] }, rwPoints[1]];
        dispatch(setRealWorldPoints(rwCalculated));
      } else if (newPoints && flag2) {
        const par2 = transformPixelToRealWorld(newPoints[1].x, newPoints[1].y, transformationMatrix);
        rwCalculated = [rwPoints[0], { x: par2[0], y: par2[1] }];
        dispatch(setRealWorldPoints(rwCalculated));
      }

      const { size, rwLength } = computePixelSize(newPoints as Point[], rwCalculated);
      dispatch(setPixelSize({ size, rwLength }));
      dispatch(setDirPoints(newPoints as Point[]));

      if (bathimetry.width) {
        onUpdateSectionPoints(
          rwCalculated as Point[],
          transformationMatrix,
          rwLength,
          bathimetry.width,
          bathimetry.leftBank
        );
      }
      dispatch(setSectionWorking(false));
    } else {
      const { size, rwLength } = computePixelSize(newPoints as Point[], rwPoints);
      dispatch(setPixelSize({ size, rwLength }));
      dispatch(setHasChanged({ value: true }));
    }
  };

  /**
   * Function to update the real world coordinates of the active section.
   * @param point | string | number - The new value of the real world coordinate.
   * @param position | string - The position of the real world coordinate to update.
   */

  const onSetRealWorld = async (value: string | number, position: string) => {
    const { rwPoints, dirPoints, bathimetry } = sections[activeSection];

    dispatch(setHasChanged({ value: true }));
    /**
     * The newPoints variable is used to store the new real world coordinates after the modification.
     * The flags are used to avoid unnecessary calculations.
     * If flag1 is true, the first point is being modified.
     * If flag2 is true, the second point is being modified.
     * If flag1 and flag2 are false, the real world coordinates are not being modified.
     */

    let newPoints: Point[];
    let flag1 = false;
    let flag2 = false;
    // The form holds values in the user's unit (ft when imperial); the store
    // must stay in SI, so convert before feeding setChangesByForm.
    const numericValue = typeof value === 'number' ? value : parseFloat(value);
    const siValue = isFinite(numericValue) ? toSI(numericValue) : value;
    const { points, firstFlag, secondFlag } = setChangesByForm({ value: siValue, position }, rwPoints);
    newPoints = points;
    flag1 = firstFlag;
    flag2 = secondFlag;

    /**
     * The new real world coordinates are stored in the section slice.
     */
    if (newPoints) {
      if (newPoints[0].x === newPoints[1].x && newPoints[0].y === newPoints[1].y) {
        console.error('Los puntos no pueden ser iguales.');
        newPoints = rwPoints;
        flag1 = false;
        flag2 = false;
      } else {
        dispatch(setRealWorldPoints(newPoints));
      }
    }

    /**
     * If the active section is greater than 0, the pixel coordinates are calculated.
     * The pixel coordinates are calculated by converting the real world coordinates to pixel coordinates.
     * The pixel coordinates are stored in the section slice.
     * The pixel size is calculated by the difference between the real world coordinates.
     * The pixel size is stored in the section slice.
     */

    if (activeSection >= 0 && newPoints !== rwPoints) {
      let pixelCalulated: Point[] = [
        { x: 0, y: 0 },
        { x: 0, y: 0 },
      ];

      dispatch(setSectionWorking(true));
      if (flag1) {
        const pix_coordinates = transformRealWorldToPixel(newPoints[0].x, newPoints[0].y, transformationMatrix);
        pixelCalulated = [{ x: pix_coordinates[0], y: pix_coordinates[1] }, dirPoints[1]];
      } else if (flag2) {
        const pix_coordinates = transformRealWorldToPixel(newPoints[1].x, newPoints[1].y, transformationMatrix);
        pixelCalulated = [dirPoints[0], { x: pix_coordinates[0], y: pix_coordinates[1] }];
      }
      const { size, rwLength } = computePixelSize(pixelCalulated, newPoints);

      dispatch(setPixelSize({ size, rwLength }));
      dispatch(setDirPoints(pixelCalulated));

      if (bathimetry.width) {
        onUpdateSectionPoints(
          newPoints as Point[],
          transformationMatrix,
          rwLength,
          bathimetry.width,
          bathimetry.leftBank
        );
      }
      dispatch(setSectionWorking(false));
    } else {
      const { size, rwLength } = computePixelSize(dirPoints, newPoints);
      dispatch(setPixelSize({ size, rwLength }));
      dispatch(setHasChanged({ value: true }));
    }
  };

  /**
   * Function to set the active section.
   * The active section is the section that is being modified by the user.
   * @param index | number - The index of the section to set as active.
   */

  /**
   * Exchanges the left and right banks of the active section, for a line drawn
   * the wrong way round. Neither end moves; the stations and the bathymetry are
   * laid out again from the new left bank.
   */
  const onSwapBanks = () => {
    const { rwPoints, dirPoints, bathimetry, pixelSize } = sections[activeSection];
    if (!canSwapBanks(dirPoints)) return;

    // The orientation is part of the geometry every result was computed from,
    // so the results go, exactly as when a pin is moved (see onSetDirPoints).
    dispatch(setHasChanged({ value: true }));
    dispatch(clearResults());

    const swappedRw = swapEnds(rwPoints);
    dispatch(setDirPoints(swapEnds(dirPoints)));
    dispatch(setRealWorldPoints(swappedRw));

    if (bathimetry.width) {
      onUpdateSectionPoints(
        swappedRw,
        transformationMatrix,
        pixelSize.rwLength,
        bathimetry.width,
        bathimetry.leftBank
      );
    }
  };

  const onSetActiveSection = (index: number) => {
    dispatch(setActiveSection(index));
  };

  /**
   * Function to set the sections in the section slice.
   * And generate the mask and the bounding box of the image with sections data.
   * And get the images to create the carousel.
   * @param formData | FieldValues - from useFormHook
   */

  const onSetSections = async (_formData: FieldValues, type: string) => {
    dispatch(setLoading(true));

    let filePrefix = import.meta.env.VITE_FILE_PREFIX;
    filePrefix = filePrefix === undefined ? '' : filePrefix;

    const ipcRenderer = window.ipcRenderer;
    let updatedSection = [...sections];

    let hasChanged = false;
    for (let i = 0; i < sections.length; i++) {
      if (sections[i].hasChanged === true) {
        hasChanged = true;
        break;
      }
    }

    if (sectionsCounter !== sections.length) {
      hasChanged = true;
    }

    if (hasChanged === false) {
      dispatch(setLoading(false));
      return;
    }

    /**
     * We need to transform pixel points section to real world, for mask and height roight
     */

    sections.map(async (section, index) => {
      const { sectionPoints } = section;
      const par1 = transformPixelToRealWorld(sectionPoints[0].x, sectionPoints[0].y, transformationMatrix);
      const par2 = transformPixelToRealWorld(sectionPoints[1].x, sectionPoints[1].y, transformationMatrix);

      const rwPoints = [
        { x: par1[0], y: par1[1] },
        { x: par2[0], y: par2[1] },
      ];

      updatedSection[index] = { ...section, sectionPointsRW: rwPoints };
      dispatch(setHasChanged({ value: false, index: index }));
    });

    dispatch(updateSectionsCounter(sections.length));
    const data = adapterCrossSections(updatedSection);
    const { masks } = processing;

    /**
     * The sections are stored in the section slice.
     * Each section gets its own ROI height; only new or edited ones are recommended again.
     * The mask and the bounding box are created and stored in the data slice.
     * The images are stored in the data slice.
     * The calculation is here because, we have the sections data.
     */

    try {
      await ipcRenderer.invoke('set-sections', { data, userMasks: masks });
      dispatch(setMessage(t('Loader.maskAndRoi')));
      if (updatedSection.some(needsRoiHeight)) {
        const { roi_heights } = await ipcRenderer.invoke(
          'recommend-roi-height',
          type === 'ipcam' ? { transformationMatrix } : undefined
        );
        updatedSection = updatedSection.map((section) =>
          needsRoiHeight(section)
            ? { ...section, roiHeight: roi_heights[section.name], roiHeightManual: false }
            : section
        );
      }
      const { maskPath, bbox } = await ipcRenderer.invoke('create-mask-and-bbox', {
        height_roi: maxRoiHeight(updatedSection),
        roi_heights: roiHeightsByName(updatedSection),
        data: false,
        user_masks: masks,
        is_roi_calulation: false,
      });
      updatedSection.forEach(({ roiHeight, roiHeightManual }, index) => {
        if (roiHeight) dispatch(setRoiHeight({ index, value: roiHeight, manual: !!roiHeightManual }));
      });
      dispatch(setProcessingMask({ mask: filePrefix + maskPath, bbox }));
      dispatch(setQuiver({ quiver: null }));
      dispatch(setLoading(false));
      dispatch(clearMessage());
    } catch (error) {
      console.log(error);
    }
  };

  /**
   * Function to update the active section.
   * The function is used to update the active section with the values passed in the object.
   * The values that can be updated are:
   * - drawLine: boolean - The flag to draw the line in the canvas.
   * - lineLength: number - The length of the line in the canvas.
   * - sectionName: string - The name of the section.
   * - file: File - The bathimetry file.
   * - level: number - The level of the bathimetry.
   * The values are updated in the section slice.
   * @param value | Update - Object with the values to update the active section.
   */

  interface Update {
    alpha?: number;
    drawLine?: boolean;
    index?: number;
    interpolated?: string;
    leftBank?: number;
    level?: number;
    lineLength?: number;
    numStations?: number;
    sectionName?: string;
    data?: any;
    artificialSeeding?: string;
    pixelSize?: number;
    imageWidth?: number;
    imageHeight?: number;
    clearBathimetry?: boolean;
  }

  const onUpdateSection = async (value: Update, cameraMatrix: number[][] | undefined) => {
    const section = sections[activeSection];
    const updatedSection = { ...section };

    if (value.drawLine !== undefined) {
      updatedSection.drawLine = !updatedSection.drawLine;
      updatedSection.dirPoints = [];
      updatedSection.sectionPoints = DEFAULT_POINTS;
      updatedSection.rwPoints = DEFAULT_POINTS;
      updatedSection.extraFields = false;
      updatedSection.pixelSize = { rwLength: 0, size: 0 };
    }

    if (value.sectionName !== undefined) {
      updatedSection.name = value.sectionName;
    }

    if (value.level !== undefined) {
      dispatch(setHasChanged({ value: true }));
      if (cameraMatrix) {
        // IPcam: only this section's level changes; the shared matrix follows the mean level.
        const wetSegments = section.bathimetry.line ? findWetSegments(section.bathimetry.line, value.level) : [];
        const x1Intersection = wetSegments[0]?.x1 ?? 0;
        const x2Intersection = wetSegments[wetSegments.length - 1]?.x2 ?? 0;
        const bathimetry = {
          ...section.bathimetry,
          level: value.level,
          width: x2Intersection - x1Intersection,
          x1Intersection,
          x2Intersection,
          wetSegments,
        };
        dispatch(setBathimetry({ bathimetry }));
        const bathimetries = sections.map((s, i) => (i === activeSection ? bathimetry : s.bathimetry));
        await applyMeanLevelMatrix(cameraMatrix, sections, bathimetries);
        return;
      }
      const wetSegments = section.bathimetry.line ? findWetSegments(section.bathimetry.line, value.level) : [];
      const x1Intersection = wetSegments[0]?.x1 ?? 0;
      const x2Intersection = wetSegments[wetSegments.length - 1]?.x2 ?? 0;
      const bathWidth = x2Intersection - x1Intersection;

      dispatch(
        setBathimetry({
          bathimetry: {
            ...section.bathimetry,
            level: value.level,
            width: bathWidth,
            x1Intersection,
            x2Intersection,
            wetSegments,
          },
        })
      );

      onUpdateSectionPoints(
        updatedSection.rwPoints,
        transformationMatrix,
        updatedSection.pixelSize.rwLength,
        bathWidth,
        updatedSection.bathimetry.leftBank
      );

      return;
    }

    if (value.leftBank !== undefined) {
      dispatch(
        setBathimetry({
          bathimetry: {
            ...section.bathimetry,
            leftBank: value.leftBank,
          },
        })
      );
      dispatch(setHasChanged({ value: true }));

      onUpdateSectionPoints(
        updatedSection.rwPoints,
        transformationMatrix,
        updatedSection.pixelSize.rwLength,
        updatedSection.bathimetry.width,
        value.leftBank
      );

      return;
    }

    if (value.alpha !== undefined) {
      updatedSection.alpha = parseFloat(value.alpha.toFixed(2));
    }

    if (value.numStations !== undefined) {
      updatedSection.numStations = value.numStations;
    }

    if (value.interpolated !== undefined) {
      updatedSection.interpolated = !section.interpolated;
    }

    if (value.artificialSeeding !== undefined) {
      updatedSection.artificialSeeding = !section.artificialSeeding;
    }

    if (value.clearBathimetry) {
      updatedSection.bathimetry = { path: undefined, name: undefined, level: 0 };
      updatedSection.extraFields = false;
    }

    // num_stations and alpha are the two fields here that adapterCrossSections writes
    // into xsections.json, and that write only happens via set-sections — which
    // onSetSections skips wholesale when no section is flagged as changed. Without
    // flagging, the new value lives in the store but never reaches the file, so the
    // next Analize runs `--num-stations <new>` against an xsections.json still holding
    // the old count and its old-length per-station arrays. Moving a bank point was the
    // only way to set this flag, which is why nudging one "fixed" the error.
    // interpolated/artificialSeeding are deliberately excluded: they reach the backend
    // as CLI flags, not through xsections.json.
    if (value.numStations !== undefined || value.alpha !== undefined) {
      dispatch(setHasChanged({ value: true }));
    }

    dispatch(updateSection(updatedSection));
  };

  /**
   * Function to add a new section to the sections slice.
   * The new section is added to the sections slice.
   * The new section is a copy of the default section.
   * The name of the new section is CS_default_{sectionNumber}.
   * @param sectionNumber | number - The number of the section to add.
   */

  const onAddSection = (sectionNumber: number) => {
    let str = `CS_default_${sectionNumber}`;
    while (sections.map((section) => section.name).includes(str)) {
      sectionNumber += 1;
      str = `CS_default_${sectionNumber}`;
    }
    const section: Section = {
      name: str,
      drawLine: false,
      sectionPoints: DEFAULT_POINTS,
      dirPoints: DEFAULT_POINTS,
      bathimetry: {
        path: undefined,
        name: undefined,
      },
      pixelSize: { size: 0, rwLength: 0 },
      rwPoints: DEFAULT_POINTS,
      extraFields: false,
      numStations: DEFAULT_NUM_STATIONS,
      alpha: DEFAULT_ALPHA,
      interpolated: true,
      hasChanged: false,
      artificialSeeding: false,
      activeTechnique: 'lspiv',
    };
    dispatch(addSection(section));
  };

  /**
   * Function to delete the active section.
   * The active section is deleted from the sections slice.
   */

  const onDeleteSection = () => {
    // A deleted section no longer needs its missing bathymetry.
    dispatch(resolveSectionBathymetry(sections[activeSection].name));
    dispatch(deleteSection());
    // IPcam: the mean level, and so the shared matrix, may change without this section.
    if (ipcamCameraMatrix) {
      const remaining = sections.filter((_, index) => index !== activeSection);
      applyMeanLevelMatrix(
        ipcamCameraMatrix,
        remaining,
        remaining.map((section) => section.bathimetry)
      );
    }
  };

  const onSetExtraFields = () => {
    const section = sections[activeSection];
    dispatch(updateSection({ ...section, extraFields: !section.extraFields }));
  };

  const onSetActiveTechnique = (technique: Technique) => {
    const section = sections[activeSection];
    dispatch(updateSection({ ...section, activeTechnique: technique }));
  };

  interface ChangeDataValues {
    type: string;
    rowIndex?: number;
    data?: any;
  }

  const onChangeDataValues = (object: ChangeDataValues) => {
    const { data } = sections[activeSection];
    if (object.type === 'check' && data && object.rowIndex !== undefined) {
      const { activeCheck } = data;
      const updatedCheck = [...activeCheck];
      updatedCheck[object.rowIndex] = !activeCheck[object.rowIndex];

      dispatch(changeSectionData({ ...data, activeCheck: updatedCheck }));
    }
    if (object.type === 'showVelocityStd') {
      if (data) {
        dispatch(
          changeSectionData({
            ...data,
            showVelocityStd: !data.showVelocityStd,
          })
        );
      }
    }
    if (object.type === 'showPercentile') {
      if (data) {
        dispatch(changeSectionData({ ...data, showPercentile: !data.showPercentile }));
      }
    }
    if (object.type === 'showStiv') {
      if (data) {
        dispatch(changeSectionData({ ...data, showStiv: data.showStiv === false ? true : false }));
      }
    }
    if (object.type === 'showIwave') {
      if (data) {
        dispatch(changeSectionData({ ...data, showIwave: data.showIwave === false ? true : false }));
      }
    }
    if (object.type === 'showLspiv') {
      if (data) {
        dispatch(changeSectionData({ ...data, showLspiv: data.showLspiv === false ? true : false }));
      }
    }
    if (object.type === 'showStivStd') {
      if (data) {
        dispatch(changeSectionData({ ...data, showStivStd: !data.showStivStd }));
      }
    }
    if (object.type === 'showIwaveQuality') {
      if (data) {
        dispatch(changeSectionData({ ...data, showIwaveQuality: !data.showIwaveQuality }));
      }
    }
    if (object.type === 'includeIwaveLowQuality') {
      if (data) {
        dispatch(changeSectionData({ ...data, includeIwaveLowQuality: !data.includeIwaveLowQuality }));
      }
    }
  };

  /** Replace section.data wholesale. onChangeDataValues covers the fixed set of
   *  toggles it knows about; this is for callers that compute the next data
   *  themselves, like the STIV angle override. */
  const onChangeSectionData = (data: SectionData) => {
    dispatch(changeSectionData(data));
  };

  const onGetBathimetry = async (values: onGetBathimetryTypes) => {
    const ipcRenderer = window.ipcRenderer;

    const { cameraMatrix, zLimits, controlPointsZLimits, bathimetryPath, unitSistem } = values;

    try {
      const { path, line, name, error } = await ipcRenderer.invoke('get-bathimetry', {
        path: bathimetryPath,
        zLimits,
        unitSistem,
      });

      if (error?.message) {
        throw new Error(error.message);
      }

      // A bathimetry file whose level values don't overlap the real-world Z
      // range spanned by the project's control points at all is almost
      // certainly the wrong file (or the wrong units) — reject it outright
      // instead of accepting data that can't correspond to this project.
      if (controlPointsZLimits && line?.length > 0) {
        const fileMin = Math.min(...line.map((point: Point) => point.y));
        const fileMax = Math.max(...line.map((point: Point) => point.y));
        if (fileMax < controlPointsZLimits.min || fileMin > controlPointsZLimits.max) {
          throw new Error('bathimetryOutOfZRange');
        }
      }

      if (path !== '' && path !== sections[activeSection].bathimetry.path) {
        // Each section takes its default level from its own bathymetry.
        const { data, error } = getBathimetryValues(line);

        if (error) {
          return error;
        }

        const { pixelSize, rwPoints } = sections[activeSection];
        const bathimetry = { path, name, line, ...data };
        dispatch(
          setBathimetry({
            bathimetry,
          })
        );
        // A newly imported file replaces a missing one, so its Locate card goes.
        dispatch(resolveSectionBathymetry(sections[activeSection].name));

        if (cameraMatrix) {
          const bathimetries = sections.map((s, i) => (i === activeSection ? bathimetry : s.bathimetry));
          await applyMeanLevelMatrix(cameraMatrix, sections, bathimetries);
        } else {
          onUpdateSectionPoints(rwPoints, transformationMatrix, pixelSize.rwLength, data.width, data.leftBank);
        }
      }
    } catch (error) {
      dispatch(
        updateSection({
          ...sections[activeSection],
          bathimetry: { path: undefined, level: 0, name: undefined },
          sectionPoints: DEFAULT_POINTS,
          extraFields: false,
        })
      );
      if (error instanceof Error) {
        throw new ResourceNotFoundError(error.message, t);
      }
    }
  };

  const onUpdateSectionPoints = (
    points: Point[] | [],
    matrix?: number[][],
    total_distance?: number,
    bathWidth?: number,
    leftBank?: number,
    index?: number
  ) => {
    if (points.length === 0) {
      dispatch(setSectionPoints({ points: DEFAULT_POINTS, index }));
      return;
    }

    if (!bathWidth || !total_distance) return;

    const directionVector = getDirectionVector(points);
    const offset = leftBank ? -leftBank : 0;
    let sectionPoints = [
      {
        x: points[0].x + directionVector[0] * offset,
        y: points[0].y + directionVector[1] * offset,
      },
      {
        x: points[0].x + directionVector[0] * bathWidth + directionVector[0] * offset,
        y: points[0].y + directionVector[1] * bathWidth + directionVector[1] * offset,
      },
    ];

    if (matrix) {
      const par1 = transformRealWorldToPixel(sectionPoints[0].x, sectionPoints[0].y, matrix);
      const par2 = transformRealWorldToPixel(sectionPoints[1].x, sectionPoints[1].y, matrix);
      sectionPoints = [
        { x: par1[0], y: par1[1] },
        { x: par2[0], y: par2[1] },
      ];
    }
    dispatch(setSectionPoints({ points: sectionPoints, index }));
  };

  const onSetDefaultSectionState = () => {
    dispatch(setDefaultSectionState());
  };

  // Mirrors whether a point/handle is currently being dragged on the canvas
  // (initial direction-line draw, or a later endpoint fine-tune), so the UI
  // can react to it (e.g. the form-panel focus overlay).
  const onSetIsDraggingPoint = (value: boolean) => {
    dispatch(setIsDraggingPoint(value));
  };

  return {
    activeSection,
    isSectionWorking,
    isDraggingPoint,
    sections,
    pixelSolution,
    summary,
    transformationMatrix,

    onAddSection,
    onChangeDataValues,
    onChangeSectionData,
    onDeleteSection,
    onGetBathimetry,
    onSetDefaultSectionState,
    onSetActiveSection,
    onSetActiveTechnique,
    onSetDirPoints,
    onSetExtraFields,
    onSetIsDraggingPoint,
    onSetRealWorld,
    onSetSections,
    onSwapBanks,
    onUpdateSection,
  };
};
