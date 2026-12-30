/**
 * @file: useDataSlice.ts
 * @description: This hook is used to interact with the data slice of the store
 */

import { useSelector, useDispatch } from 'react-redux';
import { RootState } from '../store/store';
import type { IwaveManual } from '../../commons/iwave';
import {
  updateProcessingPar,
  setActiveImage,
  updateProcessingForm,
  setBackendWorking,
  setQuiver,
  setProcessingMask,
  setDataLoaded,
  setImages,
  setDefaultDataState,
  addMask,
  deleteMask,
  updateMask,
  setColorbarLimits,
  toggleMaskVisibility,
  toggleProcessingExtraFields,
} from '../store/data/dataSlice';
import { clearMessage, setLoading, setMessage } from '../store/ui/uiSlice';
import { setHasChanged, setRoiHeight, setSectionData, setSummary } from '../store/section/sectionSlice';
import { AnalysisError, CliError } from '../errors/errors';
import { useTranslation } from 'react-i18next';
import { verifyWindowsSizes } from '../helpers';
import { maxRoiHeight, roiHeightsByName } from '../helpers/roiHeight';
import { hasMissingBathymetry } from '../helpers/locatedBathymetry';

/**
 * @returns - Object with the methods and attributes to interact with the data slice
 */

export const useDataSlice = () => {
  const dispatch = useDispatch();
  const { processing, images, quiver, fullQuiver, isBackendWorking, isDataLoaded, hasChanged, colorbarLimits } =
    useSelector((state: RootState) => state.data);
  const { sections, activeSection, transformationMatrix } = useSelector((state: RootState) => state.section);
  const { video, issues } = useSelector((state: RootState) => state.project);

  const { t } = useTranslation();

  // Python reads every section's bath file; a missing one fails deep in the backend.
  const assertBathymetryPresent = () => {
    if (hasMissingBathymetry(issues)) throw new Error(t('ProjectIssues.bathymetryBlocksProcessing'));
  };

  let filePrefix = import.meta.env.VITE_FILE_PREFIX;
  filePrefix = filePrefix === undefined ? '' : filePrefix;

  interface ProcessingValues {
    artificialSeeding?: boolean;
    clahe?: boolean;
    clipLimit?: number;
    grayscale?: boolean;
    images?: string[];
    iwave?: boolean;
    iwaveManual?: IwaveManual | null;
    maskAuto?: boolean;
    medianTestEpsilon?: number;
    medianTestFiltering?: boolean;
    medianTestThreshold?: number;
    removeBackground?: boolean;
    stdFiltering?: boolean;
    stdThreshold?: number;
    step1?: number;
    step2?: number;
    stiv?: boolean;
    showMask?: boolean;
  }

  /**
   * Method to update the processing slice.
   * Depending on the values of the object, it will update the images or the step1 attribute.
   * @param value - Object with the values to update the processing slice
   */

  const onUpdateProcessing = (value: ProcessingValues) => {
    const updatedForm = { ...processing.form };

    Object.keys(value).forEach((key) => {
      const typedKey = key as keyof ProcessingValues;
      if (value[typedKey] !== undefined) {
        updatedForm[typedKey] = value[typedKey];
        if (typedKey === 'step1') {
          updatedForm['step2'] = value[typedKey] / 2;
        }
      }
    });

    dispatch(updateProcessingForm(updatedForm));

    if (value.images) {
      dispatch(updateProcessingPar(value.images));
    }
  };

  /**
   * Method to set the active image.
   * @param value - Number with the index of the image to set as active
   */

  const onSetActiveImage = async (value: number) => {
    dispatch(setActiveImage(value));
  };

  /**
   * Method to get the quiver test.
   * It will set the processing to true while the quiver is being processed.
   * Once the quiver is obtained, it will set the quiver and the processing to false.
   * If an error occurs, it will be logged.
   * @returns - Object with the quiver values
   */

  const onSetQuiverTest = async () => {
    assertBathymetryPresent();
    dispatch(setBackendWorking(true));
    const ipcRenderer = window.ipcRenderer;
    const { bbox, form } = processing;
    const { paths, active } = images;
    const framesToTest = [paths[active], paths[active + 1]];

    try {
      const result = verifyWindowsSizes(form.step1, bbox ? bbox : false);
      if (result) {
        throw new Error(result.message);
      }

      const { data, error } = await ipcRenderer.invoke('get-quiver-test', {
        framesToTest: framesToTest,
        formValues: { ...form, heightRoi: maxRoiHeight(sections) },
      });

      if (error?.message) {
        throw new Error(error.message);
      }
      dispatch(
        setQuiver({
          quiver: {
            x: data.x,
            y: data.y,
            u: data.u,
            v: data.v,
            typevector: data.typevector,
            u_median: data.u_median,
            v_median: data.v_median,
            test: true,
            testFrameIndex: active,
          },
        })
      );

      dispatch(setBackendWorking(false));
    } catch (error) {
      console.log(error);
      dispatch(setBackendWorking(false));
      if (error instanceof Error) {
        throw new AnalysisError(error.message, t);
      }
    }
  };

  /**
   * Method to get the quiver of all the images.
   * It will set the processing to true while the quiver is being processed.
   * Once the quiver is obtained, it will set the quiver and the processing to false.
   * If an error occurs, it will be logged.
   * @returns - Object with the quiver values
   */

  const onSetQuiverAll = async () => {
    assertBathymetryPresent();
    dispatch(setBackendWorking(true));
    const ipcRenderer = window.ipcRenderer;
    try {
      const { bbox, form } = processing;
      const result = verifyWindowsSizes(form.step1, bbox ? bbox : false);
      if (result) {
        throw new Error(result.message);
      }

      const { data, error } = await ipcRenderer.invoke('get-quiver-all', {
        formValues: { ...processing.form, heightRoi: maxRoiHeight(sections) },
        numStationsList: sections.map((section) => section.numStations),
      });
      if (error?.message) {
        console.log(error.message);
        if (error.message === 'Process was killed') return;
        throw new Error(error.message);
      }
      const { x, y, u, v, typevector, u_median, v_median } = data;
      dispatch(
        setQuiver({
          quiver: {
            x: x,
            y: y,
            u: u,
            v: v,
            typevector: typevector,
            u_median: u_median,
            v_median: v_median,
            test: false,
          },
        })
      );
      dispatch(setBackendWorking(false));
    } catch (error) {
      dispatch(setBackendWorking(false));
      if (error instanceof Error) {
        throw new AnalysisError(error.message, t);
      }
    }
  };

  const onKillBackend = async () => {
    const ipcRenderer = window.ipcRenderer;

    const environment = process.env.NODE_ENV;

    const handler = environment === 'development' ? 'kill-river-cli' : 'kill-river-cli';

    try {
      await ipcRenderer.invoke(handler);
      dispatch(setBackendWorking(false));
      return true;
    } catch (error) {
      console.log(error);
      return false;
    }
  };

  // type can be 'single' or 'all'

  const onGetResultData = async (type: string) => {
    assertBathymetryPresent();
    if (isBackendWorking) return;

    const ipcRenderer = window.ipcRenderer;
    dispatch(setBackendWorking(true));
    dispatch(setMessage(t('Loader.results')));

    if (type === 'single') {
      const section = sections[activeSection];
      try {
        const { data, error } = await ipcRenderer.invoke('get-results-single', {
          step: video.parameters.step,
          fps: video.data.fps,
          sectionIndex: activeSection,
          alpha: section.alpha,
          num_stations: section.numStations,
          interpolated: section.interpolated,
          activeCheck: section.data?.activeCheck,
          name: section.name,
          showVelocityStd: section.data?.showVelocityStd,
          showPercentile: section.data?.showPercentile,
          artificialSeeding: section.artificialSeeding,
        });

        if (error?.message) {
          throw new Error(error.message);
        }

        dispatch(
          setSectionData({
            sectionIndex: activeSection,
            sectionData: {
              ...data[section.name],
              activeCheck: data[section.name].check,
            },
          })
        );
        dispatch(setSummary(data.summary));
        dispatch(setBackendWorking(false));
        dispatch(clearMessage());
      } catch (error) {
        dispatch(setBackendWorking(false));
        if (error instanceof Error) {
          throw new CliError(error.message, t);
        }
        dispatch(clearMessage());
      }
    } else {
      dispatch(setLoading(true));

      try {
        const { data, error } = await ipcRenderer.invoke('get-results-all', {
          step: video.parameters.step,
          fps: video.data.fps,
          numSections: sections.length,
          numStationsList: sections.map((section) => section.numStations),
        });
        if (error?.message) {
          throw new Error(error.message);
        }

        sections.map((section, index) => {
          if (data[section.name]) {
            dispatch(
              setSectionData({
                sectionIndex: index,
                sectionData: {
                  ...data[section.name],
                  activeCheck: data[section.name].check,
                },
              })
            );
          }
        });
        dispatch(setSummary(data.summary));
        dispatch(setDataLoaded(true));
        dispatch(setLoading(false));
        dispatch(setBackendWorking(false));
        dispatch(clearMessage());
      } catch (error) {
        dispatch(setLoading(false));
        dispatch(setBackendWorking(false));
        if (error instanceof Error) {
          throw new CliError(error.message, t);
        }
        dispatch(clearMessage());
      }
    }
  };

  const onLoadResultData = async () => {
    const ipcRenderer = window.ipcRenderer;
    dispatch(setLoading(true));
    try {
      const { data } = await ipcRenderer.invoke('get-results-load');
      sections.map((section, index) => {
        if (data[section.name]) {
          dispatch(
            setSectionData({
              sectionIndex: index,
              sectionData: {
                ...data[section.name],
                activeCheck: data[section.name].check,
              },
            })
          );
        }
      });
      dispatch(setSummary(data.summary));
      dispatch(setDataLoaded(true));
      dispatch(setLoading(false));
    } catch (error) {
      dispatch(setLoading(false));
      if (error instanceof Error) {
        throw new CliError(error.message, t);
      }
    }
  };

  const onClearQuiver = () => {
    if (hasChanged) {
      dispatch(setQuiver({ quiver: null }));
    }
  };

  /** Sets the active section's ROI height by hand and rebuilds the mask with it. */
  const onSetRoiHeight = async (value: number) => {
    assertBathymetryPresent();
    dispatch(setBackendWorking(true));
    onClearQuiver();

    const ipcRenderer = window.ipcRenderer;
    const updated = sections.map((section, index) =>
      index === activeSection ? { ...section, roiHeight: value, roiHeightManual: true } : section
    );

    try {
      const { maskPath, bbox, error } = await ipcRenderer.invoke('create-mask-and-bbox', {
        height_roi: maxRoiHeight(updated),
        roi_heights: roiHeightsByName(updated),
        data: isDataLoaded,
        user_masks: processing.masks,
        is_roi_calulation: true,
      });

      if (error?.message) {
        throw new Error(error.message);
      }

      dispatch(setRoiHeight({ index: activeSection, value, manual: true }));
      dispatch(setProcessingMask({ mask: filePrefix + maskPath, bbox }));
      dispatch(setBackendWorking(false));
    } catch (error) {
      dispatch(setBackendWorking(false));
      if (error instanceof Error) {
        throw new CliError(error.message, t);
      }
    }
  };

  const onSetAnalizing = (value: boolean) => {
    dispatch(setBackendWorking(value));
  };

  const onSetImages = (paths: string[], clean?: boolean) => {
    dispatch(setImages({ paths: paths }));

    if (clean) return;

    window.ipcRenderer.removeAllListeners('all-frames');
  };

  const onSetDefaultDataState = () => {
    dispatch(setDefaultDataState());
  };

  const onAddMask = () => {
    const { data, parameters } = video;
    const { width, height } = data;
    const { factor } = parameters;

    // Triangle points
    const points = [
      { x: (width * factor) / 2, y: (height * factor) / 2 - height * factor * 0.1 },
      { x: (width * factor) / 2 - width * factor * 0.075, y: (height * factor) / 2 + height * factor * 0.1 },
      { x: (width * factor) / 2 + width * factor * 0.075, y: (height * factor) / 2 + height * factor * 0.1 },
    ];

    dispatch(setHasChanged({ value: true }));
    dispatch(addMask(points));
  };

  const onDeleteMask = (index: number) => {
    dispatch(setHasChanged({ value: true }));
    dispatch(deleteMask(index));
  };

  const onUpdateMaskPoints = (maskIndex: number, points: { x: number; y: number }[]) => {
    dispatch(setHasChanged({ value: true }));
    dispatch(updateMask({ index: maskIndex, points }));
  };

  const onUpdateActiveMask = (index: number) => {
    if (index === processing.activeMaskIndex) {
      dispatch(updateMask(null));
      return;
    }
    dispatch(updateMask({ index }));
  };

  const onToggleMaskVisibility = (index: number) => {
    dispatch(toggleMaskVisibility(index));
  };

  const onSetManualColorbarLimits = (min: number, max: number, refresh: boolean) => {
    if (refresh) {
      window.ipcRenderer.invoke('set-colorbar-limits', { min: null, max: null });
      dispatch(setColorbarLimits({ min: null, max: null, default: true }));
    } else {
      window.ipcRenderer.invoke('set-colorbar-limits', { min: min, max: max });
      dispatch(setColorbarLimits({ min: min, max: max, default: false }));
    }
  };

  const onToggleProcessingExtraFields = () => {
    dispatch(toggleProcessingExtraFields());
  };

  interface ExportGifParams {
    image: { width: number; height: number };
    factor: number;
    fps: number;
    step: number;
    colorbarLimits: { min: number; max: number };
    unitSistem: string;
  }

  const onExportGif = async ({ image, factor, fps, step, colorbarLimits, unitSistem }: ExportGifParams) => {
    // dispatch(setBackendWorking(true));
    const ipcRenderer = window.ipcRenderer;

    try {
      const { time, path } = await ipcRenderer.invoke('get-gif', {
        image,
        quiver,
        factor,
        fps,
        sections,
        transformationMatrix,
        step,
        colorbarLimits,
        unitSistem,
      });
      // dispatch(setBackendWorking(false));

      return { time, path };
    } catch (error) {
      console.log(error);
      return {
        message: 'Error creating gif',
      };
    }
  };

  return {
    // ATRIBUTES
    isBackendWorking,
    images,
    processing,
    quiver,
    fullQuiver,
    colorbarLimits,

    // METHODS
    onAddMask,
    onClearQuiver,
    onDeleteMask,
    onExportGif,
    onGetResultData,
    onKillBackend,
    onLoadResultData,
    onSetRoiHeight,
    onSetActiveImage,
    onSetAnalizing,
    onSetDefaultDataState,
    onSetImages,
    onSetManualColorbarLimits,
    onSetQuiverAll,
    onSetQuiverTest,
    onToggleMaskVisibility,
    onToggleProcessingExtraFields,
    onUpdateActiveMask,
    onUpdateMaskPoints,
    onUpdateProcessing,
  };
};
