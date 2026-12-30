'use client';

import { useEffect, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';

/**
 * Leaflet can calculate invalid projected points when a cached route is hidden
 * with display:none. Revalidate its size whenever the container becomes
 * measurable, and let callers defer camera movement until then.
 */
export function useLeafletContainerSize(map: LeafletMap): boolean {
  const [hasSize, setHasSize] = useState(false);

  useEffect(() => {
    const container = map.getContainer();
    let frame = 0;

    const updateSize = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        const rect = container.getBoundingClientRect();
        const measurable = rect.width > 1 && rect.height > 1;
        if (measurable) {
          map.invalidateSize({ animate: false, pan: false, debounceMoveend: true });
        }
        setHasSize((current) => current === measurable ? current : measurable);
      });
    };

    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(updateSize);
    observer?.observe(container);
    window.addEventListener('resize', updateSize);
    updateSize();

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateSize);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [map]);

  return hasSize;
}
