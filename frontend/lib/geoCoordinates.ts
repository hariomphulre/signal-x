import type { LatLng, SquareLocation } from '@/map/squareLocations';

export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export function isValidLatLng(value: unknown): value is LatLng {
  return Array.isArray(value) && value.length === 2 && isValidCoordinate(value[0], value[1]);
}

export function isValidLatLngBounds(value: unknown): value is [LatLng, LatLng] {
  if (!Array.isArray(value) || value.length !== 2 || !isValidLatLng(value[0]) || !isValidLatLng(value[1])) {
    return false;
  }
  return value[0][0] <= value[1][0] && value[0][1] <= value[1][1];
}

export function isValidSquareLocation(value: unknown): value is SquareLocation {
  if (!value || typeof value !== 'object') return false;
  const square = value as Partial<SquareLocation>;
  return typeof square.signalId === 'string' &&
    isValidCoordinate(square.lat, square.lng) &&
    Array.isArray(square.intersectionBounds) && square.intersectionBounds.every(isValidLatLng) &&
    Array.isArray(square.ways) && square.ways.every((way) =>
      Boolean(
        way && typeof way.id === 'string' && Number.isFinite(way.bearing) &&
        Array.isArray(way.coordinates) && way.coordinates.length >= 2 &&
        way.coordinates.every(isValidLatLng) && isValidLatLng(way.labelPosition)
      )
    );
}
