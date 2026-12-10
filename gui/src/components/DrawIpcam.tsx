import * as d3 from 'd3';
import { useEffect, useState } from 'react';
import { useIpcamSlice, useProjectSlice } from '../hooks';
import { OverlayLayers } from './OverlaySvg';
import { drawIpcam, transformPointCoordinates } from './Graphs/drawIpcam';
import { NOT_MAGNIFIER } from './Graphs/drawMagnifier';
import { IpcamPoint } from '../store/ipcam/types';

export const DrawIpcam = ({
  width,
  height,
  factor,
  scale,
  position,
  layers,
  imageSrc,
}: {
  width: number;
  height: number;
  factor: number;
  scale: number;
  position: { x: number; y: number };
  layers: OverlayLayers;
  imageSrc: string;
}) => {
  const {
    points,
    activePoint,
    onSetPointPixelCoordinates,
    onSetActivePoint,
    onSetIsDraggingPoint,
    cameraSolution,
  } = useIpcamSlice();
  const { interactiveLayerRef, uiLayerRef } = layers;
  const { projectDetails } = useProjectSlice();
  const isImperial = projectDetails.unitSistem === 'imperial';

  const [localPoints, setLocalPoints] = useState<IpcamPoint[] | null>(transformPointCoordinates(points, factor));
  const [mousePressed, setMousePressed] = useState(false);

  // Mirror the drag state into Redux so other parts of the page (e.g. the
  // yellow "moving point" warning) can react to it.
  useEffect(() => {
    onSetIsDraggingPoint(mousePressed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mousePressed]);

  useEffect(() => {
    return () => onSetIsDraggingPoint(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!interactiveLayerRef.current) return;
    const interactiveLayerSel = d3.select(interactiveLayerRef.current);
    const uiLayerSel = d3.select(uiLayerRef.current);

    interactiveLayerSel.selectAll(NOT_MAGNIFIER).remove();

    drawIpcam({
      layer: interactiveLayerSel,
      uiLayer: uiLayerSel as unknown as d3.Selection<SVGGElement, unknown, null, undefined>,
      localPoints,
      factor,
      scale,
      position,
      width,
      height,
      activePoint,
      setMousePressed,
      onSetPointInStore: onSetPointPixelCoordinates,
      onSetActivePoint,
      cameraSolution,
      imageSrc,
      isImperial,
    });
    // onSetActivePoint/onSetPointPixelCoordinates are recreated every render; adding them would
    // clear and redraw the interactive layer on every parent re-render, interrupting an active drag
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    localPoints,
    activePoint,
    scale,
    position,
    factor,
    width,
    height,
    cameraSolution,
    interactiveLayerRef,
    uiLayerRef,
    imageSrc,
    isImperial,
  ]);

  useEffect(() => {
    setLocalPoints(transformPointCoordinates(points, factor));
  }, [points, factor]);

  return null;
};
