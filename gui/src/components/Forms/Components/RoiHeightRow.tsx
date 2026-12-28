import { useEffect, useRef } from 'react';
import { useFormContext } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { useDataSlice, useSectionSlice, useUiSlice } from '../../../hooks';

/**
 * ROI height of the active section. It applies to the whole cross-section, not to
 * one technique, so it sits beside Station number at the top (Advanced only), not under LSPIV.
 */
export const RoiHeightRow = () => {
  const { register, setValue } = useFormContext();
  const { onSetRoiHeight, isBackendWorking } = useDataSlice();
  const { onAddStepAlert, onClearStepAlert } = useUiSlice();
  const { sections, activeSection } = useSectionSlice();
  const heightRoi = sections[activeSection].roiHeight ?? 0;
  const { t } = useTranslation();

  // Enter disables the input, which also fires blur: without this the mask is built twice at once.
  const isCommitting = useRef(false);

  // Show the new section's value when the active section changes.
  useEffect(() => {
    setValue('roi_height', heightRoi);
  }, [activeSection, heightRoi, setValue]);

  const commit = async (event: React.SyntheticEvent<HTMLInputElement>) => {
    if ((event as React.KeyboardEvent<HTMLInputElement>).key !== 'Enter' && event.type !== 'blur') return;
    event.preventDefault();
    const value = parseInt((event.target as HTMLInputElement).value);
    if (Number.isNaN(value) || value <= 0) {
      setValue('roi_height', heightRoi);
      return;
    }
    if (value === heightRoi || isCommitting.current) return;
    isCommitting.current = true;
    onClearStepAlert('processing-roi-recalc-error');
    try {
      await onSetRoiHeight(value);
    } catch (error) {
      onAddStepAlert('processing-roi-recalc-error', 'error', (error as Error).message);
    } finally {
      isCommitting.current = false;
    }
  };

  return (
    <div className="field-row field-row-top">
      <label className="field-row-label" htmlFor="processing-roi-height">
        {t('Processing.roiHeight')}
      </label>
      <input
        id="processing-roi-height"
        className="field"
        type="number"
        {...register('roi_height')}
        disabled={isBackendWorking}
        onKeyDown={commit}
        onBlur={commit}
      />
    </div>
  );
};
