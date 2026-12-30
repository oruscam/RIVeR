/**
 * @file useProjectSlice.ts
 * @description This file contains the custom hook to interact with the project slice.
 */

import { useSelector, useDispatch } from 'react-redux';
import { RootState } from '../store/store';
import {
  addStepAlert,
  clearMessage,
  clearStepAlert,
  setLanguage,
  setLoading,
  setMessage,
} from '../store/ui/uiSlice';
import {
  setProjectDirectory,
  setProjectType,
  setProjectIssues,
  setVideoData,
  setFirstFramePath,
  setVideoParameters,
  setProjectDetails,
  setDefaultProjectState,
  setStabilizationActiveRegionIndex,
  toggleVideoExtraFields,
} from '../store/project/projectSlice';
import { StabilizationRegion } from '../store/project/types';
import { FieldValues } from 'react-hook-form';
import {
  addSection,
  clearResults,
  setDefaultSectionState,
  setSummary,
  setTransformationMatrix,
  updateSection,
} from '../store/section/sectionSlice';
import { MODULE_NUMBER } from '../constants/constants';
import {
  setColorbarLimits,
  loadMasks,
  setDataLoaded,
  setDefaultDataState,
  setImages,
  setProcessingMask,
  setQuiver,
  updateProcessingForm,
} from '../store/data/dataSlice';
import {
  onLoadObliquePoints,
  onLoadCrossSections,
  onLoadPixelSize,
  onLoadProcessingForm,
  onLoadVideoParameters,
} from '../helpers/index';
import { OperationCanceledError, UserSelectionError } from '../errors/errors';
import { parseTime } from '../helpers';
import { setDefaultUavState, updatePixelSize } from '../store/uav/uavSlice';
import {
  setDefaultIpcamState,
  setCameraSolution as setIpcamCameraSolution,
  setImages as setIpcamImages,
  setPoints as setIpcamPoints,
} from '../store/ipcam/ipcamSlice';
import { onLoad3dRectification } from '../helpers/loadProjectHelpers';
import { useTranslation } from 'react-i18next';
import { setDefaultObliqueState, setObliquePoints } from '../store/oblique/obliqueSlice';
import { resetAll } from '../store/global/globalSlice';
import { recordRecentProject } from '../helpers/recentProjects';
import { fpsFromInterval, frameRange, parseInterval } from '../../commons/framesSource';
import { framesImportError } from '../helpers/framesImportError';
import type { FramesFolderError, FramesFolderInfo } from '../../electron/ipcMainHandlers/framesFolder';

const createDefaultStabilizationRegion = (videoWidth: number, videoHeight: number): StabilizationRegion => {
  const size = 150;
  return {
    x: Math.max(0, Math.round((videoWidth - size) / 2)),
    y: Math.max(0, Math.round((videoHeight - size) / 2)),
    width: size,
    height: size,
  };
};

/**
 * Whether a stabilization config would produce the same result as the one
 * already extracted to disk — used to avoid marking stabilization as
 * "changed" (and forcing a re-extraction) when edits net out to a no-op,
 * e.g. enabling stabilization and disabling it again. Mirrors the >= 2
 * regions requirement used to gate the actual backend call.
 */

const isSameStabilizationConfig = (
  enabled: boolean,
  regions: StabilizationRegion[],
  committedEnabled: boolean,
  committedRegions: StabilizationRegion[]
): boolean => {
  const effective = enabled && regions.length >= 2;
  const committedEffective = committedEnabled && committedRegions.length >= 2;

  if (effective !== committedEffective) return false;
  if (!effective) return true;

  if (regions.length !== committedRegions.length) return false;
  return regions.every(
    (r, i) =>
      r.x === committedRegions[i].x &&
      r.y === committedRegions[i].y &&
      r.width === committedRegions[i].width &&
      r.height === committedRegions[i].height
  );
};

/**
 * Interface to define the methods and attributes to interact with the project slice, and access to the sections slice.
 * @returns - Object with the methods and attributes to interact with the project slice
 */

export const useProjectSlice = () => {
  const dispatch = useDispatch();
  const { projectDirectory, video, type, firstFramePath, issues, projectDetails, stabilizationActiveRegionIndex } =
    useSelector((state: RootState) => state.project);
  const { sections } = useSelector((state: RootState) => state.section);
  const uav = useSelector((state: RootState) => state.uav);
  const ipcamPoints = useSelector((state: RootState) => state.ipcam.points);
  const { images } = useSelector((state: RootState) => state.data);
  const { t } = useTranslation();

  let filePrefix = import.meta.env.VITE_FILE_PREFIX;
  filePrefix = filePrefix === undefined ? '' : filePrefix;

  /**
   * Method to initialize the project with the video file and the type of project.
   * @param video | File
   * @param type | string
   */

  const onGetVideo = async () => {
    const ipcRenderer = window.ipcRenderer;
    try {
      const { result, error } = await ipcRenderer.invoke('get-video');

      if (error) {
        console.log(error);
        if (error.type === 'user-selection-error') {
          throw new UserSelectionError(error.message);
        }
      }

      return result;
    } catch (error) {
      console.log(error);
      throw error;
    }
  };

  /** Directory dialog for a folder of already-extracted frames; null when cancelled. */
  const onGetFramesFolder = async (): Promise<{ path: string; name: string } | null> =>
    window.ipcRenderer.invoke('get-frames-folder');

  /** Count, resolution and ordered image paths of a frames folder (the open project's when no path). */
  const onInspectFramesFolder = async (path?: string): Promise<FramesFolderInfo | { error: FramesFolderError }> =>
    window.ipcRenderer.invoke('inspect-frames-folder', path ? { path } : undefined);

  const onInitProject = async (
    videoInput: {
      path: string;
      name: string;
      type: string;
      frames?: { count: number; width: number; height: number; intervalMs: number };
    },
    language: string,
    unitSistem: string
  ) => {
    dispatch(setLoading(true));

    const extension = videoInput.name.split('.').pop();
    if (!videoInput.frames && extension?.toUpperCase() !== 'MP4') {
      dispatch(setMessage(t('Loader.videoConversion')));
    }

    const ipcRenderer = window.ipcRenderer;

    try {
      const { result, error } = await ipcRenderer.invoke('init-project', {
        path: videoInput.path,
        name: videoInput.name,
        type: videoInput.type,
        language: language,
        unitSistem: unitSistem,
        frames: videoInput.frames,
      });

      if (error) {
        if (error.type === 'user-cancel-operation') {
          throw new OperationCanceledError(error.message);
        }
      }

      const videoData = {
        name: result.name,
        path: filePrefix + result.path,
        width: result.width,
        height: result.height,
        fps: result.fps,
        creation: result.creation,
        duration: result.duration,
        source: result.source,
        frameCount: result.frameCount,
        intervalMs: result.intervalMs,
      };

      // Determine the best factor for the frames extraction.
      // By default, if the video is 2688x1520 or less, the factor is 1. Orginal resolution.
      // When the resolution is higher than 2688x1520 and less than 3840x2160, the factor is 0.5.
      // If the resolution is higher than 3840x2160, the factor is 0.25
      if (result.width > result.height) {
        if (result.width <= 2688 && result.height <= 1520) {
          dispatch(setVideoParameters({ ...video.parameters, factor: 1 }));
        } else if (result.width <= 3840 && result.height <= 2160) {
          dispatch(setVideoParameters({ ...video.parameters, factor: 0.5 }));
        } else {
          dispatch(setVideoParameters({ ...video.parameters, factor: 0.25 }));
        }
      } else {
        if (result.width <= 1520 && result.height <= 2688) {
          dispatch(setVideoParameters({ ...video.parameters, factor: 1 }));
        } else if (result.width <= 2160 && result.height <= 3840) {
          dispatch(setVideoParameters({ ...video.parameters, factor: 0.5 }));
        } else {
          dispatch(setVideoParameters({ ...video.parameters, factor: 0.25 }));
        }
      }

      dispatch(setVideoData(videoData));
      dispatch(setProjectDirectory(result.directory));
      recordRecentProject(localStorage, result.directory, videoInput.type, Date.now());
      dispatch(setProjectType(videoInput.type));
      dispatch(setLoading(false));
      dispatch(clearMessage());
    } catch (error) {
      dispatch(setLoading(false));
      dispatch(clearMessage());
      console.log(error);
      throw error;
    }
  };

  const onChangeFramesResolution = async (factor: number) => {
    dispatch(
      setVideoParameters({
        ...video.parameters,
        factor: factor,
      })
    );
  };

  /**
   * Method to set the video parameters.
   * @param data | FieldValues - from useFormHook
   */

  const onSetLensCorrection = (profilePath: string | null) => {
    dispatch(
      setVideoParameters({
        ...video.parameters,
        lensCorrection: profilePath,
      })
    );
  };

  const onSetVideoParameters = async (data: FieldValues) => {
    dispatch(setLoading(true));
    const frames = video.data.source === 'frames';
    dispatch(setMessage(t(frames ? 'Loader.importingFrames' : 'Loader.extractingFrames')));

    const {
      startTime,
      endTime,
      step,
      factor,
      lensCorrection,
      stabilization,
      stabilizationRegions,
      committedFactor,
      committedLensCorrection,
      committedStabilization,
      committedStabilizationRegions,
    } = video.parameters;

    // A frames project's form holds 1-based frame numbers and the interval; a video's holds mm:ss.
    const intervalMs = frames ? (parseInterval(String(data.interval ?? '')) ?? video.data.intervalMs ?? 0) : 0;
    const fps = frames && intervalMs > 0 ? fpsFromInterval(intervalMs) : video.data.fps;
    const intervalChanged = frames && intervalMs !== video.data.intervalMs;
    const range = frames
      ? frameRange(parseInt(data.start, 10), parseInt(data.end, 10), fps)
      : (() => {
          const parsedStart = parseTime(data.start);
          const parsedEnd = parseTime(data.end);
          return {
            startTime: parsedStart,
            endTime: parsedEnd,
            startFrame: Math.floor(parsedStart * video.data.fps),
            endFrame: Math.floor(parsedEnd * video.data.fps),
          };
        })();
    const sameRange = frames
      ? range.startFrame === video.parameters.startFrame &&
        range.endFrame === video.parameters.endFrame &&
        !intervalChanged
      : range.startTime === startTime && range.endTime === endTime;

    // Every field is compared directly against the config actually used for
    // the frames on disk (rather than an imperative "did the user touch this"
    // flag) — so toggling something and reverting it never forces a needless
    // re-extraction. A project without frames (a first run, or one whose
    // extraction never succeeded) has nothing to keep, so it always extracts.
    if (
      images.paths.length > 0 &&
      sameRange &&
      parseFloat(data.step) === step &&
      factor === committedFactor &&
      lensCorrection === committedLensCorrection &&
      isSameStabilizationConfig(
        stabilization,
        stabilizationRegions,
        committedStabilization,
        committedStabilizationRegions
      )
    ) {
      dispatch(setLoading(false));
      dispatch(clearMessage());
      return false;
    }

    // Emptied so App listens for 'all-frames'; a failed extraction keeps the
    // previous frames on disk, so they are put back below.
    const previousPaths = images.paths;
    dispatch(setImages({ paths: [] }));

    // Stabilization applies to every footage type; it needs at least two regions to fit a transform.
    const effectiveStabilization = stabilization && stabilizationRegions.length >= 2;

    const parameters = {
      step: parseFloat(data.step),
      startTime: range.startTime,
      endTime: range.endTime,
      startFrame: range.startFrame,
      endFrame: range.endFrame,
      factor: factor,
      lensCorrection: lensCorrection,
      stabilization: stabilization,
      stabilizationRegions: stabilizationRegions,
      // Record the config actually used for this extraction as the new
      // baseline, so future edits that net out to this same result don't
      // trigger another one.
      committedFactor: factor,
      committedLensCorrection: lensCorrection,
      committedStabilization: effectiveStabilization,
      committedStabilizationRegions: effectiveStabilization ? stabilizationRegions : [],
    };
    const ipcRenderer = window.ipcRenderer;

    dispatch(clearStepAlert('first-frame-error'));

    try {
      const result = await ipcRenderer.invoke('first-frame', {
        start_frame: parameters.startFrame,
        end_frame: parameters.endFrame,
        step: parameters.step,
        factor: factor,
        lensCorrection: lensCorrection,
        stabilization: effectiveStabilization,
        stabilizationRegions: effectiveStabilization ? stabilizationRegions : [],
        intervalMs: frames ? intervalMs : undefined,
      });

      if (!result || result.error || !result.initial_frame) {
        const errMsg = result?.error ?? 'Frame extraction failed';
        console.log('first-frame error:', errMsg);
        // A frames import fails with a backend code; a video's message is already a sentence.
        const text = frames ? framesImportError(errMsg, (key, values) => t(key, values)) : errMsg;
        dispatch(addStepAlert({ id: 'first-frame-error', level: 'error', text }));
        dispatch(setImages({ paths: previousPaths }));
        return;
      }

      dispatch(clearMessage());
      dispatch(setFirstFramePath(filePrefix + result.initial_frame));
      dispatch(setVideoParameters(parameters));
      // Results came from the old frames (removed on disk by first-frame).
      dispatch(setQuiver({ quiver: null }));
      dispatch(clearResults());
      // GRP images re-processed for the new lens: points were picked on the old ones.
      if (result.grpImages) {
        dispatch(setIpcamImages(result.grpImages));
        dispatch(clearStepAlert('ipcam-grp-reprocessed'));
        if (result.grpImagesError) {
          // Lens correction could not be applied (e.g. profile resolution): say why.
          dispatch(addStepAlert({ id: 'ipcam-grp-reprocessed', level: 'error', text: result.grpImagesError }));
        } else if (ipcamPoints?.some((point) => point.wasEstablished)) {
          dispatch(
            addStepAlert({
              id: 'ipcam-grp-reprocessed',
              level: 'warning',
              text: t('ControlPoints3d.grpImagesReprocessed'),
            })
          );
        }
      }
      if (intervalChanged) {
        dispatch(
          setVideoData({
            ...video.data,
            fps,
            intervalMs,
            duration: ((video.data.frameCount ?? 0) * intervalMs) / 1000,
          })
        );
      }
    } catch (error) {
      console.log(error);
      dispatch(addStepAlert({ id: 'first-frame-error', level: 'error', text: String(error) }));
      dispatch(setImages({ paths: previousPaths }));
    } finally {
      dispatch(setLoading(false));
    }
  };

  /**
   * function to load the project files stored in the project directory.
   * @returns - number - The step to go to after loading the project.
   */

  /**
   * Function to load the project files stored in the project directory.
   * It initializes the state with the loaded project data and determines the next step.
   * @returns - number - The step to go to after loading the project.
   */

  const onLoadProject = async (directory?: string) => {
    dispatch(setLoading(true));
    const ipcRenderer = window.ipcRenderer;

    try {
      const result = await ipcRenderer.invoke('load-project', directory ? { directory } : undefined);

      if (result.success) {
        const {
          settings,
          projectDirectory,
          videoMetadata,
          firstFrame,
          xsections,
          mask,
          piv_results,
          paths,
          matrix,
          rectification3D,
          bbox,
          orthoImage,
          videoMissing,
          missingInputs,
        } = result.message;

        // Set project directory and type
        dispatch(setProjectDirectory(projectDirectory));
        dispatch(setProjectType(settings.footage));
        dispatch(setProjectIssues({ videoMissing: videoMissing ?? false, missingInputs: missingInputs ?? [] }));
        recordRecentProject(localStorage, projectDirectory, settings.footage, Date.now());

        // Loading a project must never inherit a stabilization region left
        // "active" (in focus mode) from a previous project/session in this
        // renderer — VideoRange's FocusOverlay is driven directly by this value.
        dispatch(setStabilizationActiveRegionIndex(null));

        // Set language
        const savedLanguage = localStorage.getItem('language') || 'en';
        dispatch(setLanguage(savedLanguage));

        // Set video metadata
        dispatch(
          setVideoData({
            width: videoMetadata.width,
            height: videoMetadata.height,
            fps: videoMetadata.fps,
            // No player for a missing video: VideoRange shows the first frame instead.
            path: videoMissing ? '' : filePrefix + settings.video.filepath,
            duration: videoMetadata.duration,
            creation: videoMetadata.creation,
            name: videoMetadata.name,
            source: videoMetadata.source,
            frameCount: videoMetadata.frameCount,
            intervalMs: videoMetadata.intervalMs,
          })
        );

        dispatch(clearStepAlert('first-frame-error'));

        // Load paths for images
        if (paths && paths.length !== 0) {
          dispatch(setImages({ paths }));
        }

        // Load transformation matrix
        if (matrix) {
          dispatch(setTransformationMatrix({ transformationMatrix: matrix }));
        }

        // Load first frame
        if (firstFrame !== '') {
          dispatch(setFirstFramePath(filePrefix + firstFrame));
        }

        if (settings.colorbar_limits) {
          const { min, max } = settings.colorbar_limits;
          dispatch(
            setColorbarLimits({
              min: settings.colorbar_limits.min,
              max: settings.colorbar_limits.max,
              default: min !== null && max !== null ? false : true,
            })
          );
        }

        if (settings.user_masks) {
          dispatch(loadMasks(settings.user_masks));
        }

        // Load stabilization regions from disk if available
        let loadedStabilizationRegions: Array<{ x: number; y: number; width: number; height: number }> | null =
          null;
        if (settings.stabilization && settings.stabilization_regions_path) {
          const regResult = await ipcRenderer.invoke('read-stabilization-regions', {
            regionsPath: settings.stabilization_regions_path,
          });
          loadedStabilizationRegions = regResult?.regions ?? null;
        }

        dispatch(setLoading(false));

        // Handle PIV results
        if (piv_results) {
          // Load pixel size
          if (settings.pixel_size) {
            onLoadPixelSize(
              settings.pixel_size,
              uav,
              dispatch,
              updatePixelSize,
              orthoImage,
              settings.transformation,
              matrix
            );
          }

          // Load oblique points
          if (settings.control_points) {
            onLoadObliquePoints(
              settings.control_points,
              dispatch,
              setObliquePoints,
              orthoImage,
              settings.transformation,
              matrix
            );
          }

          // Load 3D rectification
          if (settings.grp_3d) {
            onLoad3dRectification(
              rectification3D,
              dispatch,
              setIpcamPoints,
              setIpcamCameraSolution,
              setIpcamImages
            );
          }

          // Load video parameters
          onLoadVideoParameters(
            settings.video_range,
            dispatch,
            setVideoParameters,
            videoMetadata.fps,
            settings.lens_correction ?? null,
            settings.stabilization ?? null,
            loadedStabilizationRegions
          );

          // Load processing mask
          dispatch(
            setProcessingMask({
              mask: filePrefix + mask,
              bbox,
            })
          );

          // Load cross sections
          const STEP = onLoadCrossSections(
            xsections,
            dispatch,
            updateSection,
            addSection,
            sections,
            window.ipcRenderer,
            settings.processing?.roi_height,
            setSummary
          );

          // Load processing form
          if (settings.processing) {
            onLoadProcessingForm(settings.processing, dispatch, updateProcessingForm);
          }

          // Load quiver data
          const { x, y, u, v, typevector, u_median, v_median } = piv_results;
          dispatch(
            setQuiver({
              quiver: {
                x,
                y,
                u,
                v,
                typevector,
                u_median,
                v_median,
                test: false,
              },
            })
          );

          // Load project details
          if (settings.river_name || settings.site || settings.unit_system || settings.medition_date) {
            console.log('loading project details');
            const savedUnitSystem = settings.unit_system || localStorage.getItem('unitSystem') || 'si';
            dispatch(
              setProjectDetails({
                riverName: settings.river_name,
                site: settings.site,
                unitSistem: savedUnitSystem,
                meditionDate: settings.medition_date,
              })
            );

            return STEP;
          }

          if (STEP === MODULE_NUMBER.RESULTS) {
            dispatch(setDataLoaded(true));
          }

          return STEP;
        }

        // Handle cases without PIV results
        if (settings.xsections) {
          if (settings.pixel_size) {
            onLoadPixelSize(
              settings.pixel_size,
              uav,
              dispatch,
              updatePixelSize,
              orthoImage,
              settings.transformation,
              matrix
            );
          }

          if (settings.control_points) {
            onLoadObliquePoints(
              settings.control_points,
              dispatch,
              setObliquePoints,
              orthoImage,
              settings.transformation,
              matrix
            );
          }

          if (settings.grp_3d) {
            onLoad3dRectification(
              rectification3D,
              dispatch,
              setIpcamPoints,
              setIpcamCameraSolution,
              setIpcamImages
            );
          }

          onLoadVideoParameters(
            settings.video_range,
            dispatch,
            setVideoParameters,
            videoMetadata.fps,
            settings.lens_correction ?? null,
            settings.stabilization ?? null,
            loadedStabilizationRegions
          );

          dispatch(
            setProcessingMask({
              mask: filePrefix + mask,
              bbox,
            })
          );

          onLoadCrossSections(
            xsections,
            dispatch,
            updateSection,
            addSection,
            sections,
            window.ipcRenderer,
            settings.processing?.roi_height
          );

          if (settings.processing) {
            onLoadProcessingForm(settings.processing, dispatch, updateProcessingForm);
          }

          return MODULE_NUMBER.PROCESSING;
        } else if (settings.pixel_size) {
          onLoadPixelSize(
            settings.pixel_size,
            uav,
            dispatch,
            updatePixelSize,
            orthoImage,
            settings.transformation,
            matrix
          );
          onLoadVideoParameters(
            settings.video_range,
            dispatch,
            setVideoParameters,
            videoMetadata.fps,
            settings.lens_correction ?? null,
            settings.stabilization ?? null,
            loadedStabilizationRegions
          );

          return MODULE_NUMBER.CROSS_SECTIONS;
        } else if (settings.control_points) {
          onLoadObliquePoints(
            settings.control_points,
            dispatch,
            setObliquePoints,
            orthoImage,
            settings.transformation,
            matrix
          );
          onLoadVideoParameters(
            settings.video_range,
            dispatch,
            setVideoParameters,
            videoMetadata.fps,
            settings.lens_correction ?? null,
            settings.stabilization ?? null,
            loadedStabilizationRegions
          );

          return MODULE_NUMBER.CROSS_SECTIONS;
        } else if (settings.grp_3d) {
          onLoad3dRectification(rectification3D, dispatch, setIpcamPoints, setIpcamCameraSolution, setIpcamImages);
          return MODULE_NUMBER.CROSS_SECTIONS;
        } else if (settings.video_range) {
          onLoadVideoParameters(
            settings.video_range,
            dispatch,
            setVideoParameters,
            videoMetadata.fps,
            settings.lens_correction ?? null,
            settings.stabilization ?? null,
            loadedStabilizationRegions
          );

          return MODULE_NUMBER.PIXEL_SIZE;
        } else {
          return MODULE_NUMBER.VIDEO_RANGE;
        }
      } else {
        dispatch(setLoading(false));
        return result.message;
      }
    } catch (error) {
      console.error('Error loading project:', error);
      dispatch(setLoading(false));
      return 'notValidDirectory';
    }
  };

  /**
   * Handles the click event for the "Finish" button.
   *
   * @param nextStep - The function to be called after successfully handling the click event.
   */

  interface onClickFinishInterface {
    riverName?: string;
    site?: string;
    unitSistem: string;
    meditionDate: string;
  }

  const onProjectDetailsChange = (data: onClickFinishInterface) => {
    dispatch(setLoading(true));
    if (data.riverName !== undefined) {
      dispatch(
        setProjectDetails({
          ...projectDetails,
          riverName: data.riverName,
          meditionDate: data.meditionDate,
          unitSistem: data.unitSistem,
        })
      );
    } else if (data.site !== undefined) {
      dispatch(
        setProjectDetails({
          ...projectDetails,
          site: data.site,
          meditionDate: data.meditionDate,
          unitSistem: data.unitSistem,
        })
      );
    } else {
      dispatch(
        setProjectDetails({
          ...projectDetails,
          meditionDate: data.meditionDate,
          unitSistem: data.unitSistem,
        })
      );
    }
    dispatch(setLoading(false));
  };

  const onSaveProjectDetails = async () => {
    const ipcRenderer = window.ipcRenderer;

    await ipcRenderer.invoke('set-project-metadata', projectDetails);
  };

  const onSetStabilization = (enabled: boolean) => {
    const existingRegions = video.parameters.stabilizationRegions;
    const regions = enabled
      ? existingRegions.length > 0
        ? existingRegions
        : [createDefaultStabilizationRegion(video.data.width, video.data.height)]
      : [];
    dispatch(
      setVideoParameters({
        ...video.parameters,
        stabilization: enabled,
        stabilizationRegions: regions,
      })
    );
    dispatch(setStabilizationActiveRegionIndex(enabled ? regions.length - 1 : null));
  };

  const onAddStabilizationRegion = () => {
    const { width, height } = video.data;
    const newRegion = createDefaultStabilizationRegion(width, height);
    const newRegions = [...video.parameters.stabilizationRegions, newRegion];
    dispatch(
      setVideoParameters({
        ...video.parameters,
        stabilizationRegions: newRegions,
      })
    );
    dispatch(setStabilizationActiveRegionIndex(newRegions.length - 1));
  };

  const onUpdateStabilizationRegion = (index: number, region: StabilizationRegion) => {
    const newRegions = video.parameters.stabilizationRegions.map((r, i) => (i === index ? region : r));
    dispatch(
      setVideoParameters({
        ...video.parameters,
        stabilizationRegions: newRegions,
      })
    );
  };

  const onDeleteStabilizationRegion = (index: number) => {
    const newRegions = video.parameters.stabilizationRegions.filter((_, i) => i !== index);
    dispatch(
      setVideoParameters({
        ...video.parameters,
        stabilizationRegions: newRegions,
      })
    );
    if (stabilizationActiveRegionIndex === index) {
      dispatch(setStabilizationActiveRegionIndex(null));
    } else if (stabilizationActiveRegionIndex !== null && stabilizationActiveRegionIndex > index) {
      dispatch(setStabilizationActiveRegionIndex(stabilizationActiveRegionIndex - 1));
    }
  };

  const onSetStabilizationActiveRegionIndex = (index: number | null) => {
    dispatch(setStabilizationActiveRegionIndex(index));
  };

  const onToggleVideoExtraFields = () => {
    dispatch(toggleVideoExtraFields());
  };

  const onSetDefaultProjectState = () => {
    if (type === 'uav') {
      dispatch(setDefaultUavState());
    } else if (type === 'ipcam') {
      dispatch(setDefaultIpcamState());
    } else {
      dispatch(setDefaultObliqueState());
    }

    // Global variables as default
    dispatch(resetAll());
    dispatch(setDefaultDataState());
    dispatch(setDefaultSectionState());
    dispatch(setDefaultProjectState());
  };

  return {
    // ATRIBUTES
    firstFramePath,
    issues,
    projectDetails,
    projectDirectory,
    stabilizationActiveRegionIndex,
    type,
    video,

    // METHODS
    onAddStabilizationRegion,
    onChangeFramesResolution,
    onDeleteStabilizationRegion,
    onGetFramesFolder,
    onGetVideo,
    onInitProject,
    onInspectFramesFolder,
    onLoadProject,
    onProjectDetailsChange,
    onSetDefaultProjectState,
    onSaveProjectDetails,
    onSetLensCorrection,
    onSetStabilization,
    onSetStabilizationActiveRegionIndex,
    onSetVideoParameters,
    onToggleVideoExtraFields,
    onUpdateStabilizationRegion,
  };
};
