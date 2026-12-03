import { useState } from 'react';
import { Carousel, WizardButtons, ModeHint, StepAlertList, Toast, FocusOverlay } from '../components';
import { CrossSections as CrossSectionsComponent } from '../components/CrossSections/index';
import {
  useDataSlice,
  useIpcamSlice,
  useProjectIssues,
  useProjectSlice,
  useSectionSlice,
  useUiSlice,
} from '../hooks';
import { useTranslation } from 'react-i18next';
import { handleDragLeave, handleDragOver } from '../helpers';
import { FormHeader } from '../components/Forms/Components';
import { ImageCrossSections } from '../components/CrossSections/ImageCrossSections';
import { AdvancedToggle } from '../components/AdvancedToggle';
import { UNIT_CONVERSIONS } from '../constants/constants';

const LEVEL_GAP_WARNING_M = 1;
export const CrossSections = () => {
  const { activeSection, sections, isDraggingPoint, onGetBathimetry } = useSectionSlice();
  const [dragOver, setDragOver] = useState<boolean>(false);
  const [deletedSections, setDeletedSections] = useState('');
  const { t } = useTranslation();
  const { onAddStepAlert, onClearStepAlert } = useUiSlice();
  const { type, projectDetails } = useProjectSlice();
  const { cameraSolution } = useIpcamSlice();
  const { alerts, onAction } = useProjectIssues('sections');
  const { processing, images } = useDataSlice();
  const [activeFrame, setActiveFrame] = useState<number>(0);

  // IPcam, non-blocking: the active section's level is far from another section's.
  const activeLevel = sections[activeSection]?.bathimetry.level;
  const hasLevelGap =
    type === 'ipcam' &&
    sections[activeSection]?.bathimetry.path !== undefined &&
    activeLevel !== undefined &&
    sections.some(
      ({ bathimetry }) =>
        bathimetry.path !== undefined &&
        bathimetry.level !== undefined &&
        Math.abs(bathimetry.level - activeLevel) > LEVEL_GAP_WARNING_M
    );
  const levelGapAlerts = hasLevelGap
    ? [
        {
          id: 'section-level-gap',
          level: 'warning' as const,
          text: t('CrossSections.levelGapWarning', {
            gap: projectDetails.unitSistem === 'imperial' ? '3.28 ft' : '1 m',
          }),
        },
      ]
    : [];

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    onClearStepAlert('bathymetry-import-error');

    const bathimetry = sections[activeSection].bathimetry;

    const files = e.dataTransfer.files;
    if (files.length > 0) {
      const file = files[0];

      const path = window.webUtils.getPathForFile(file);

      if (type === 'ipcam') {
        onGetBathimetry({
          bathimetryPath: path,
          cameraMatrix: cameraSolution?.cameraMatrix,
          zLimits: { min: bathimetry.yMin ?? 0, max: bathimetry.yMax ?? 0 },
          unitSistem: projectDetails.unitSistem,
        })
          .then((error) => {
            if (error?.message) {
              const message = 'CrossSections.Errors.' + error.message;
              const displayLevel =
                error?.value !== undefined
                  ? (projectDetails.unitSistem === 'imperial'
                      ? error.value * UNIT_CONVERSIONS.M_TO_FT
                      : error.value
                    ).toFixed(2)
                  : error?.value;
              onAddStepAlert('bathymetry-import-error', 'error', t(message, { level: displayLevel }));
            }
          })
          .catch((error) => onAddStepAlert('bathymetry-import-error', 'error', error.message));
      } else {
        onGetBathimetry({ bathimetryPath: path, unitSistem: projectDetails.unitSistem }).catch((error) =>
          onAddStepAlert('bathymetry-import-error', 'error', error.message)
        );
      }
    }
  };

  return (
    <div className="regular-page">
      <div className="media-container">
        <div style={{ position: 'relative', margin: 'auto 0' }}>
          <ImageCrossSections imageSrc={images.paths.length > 0 ? images.paths[activeFrame] : undefined} />
        </div>
        {images.paths.length > 0 && (
          <Carousel images={images.paths} active={activeFrame} setActiveImage={setActiveFrame} mode="select" />
        )}
        <ModeHint />
      </div>
      <div
        className={`form-container ${dragOver ? 'drag-over' : ''}`}
        onDragOver={(event) => handleDragOver(event, setDragOver)}
        onDragLeave={(event) => handleDragLeave(event, setDragOver, false)}
        onDrop={handleDrop}
      >
        <FormHeader
          title={t('CrossSections.title')}
          showProgress={true}
          showSections={true}
          setDeletedSections={setDeletedSections}
          canEdit={true}
        />
        <StepAlertList extra={[...alerts, ...levelGapAlerts]} onAction={onAction} />
        <CrossSectionsComponent deletedSections={deletedSections} setDeletedSections={setDeletedSections} />

        <div className="footer">
          <AdvancedToggle
            disabled={sections[activeSection].bathimetry.width === undefined}
            footerElementID="form-cross-section-footer"
            headerElementID="form-cross-section-header"
          />
          <WizardButtons formId="form-cross-section" canFollow={sections[0].sectionPoints[0].x !== 0} />
        </div>
        <FocusOverlay
          active={sections[activeSection].drawLine || isDraggingPoint || processing.activeMaskIndex !== null}
        />
      </div>
      <Toast />
    </div>
  );
};
