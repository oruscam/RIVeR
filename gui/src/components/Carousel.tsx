import { useDataSlice, useSectionSlice, useUiSlice, useResizableCarousel } from '../hooks';
import React, { useRef, useState, useEffect } from 'react';
import { FixedSizeList as List } from 'react-window';
import { carouselClickImage, carouselKeyDown, isStationTuned, measureImageAspect } from '../helpers';
import { useTranslation } from 'react-i18next';
import { carouselMouseDown, carouselMouseUp, setCarouselDimensions } from '../helpers/carouselFunctions';
import { back, play as next } from '../assets/icons/icons';
import { Icon } from './Icon';

interface CarouselProps {
  images: string[];
  active: number;
  setActiveImage: (index: number) => void;
  showMedian?: boolean;
  setShowMedian?: (value: boolean) => void;
  mode: 'processing' | 'analize' | 'ipcam' | 'select';
  /** True only for the STI station strip — `mode==='processing'` alone also
   *  covers the iWave strip. Both strips are one tile per station, but the markers
   *  read STIV's profiles and mean nothing next to a spectrum. */
  showStivMarkers?: boolean;
  /** Text for a tile whose image is '' (a station the run skipped), index-aligned
   *  with images. Only the station strips pass it. */
  emptyLabels?: string[];
}

interface RowProps {
  index: number;
  style: React.CSSProperties;
}

function getFileNameWithoutExtension(filePath: string): string {
  // Strip the dev-mode file prefix ('file:\', '@fs')
  let filePrefix = import.meta.env.VITE_FILE_PREFIX;
  filePrefix = filePrefix === undefined ? '' : filePrefix;

  if (filePath.startsWith(filePrefix)) {
    filePath = filePath.slice(filePrefix.length);
  }

  const baseName = filePath.split(/[/\\]/).pop() || '';

  return baseName.split('.').slice(0, -1).join('.');
}

export const Carousel: React.FC<CarouselProps> = ({
  images,
  active,
  setActiveImage,
  showMedian,
  setShowMedian,
  mode,
  showStivMarkers,
  emptyLabels,
}) => {
  const { t } = useTranslation();
  const { isBackendWorking } = useDataSlice();
  const [width, setWidth] = useState<number>(500);
  const { screenSizes } = useUiSlice();
  // Only needed for the STI station strip's tuned/low-confidence markers (see
  // showStivMarkers) — the thumbnail's own index doubles as the profile-array
  // station index there, matching the water-mark label below (`index + 1`).
  const { sections, activeSection } = useSectionSlice();
  const sectionData = sections[activeSection]?.data;

  const [baseItemWidth, setBaseItemWidth] = useState<number>(275);
  const [baseCarouselHeight, setBaseCarouselHeight] = useState<number>(190);
  const ratioRef = useRef<number>(275 / 190);

  useEffect(() => {
    if (baseCarouselHeight > 0) {
      ratioRef.current = baseItemWidth / baseCarouselHeight;
    }
  }, [baseItemWidth, baseCarouselHeight]);

  const { height: carouselHeight, onDragHandleMouseDown } = useResizableCarousel({
    storageKey: 'river-main-carousel-height',
    defaultHeight: baseCarouselHeight,
    minHeight: 80,
    maxHeight: 350,
  });

  const itemWidth = Math.round(carouselHeight * ratioRef.current);

  // A skipped station's tile copies the shape of the strip's real images (STIs
  // are wide, spectra tall, and both vary per project), so it is measured from
  // the first one rather than fixed in CSS. Only strips with a gap need it.
  const firstImage = images.find(Boolean) ?? '';
  const hasEmptyTile = images.some((src) => !src);
  const [tileAspect, setTileAspect] = useState<number | null>(null);
  useEffect(() => {
    setTileAspect(null);
    if (!hasEmptyTile) return;
    let cancelled = false;
    measureImageAspect(firstImage).then((aspect) => {
      if (!cancelled) setTileAspect(aspect);
    });
    return () => {
      cancelled = true;
    };
  }, [firstImage, hasEmptyTile]);

  const [defaultValue, setDefaultValue] = useState<string | number>((active + 1) as string | number);
  const [scrollInterval, setScrollInterval] = useState<NodeJS.Timeout | null>(null);
  const [speedUpTimeout, setSpeedUpTimeout] = useState<NodeJS.Timeout | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<List>(null);
  const listOuterRef = useRef<HTMLDivElement>(null);

  // Only Processing pairs consecutive frames for PIV — every other mode is a plain single-frame browser.
  const isPairMode = mode === 'analize';
  const isSingleSelectMode = !isPairMode;

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setDefaultValue(event.currentTarget.value);
  };

  const Row: React.FC<RowProps> = ({ index, style }) => {
    let className = 'img-carousel';
    if (index === active && !showMedian) {
      className = 'img-carousel-active img-carousel';
    } else if (index === active + 1 && !showMedian && isPairMode) {
      className = 'img-carousel-second img-carousel';
    }

    // A dry bank station has v = 0 and sigma at its 0.05 floor, which satisfies
    // sigma > |v| while meaning nothing — the v !== 0 guard keeps that station
    // from being flagged as low-confidence.
    const v = sectionData?.stiv_velocity_profile?.[index];
    const s = sectionData?.stiv_sigma_profile?.[index];
    const lowConfidence =
      v !== null && v !== undefined && v !== 0 && s !== null && s !== undefined && s > Math.abs(v);
    const tuned = isStationTuned(sectionData?.stiv_angle_manual_profile, index);
    const showMarkers = showStivMarkers === true && (tuned || lowConfidence);

    return (
      <div
        key={index}
        className={`img-carousel-container${mode === 'processing' ? ' img-carousel-container-centered' : ''}`}
        onClick={() =>
          carouselClickImage(
            active,
            index,
            images,
            isBackendWorking,
            listRef.current!,
            setShowMedian,
            setActiveImage,
            setDefaultValue,
            mode
          )
        }
        style={style}
      >
        {images[index] ? (
          <img src={images[index]} alt={`Slide ${index}`} className={className}></img>
        ) : (
          <div
            className={`${className} img-carousel-empty`}
            style={tileAspect ? { aspectRatio: String(tileAspect) } : undefined}
          >
            {emptyLabels?.[index] ?? ''}
          </div>
        )}
        <div className={`img-water-mark${mode === 'ipcam' ? '-ipcam' : ''}`}>
          {' '}
          {mode === 'ipcam' ? getFileNameWithoutExtension(images[index]) : index + 1}
        </div>
        {showMarkers && (
          <div
            style={{
              position: 'absolute',
              top: 6,
              right: 8,
              zIndex: 3,
              display: 'flex',
              gap: 4,
              pointerEvents: 'none',
            }}
          >
            {tuned && (
              <span
                title={t('Processing.stiAngleTuned')}
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: '50%',
                  background: 'var(--accent-color)',
                  border: '1px solid var(--overlay-text-color)',
                  pointerEvents: 'auto',
                }}
              />
            )}
            {lowConfidence && (
              <span
                title={t('Processing.stiAngleLowConfidence')}
                style={{
                  width: 9,
                  height: 9,
                  borderRadius: '50%',
                  background: 'var(--warning-color)',
                  border: '1px solid var(--overlay-text-color)',
                  pointerEvents: 'auto',
                }}
              />
            )}
          </div>
        )}
      </div>
    );
  };

  useEffect(() => {
    const updateDimensions = () => {
      if (containerRef.current) {
        setWidth(containerRef.current.offsetWidth);
      }
      setCarouselDimensions(screenSizes, setBaseItemWidth, setBaseCarouselHeight);
    };

    updateDimensions(); // Set initial dimensions
    window.addEventListener('resize', updateDimensions); // Update dimensions on window resize

    return () => {
      window.removeEventListener('resize', updateDimensions); // Cleanup event listener
    };
  }, [screenSizes]);

  useEffect(() => {
    if (isSingleSelectMode && listRef.current) {
      listRef.current.scrollToItem(active, 'center');
    }
  }, [active, isSingleSelectMode]);

  return (
    <div ref={containerRef} className={`carousel-container mt-1 ${isBackendWorking ? 'disabled' : ''}`}>
      <div className="carousel-resize-handle" onMouseDown={onDragHandleMouseDown} />
      <div className="carousel-info">
        <div>
          <input
            value={defaultValue}
            onChange={handleInputChange}
            onKeyDown={(event) =>
              carouselKeyDown(event, images, setActiveImage, setDefaultValue, active, listRef.current!, mode)
            }
            disabled={isBackendWorking}
          />
          <p> / {images.length} </p>
        </div>
      </div>
      {isPairMode && !showMedian && (
        <p className="carousel-frame-pair-caption">
          {t('Processing.framePairCaption', {
            defaultValue: 'Frame pair {{first}}–{{last}}',
            first: active + 1,
            last: active + 2,
          })}
        </p>
      )}
      <div className="carousel">
        <button
          id="carousel-backward"
          className="video-button"
          onMouseDown={() => carouselMouseDown('backward', listRef, setScrollInterval, setSpeedUpTimeout)}
          onMouseUp={() => carouselMouseUp(scrollInterval, speedUpTimeout, setScrollInterval, setSpeedUpTimeout)}
          onMouseLeave={() =>
            carouselMouseUp(scrollInterval, speedUpTimeout, setScrollInterval, setSpeedUpTimeout)
          }
        >
          {' '}
          <Icon path={back} />{' '}
        </button>
        <List
          height={carouselHeight}
          itemCount={images.length}
          itemSize={itemWidth}
          layout="horizontal"
          width={width}
          className="carousel-list"
          ref={listRef}
          outerRef={listOuterRef}
        >
          {Row}
        </List>
        <button
          id="carousel-forward"
          className="video-button"
          onMouseDown={() => carouselMouseDown('forward', listRef, setScrollInterval, setSpeedUpTimeout)}
          onMouseUp={() => carouselMouseUp(scrollInterval, speedUpTimeout, setScrollInterval, setSpeedUpTimeout)}
          onMouseLeave={() =>
            carouselMouseUp(scrollInterval, speedUpTimeout, setScrollInterval, setSpeedUpTimeout)
          }
        >
          {' '}
          <Icon path={next} />
        </button>
      </div>
    </div>
  );
};
