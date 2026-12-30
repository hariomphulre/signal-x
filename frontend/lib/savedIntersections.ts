import { promises as fs } from 'fs';
import path from 'path';
import type { LatLng } from '@/map/squareLocations';
import { isValidCoordinate, isValidLatLng } from './geoCoordinates';

export interface SavedSquareWay {
  id: string;
  bearing: number;
  coordinates: LatLng[];
  color: string;
}

export interface SavedIntersection {
  signalId: string;
  lat: number;
  lng: number;
  ways: SavedSquareWay[];
  updatedAt: string;
}

type SavedIntersectionStore = Record<string, SavedIntersection>;

const DATA_FILE = path.join(process.cwd(), 'data', 'saved-intersections.json');

async function readStore(): Promise<SavedIntersectionStore> {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const valid: SavedIntersectionStore = {};
    for (const [signalId, rawSquare] of Object.entries(parsed)) {
      if (!rawSquare || typeof rawSquare !== 'object') continue;
      const square = rawSquare as Partial<SavedIntersection>;
      if (
        square.signalId !== signalId ||
        !isValidCoordinate(square.lat, square.lng) ||
        !Array.isArray(square.ways) ||
        square.ways.length < 1 || square.ways.length > 8
      ) continue;

      const ways = square.ways.filter((way): way is SavedSquareWay => Boolean(
        way && typeof way === 'object' &&
        typeof way.id === 'string' && Number.isFinite(way.bearing) &&
        typeof way.color === 'string' && Array.isArray(way.coordinates) &&
        way.coordinates.length >= 2 && way.coordinates.every(isValidLatLng)
      ));
      if (ways.length !== square.ways.length) continue;

      valid[signalId] = {
        signalId,
        lat: square.lat as number,
        lng: square.lng as number,
        ways,
        updatedAt: typeof square.updatedAt === 'string' ? square.updatedAt : '',
      };
    }
    return valid;
  } catch {
    return {};
  }
}

async function writeStore(store: SavedIntersectionStore): Promise<void> {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  await fs.writeFile(DATA_FILE, `${JSON.stringify(store, null, 2)}\n`, 'utf-8');
}

export async function getSavedIntersection(signalId: string): Promise<SavedIntersection | null> {
  const store = await readStore();
  return store[signalId] ?? null;
}

export async function saveIntersection(data: SavedIntersection): Promise<SavedIntersection> {
  if (
    !data.signalId || !isValidCoordinate(data.lat, data.lng) ||
    data.ways.length < 1 || data.ways.length > 8 ||
    data.ways.some((way) =>
      !Number.isFinite(way.bearing) || way.coordinates.length < 2 ||
      !way.coordinates.every(isValidLatLng)
    )
  ) {
    throw new Error('Intersection contains invalid coordinates or geometry.');
  }
  const store = await readStore();
  const entry: SavedIntersection = {
    ...data,
    updatedAt: new Date().toISOString(),
  };
  store[data.signalId] = entry;
  await writeStore(store);
  return entry;
}

export async function deleteSavedIntersection(signalId: string): Promise<boolean> {
  const store = await readStore();
  if (!store[signalId]) return false;
  delete store[signalId];
  await writeStore(store);
  return true;
}

export async function listSavedIntersections(): Promise<string[]> {
  const store = await readStore();
  return Object.keys(store);
}
