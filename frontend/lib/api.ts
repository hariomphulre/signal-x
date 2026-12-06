import axiosInstance from './axiosInstance';

// ── Types ────────────────────────────────────────────────────────────────────────
export interface Log {
  id: string;
  dateTime: string;
  location: string;
  signalCode?: string;
  licenseNo: string;
  vehicleType: string;
  speed: number;
  helmetStatus: boolean | 'N/A';
  redLightCross: boolean;
  tripling: boolean;
}

export interface LogsResponse {
  data: Log[];
  total: number;
  page: number;
  limit: number;
}

export interface Challan {
  id: string;
  dateTime: string;
  location: string | null;
  licenseNo: string;
  vehicleType: string | null;
  violationType: string;
  fineAmount: number;
  status: 'pending' | 'received' | 'rejected';
  penaltyAmount: number;
  paymentDate: string | null;
}

export interface ChallansResponse {
  data: Challan[];
  total: number;
  page: number;
  limit: number;
}

export interface ChallanStats {
  pending: number;
  received: number;
  rejected: number;
  totalFines: number;
  collectedFines: number;
}

export interface Accident {
  id: string;
  location: string;
  dateTime: string;
  description: string | null;
  vehiclesInvolved: Array<{
    licenseNo: string;
    speed: number;
    vehicleType: string;
  }>;
  severity: 'low' | 'medium' | 'high';
  hasRecording?: boolean;
}

export interface AccidentsResponse {
  data: Accident[];
  total: number;
  page: number;
  limit: number;
}

export interface AccidentStats {
  total: number;
  high: number;
  medium: number;
  low: number;
}

export interface VehicleImage {
  id: number;
  vehicleId: string;
  licenseNo: string;
  vehicleType: string;
  timestamp: string;
  imagePath: string;
  licensePlatePath: string;
}

export interface VehicleImagesResponse {
  data: VehicleImage[];
  total: number;
  page: number;
  limit: number;
}

export interface AccidentMedia {
  id: string;
  location: string;
  timestamp: string;
  type: 'video' | 'image';
  path: string;
  duration: string | null;
  severity: 'low' | 'medium' | 'high';
}

export interface AccidentMediaResponse {
  data: AccidentMedia[];
  total: number;
  page: number;
  limit: number;
}

export interface Violation {
  name: string;
  count: number;
}

export interface VehicleType {
  name: string;
  count: number;
}

export interface HourlyTraffic {
  hour: string;
  vehicles: number;
  violations: number;
}

export interface SpeedDistribution {
  range: string;
  count: number;
}

export interface Hotspot {
  name: string;
  violations: number;
  lat: number;
  lng: number;
  severity: 'high' | 'medium' | 'low';
}

export interface AnalyticsStats {
  totalVehicles: number;
  totalViolations: number;
  helmetless: number;
  tripling: number;
  redLightCross: number;
}

// ── API Functions ────────────────────────────────────────────────────────────────

// Logs
export const getLogs = async (params?: {
  page?: number;
  limit?: number;
  search?: string;
  speeding?: boolean;
  helmetless?: boolean;
  redLight?: boolean;
  tripling?: boolean;
  from?: string;
  to?: string;
  vehicleType?: string;
}): Promise<LogsResponse> => {
  const finalParams = {
    page: params?.page ?? 1,
    limit: Math.min(params?.limit ?? 20, 100),
    ...params,
  };
  const response = await axiosInstance.get('/api/logs', { params: finalParams });
  return response.data;
};

// Challans
export const getChallans = async (params?: {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
}): Promise<ChallansResponse> => {
  const finalParams = {
    page: params?.page ?? 1,
    limit: Math.min(params?.limit ?? 20, 100),
    ...params,
  };
  const response = await axiosInstance.get('/api/challans', { params: finalParams });
  return response.data;
};

export const getChallanStats = async (): Promise<ChallanStats> => {
  const response = await axiosInstance.get('/api/challans/stats');
  return response.data;
};

// Accidents
export const getAccidents = async (params?: {
  page?: number;
  limit?: number;
  severity?: string;
}): Promise<AccidentsResponse> => {
  const finalParams = {
    page: params?.page ?? 1,
    limit: Math.min(params?.limit ?? 20, 100),
    ...params,
  };
  const response = await axiosInstance.get('/api/accidents', { params: finalParams });
  return response.data;
};

export const getAccidentStats = async (): Promise<AccidentStats> => {
  const response = await axiosInstance.get('/api/accidents/stats');
  return response.data;
};

// Images
export const getVehicleImages = async (params?: {
  page?: number;
  limit?: number;
  search?: string;
}): Promise<VehicleImagesResponse> => {
  const finalParams = {
    page: params?.page ?? 1,
    limit: Math.min(params?.limit ?? 20, 100),
    ...params,
  };
  const response = await axiosInstance.get('/api/images/vehicles', { params: finalParams });
  return response.data;
};

export const getAccidentMedia = async (params?: {
  page?: number;
  limit?: number;
  search?: string;
}): Promise<AccidentMediaResponse> => {
  const finalParams = {
    page: params?.page ?? 1,
    limit: Math.min(params?.limit ?? 20, 100),
    ...params,
  };
  const response = await axiosInstance.get('/api/images/accidents', { params: finalParams });
  return response.data;
};

// Analytics (backend returns { data: [...] } for these endpoints)
export const getViolations = async (): Promise<Violation[]> => {
  const response = await axiosInstance.get('/api/analytics/violations');
  return response.data?.data ?? [];
};

export const getVehicleTypes = async (): Promise<VehicleType[]> => {
  const response = await axiosInstance.get('/api/analytics/vehicle-types');
  return response.data?.data ?? [];
};

export const getHourlyTraffic = async (): Promise<HourlyTraffic[]> => {
  const response = await axiosInstance.get('/api/analytics/hourly-traffic');
  return response.data?.data ?? [];
};

export const getSpeedDistribution = async (): Promise<SpeedDistribution[]> => {
  const response = await axiosInstance.get('/api/analytics/speed-distribution');
  return response.data?.data ?? [];
};

export const getStats = async (): Promise<AnalyticsStats> => {
  const response = await axiosInstance.get('/api/analytics/stats');
  return response.data;
};

export const getHotspots = async (): Promise<Hotspot[]> => {
  const response = await axiosInstance.get('/api/analytics/hotspots');
  return response.data?.data ?? [];
};

// ── Ambulance ─────────────────────────────────────────────────────────────

export interface Hospital {
  id: string;
  name: string;
  lat: number;
  lng: number;
  address: string;
}

export interface TrafficSignal {
  id: string;
  name: string;
  lat: number;
  lng: number;
  lane: number;
}

export const getHospitals = async (): Promise<Hospital[]> => {
  const response = await axiosInstance.get('/api/ambulance/hospitals');
  return response.data?.data ?? [];
};

export const getSignals = async (): Promise<TrafficSignal[]> => {
  const response = await axiosInstance.get('/api/ambulance/signals');
  return response.data?.data ?? [];
};

export const triggerSignal = async (signalId: string): Promise<{ success: boolean; message: string }> => {
  const response = await axiosInstance.post('/api/ambulance/trigger-signal', { signalId });
  return response.data;
};

// ── Fire Brigade ─────────────────────────────────────────────────────────

export interface FireStation {
  id: string;
  name: string;
  lat: number;
  lng: number;
  address: string;
  capacity: number;
  vehicles: number;
}

export const getFireStations = async (): Promise<FireStation[]> => {
  const response = await axiosInstance.get('/api/fire-brigade/fire-stations');
  return response.data?.data ?? [];
};

export const getFireBrigadeSignals = async (): Promise<TrafficSignal[]> => {
  const response = await axiosInstance.get('/api/fire-brigade/signals');
  return response.data?.data ?? [];
};

export const triggerFireBrigadeSignal = async (signalId: string): Promise<{ success: boolean; message: string }> => {
  const response = await axiosInstance.post('/api/fire-brigade/trigger-signal', { signalId });
  return response.data;
};

export const overrideSignalWithinRadius = async (
  signalId: string,
  vehicleLocation: { lat: number; lng: number }
): Promise<{ success: boolean; message: string; distance: string }> => {
  const response = await axiosInstance.post('/api/fire-brigade/override-signal', {
    signalId,
    vehicleLocation,
  });
  return response.data;
};

// ── Image Path Helper ────────────────────────────────────────────────────────
// Images are served from frontend/public/uploads (populated by backend seed scripts)
export const getImageUrl = (imagePath: string): string => {
  if (!imagePath) return '';

  const normalized = imagePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (normalized.startsWith('uploads/')) {
    return `/${normalized}`;
  }

  const categories = [
    'all_vehicle_detected_img',
    'all_license_plate_img',
    'new_sort_license_plate_img',
  ];

  for (const category of categories) {
    if (normalized.includes(category)) {
      const parts = normalized.split('/');
      const categoryIdx = parts.findIndex((p) => p.includes(category));
      if (categoryIdx !== -1 && categoryIdx + 1 < parts.length) {
        return `/uploads/${parts[categoryIdx]}/${parts[categoryIdx + 1]}`;
      }
    }
  }

  return `/uploads/${normalized}`;
};

// ── Signal Simulation ─────────────────────────────────────────────────────

export interface TrafficState {
  [key: string]: boolean | number;
}

export const getTrafficState = async (): Promise<TrafficState> => {
  const response = await axiosInstance.get('/api/signals/state');
  return response.data ?? {};
};

// ── IAM & Sessions ────────────────────────────────────────────────────────────

export type LocationScope = 'national' | 'state' | 'city' | 'square';

export interface IdentityLocation {
  scope: LocationScope;
  country: string;
  state: string | null;
  city: string | null;
  area: string | null;
  squareId: string | null;
}

export interface Identity {
  id: string;
  username: string;
  role: string;
  roles: string[];
  passkeyCount: number;
  hasPasskey: boolean;
  publicPasskey: string | null;
  createdAt: string;
  locationScope: LocationScope;
  country: string;
  state: string | null;
  city: string | null;
  area: string | null;
  squareId: string | null;
  locationPath: string;
  locationLabel: string;
}

export interface IdentitiesResponse {
  data: Identity[];
  total: number;
}

export interface UserSession {
  sno: number;
  sessionId: string;
  loginTime: string;
  loginId: string;
  username: string;
  passkey: string;
  publicPasskey: string | null;
  location: string;
  duration: string;
}

export interface SessionsResponse {
  data: UserSession[];
  total: number;
}

export const getIdentities = async (params?: {
  state?: string;
  city?: string;
  squareId?: string;
}): Promise<IdentitiesResponse> => {
  const response = await axiosInstance.get('/api/iam/identities', { params });
  return response.data;
};

export const registerIdentity = async (
  username: string,
  location: IdentityLocation
): Promise<{ id: string; username: string; locationScope: LocationScope; locationPath: string }> => {
  const response = await axiosInstance.post('/api/auth/register', { username, location });
  return response.data;
};

export const deleteIdentities = async (
  ids: string[]
): Promise<{ deleted: number; ids: string[] }> => {
  const response = await axiosInstance.delete('/api/iam/identities', { data: { ids } });
  return response.data;
};

export const updateIdentity = async (payload: {
  id: string;
  username?: string;
  role?: string;
  roles?: string[];
  location?: IdentityLocation;
}): Promise<{
  id: string;
  username: string;
  role: string;
  roles: string[];
  locationPath?: string;
  locationScope?: LocationScope;
}> => {
  const response = await axiosInstance.patch('/api/iam/identities', payload);
  return response.data;
};

export type RoleType = 'predefined' | 'custom';

export interface IamRole {
  id: string;
  title: string;
  description: string;
  services: string[];
  roleType: RoleType;
  locationScope: LocationScope;
  country: string;
  state: string | null;
  city: string | null;
  area: string | null;
  squareId: string | null;
  locationPath: string;
  locationLabel: string;
  createdAt: string;
  updatedAt: string;
}

export interface RolesResponse {
  data: IamRole[];
  total: number;
}

export const getRoles = async (params?: {
  state?: string;
  city?: string;
  squareId?: string;
}): Promise<RolesResponse> => {
  const response = await axiosInstance.get('/api/iam/roles', { params });
  return response.data;
};

export const createRole = async (payload: {
  title: string;
  description?: string;
  services?: string[];
  location: IdentityLocation;
}): Promise<IamRole> => {
  const response = await axiosInstance.post('/api/iam/roles', payload);
  return response.data;
};

export const updateRole = async (payload: {
  id: string;
  title?: string;
  description?: string;
  services?: string[];
  location?: IdentityLocation;
}): Promise<IamRole> => {
  const response = await axiosInstance.patch('/api/iam/roles', payload);
  return response.data;
};

export const deleteRoles = async (
  ids: string[]
): Promise<{ deleted: number; ids: string[] }> => {
  const response = await axiosInstance.delete('/api/iam/roles', { data: { ids } });
  return response.data;
};

export const getSessions = async (): Promise<SessionsResponse> => {
  const response = await axiosInstance.get('/api/sessions');
  return response.data;
};

export const endSessions = async (
  ids: string[],
  sessionId: string
): Promise<{ deleted: number; ids: string[] }> => {
  const response = await axiosInstance.delete('/api/sessions', {
    data: { ids },
    headers: { 'X-Session-Id': sessionId },
  });
  return response.data;
};

// ── Audit Logs ─────────────────────────────────────────────────────────────

export type AuditAction = 'create' | 'update' | 'delete';

export interface AuditChange {
  field: string;
  from: string | null;
  to: string | null;
}

export interface AuditLog {
  id: string;
  sno: number;
  dateTime: string;
  username: string;
  roles: string[];
  origin: string;
  action: AuditAction;
  resourceType: string;
  resourceId: string | null;
  resourceLabel: string | null;
  changes: AuditChange[];
}

export interface AuditLogsResponse {
  data: AuditLog[];
  total: number;
}

export const getAuditLogs = async (params?: {
  state?: string;
  city?: string;
  squareId?: string;
  from?: string;
  to?: string;
  username?: string;
}): Promise<AuditLogsResponse> => {
  const response = await axiosInstance.get('/api/audit', { params });
  return response.data;
};
