import type { MapSignal } from './MapData';
import { isValidCoordinate } from '@/lib/geoCoordinates';

type CoordinateOverride = { lat: number; lng: number };

let clientOverrides: Record<string, CoordinateOverride> = {};

export function hydrateSignalCoordinateOverrides(
  overrides: Record<string, CoordinateOverride>,
): void {
  clientOverrides = Object.fromEntries(
    Object.entries(overrides ?? {}).filter(([, coordinate]) =>
      isValidCoordinate(coordinate?.lat, coordinate?.lng)
    ),
  );
}

export function setClientSignalCoordinate(signalId: string, lat: number, lng: number): void {
  if (!isValidCoordinate(lat, lng)) return;
  clientOverrides[signalId] = { lat, lng };
}

export function getClientCoordinateOverrides(): Record<string, CoordinateOverride> {
  return { ...clientOverrides };
}

export function getMapSignalsWithOverrides(base: MapSignal[]): MapSignal[] {
  return base.map((signal) => {
    const override = clientOverrides[signal.id];
    return override && isValidCoordinate(override.lat, override.lng)
      ? { ...signal, lat: override.lat, lng: override.lng }
      : signal;
  });
}

export function getSignalWithOverride(signal: MapSignal | null | undefined): MapSignal | null {
  if (!signal) return null;
  const override = clientOverrides[signal.id];
  return override && isValidCoordinate(override.lat, override.lng)
    ? { ...signal, lat: override.lat, lng: override.lng }
    : signal;
}
