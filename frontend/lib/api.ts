import axiosInstance from './axiosInstance';

// ── Types ────────────────────────────────────────────────────────────────────────
export interface Log {
  id: string;
  dateTime: string;
  location: string;
  signalCode?: string;
  licenseNo: string;
  vehicleType: string;
  speed: number | null;
  helmetStatus: boolean | 'N/A';
  redLightCross: boolean | null;
  tripling: boolean | null;
}

export interface LogsResponse {
  data: Log[];
  total: number;
  page: number;
  limit: number;
}

export type ChallanStatus = 'pending' | 'received' | 'rejected';
export type ChallanViolationType =
  | 'Over Speeding'
  | 'No Helmet'
  | 'Triple Riding'
  | 'Red Light Violation';

export interface Challan {
  id: string;
  challanId: number;
  challanNumber: string;
  dateTime: string;
  issueDate: string | null;
  deadline: string | null;
  location: string | null;
  signalCode: string | null;
  licenseNo: string;
  vehicleType: string | null;
  violationType: ChallanViolationType | string;
  violationDescription: string | null;
  fineAmount: number;
  penaltyAmount: number;
  totalAmount: number;
  penaltyPoints: number;
  status: ChallanStatus;
  deadlineCrossed: boolean;
  daysOverdue: number;
  officerName: string | null;
  capturedSpeed: number | null;
  paymentDate: string | null;
  paymentMode: string | null;
  rejectionReason: string | null;
  vehicleImagePath: string | null;
  licensePlatePath: string | null;
  ownerName?: string | null;
  vehicleMake?: string | null;
  vehicleModel?: string | null;
  vehicleYear?: number | null;
  vehicleColor?: string | null;
  fuelType?: string | null;
  rcStatus?: string | null;
}

export interface ChallansResponse {
  data: Challan[];
  total: number;
  page: number;
  limit: number;
}

export interface ChallanStats {
  total: number;
  pending: number;
  received: number;
  rejected: number;
  overdue: number;
  totalFines: number;
  totalPenalties: number;
  collectedFines: number;
  pendingFines: number;
}

export interface VehicleChallanTypeBreakdown {
  violationType: string;
  count: number;
  pendingCount: number;
  paidCount: number;
  rejectedCount: number;
  totalAmount: number;
}

export interface VehicleChallanSummary {
  totalChallans: number;
  pendingChallans: number;
  paidChallans: number;
  rejectedChallans: number;
  deadlineCrossCount: number;
  totalBaseFine: number;
  totalExtraCharges: number;
  totalPayable: number;
  totalPaidAmount: number;
  totalPendingAmount: number;
  totalPenaltyPoints: number;
  byViolationType: VehicleChallanTypeBreakdown[];
}

export interface VehicleRcInfo {
  licenseNo: string;
  ownerName: string | null;
  vehicleType: string | null;
  make: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  fuelType: string | null;
  chassisNumber: string | null;
  engineNumber: string | null;
  rcStatus: string | null;
  registeredAt: string | null;
}

export interface VehicleChallanProfile {
  vehicle: VehicleRcInfo;
  summary: VehicleChallanSummary;
  challans: Challan[];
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
  totalVehicles?: number;
  signalCode?: string | null;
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
  bucketStart: string;
  vehicles: number;
  violations: number;
  laneCounts: Record<number, number>;
  violationCounts: {
    speed: number;
    helmet: number;
    tripling: number;
    redLight: number;
  };
  accidentEvents: number;
  ambulanceEvents: number;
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
  totalAccidents: number;
  activeAmbulances: number;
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
  signalCode?: string;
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
  vehicleType?: string;
  violationType?: string;
  speeding?: boolean;
  helmetless?: boolean;
  redLight?: boolean;
  tripling?: boolean;
  overdue?: boolean;
  from?: string;
  to?: string;
  signalCode?: string;
  location?: string;
}): Promise<ChallansResponse> => {
  const finalParams = {
    page: params?.page ?? 1,
    limit: Math.min(params?.limit ?? 50, 100),
    ...params,
  };
  const response = await axiosInstance.get('/api/challans', { params: finalParams });
  return response.data;
};

export const getChallanStats = async (params?: {
  search?: string;
  status?: string;
  vehicleType?: string;
  violationType?: string;
  speeding?: boolean;
  helmetless?: boolean;
  redLight?: boolean;
  tripling?: boolean;
  overdue?: boolean;
  from?: string;
  to?: string;
  signalCode?: string;
  location?: string;
}): Promise<ChallanStats> => {
  const response = await axiosInstance.get('/api/challans/stats', { params });
  return response.data;
};

export const getChallanById = async (id: string): Promise<Challan> => {
  const response = await axiosInstance.get(`/api/challans/${encodeURIComponent(id)}`);
  return response.data;
};

export const getVehicleChallanProfile = async (licenseNo: string): Promise<VehicleChallanProfile> => {
  const response = await axiosInstance.get(
    `/api/challans/vehicle/${encodeURIComponent(licenseNo)}`
  );
  return response.data;
};

export const createChallan = async (payload: {
  licenseNo: string;
  vehicleType?: string;
  ownerName?: string;
  violationType: string;
  violationDescription?: string;
  fineAmount?: number;
  penaltyPoints?: number;
  location: string;
  signalCode?: string;
  officerName?: string;
  capturedSpeed?: number;
  dueDate?: string;
}): Promise<Challan> => {
  const response = await axiosInstance.post('/api/challans', payload);
  return response.data;
};

export const updateChallanStatus = async (
  id: string,
  payload: {
    status: ChallanStatus;
    paymentMode?: string;
    rejectionReason?: string;
  }
): Promise<Challan> => {
  const response = await axiosInstance.patch(`/api/challans/${encodeURIComponent(id)}`, payload);
  return response.data;
};

// Accidents
export const getAccidents = async (params?: {
  page?: number;
  limit?: number;
  severity?: string;
  signalCode?: string;
}): Promise<AccidentsResponse> => {
  const finalParams = {
    page: params?.page ?? 1,
    limit: Math.min(params?.limit ?? 20, 100),
    ...params,
  };
  const response = await axiosInstance.get('/api/accidents', { params: finalParams });
  return response.data;
};

export const getAccidentStats = async (params?: { signalCode?: string }): Promise<AccidentStats> => {
  const response = await axiosInstance.get('/api/accidents/stats', { params });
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
export const getViolations = async (params?: { signalCode?: string }): Promise<Violation[]> => {
  const response = await axiosInstance.get('/api/analytics/violations', { params });
  return response.data?.data ?? [];
};

export const getVehicleTypes = async (params?: { signalCode?: string }): Promise<VehicleType[]> => {
  const response = await axiosInstance.get('/api/analytics/vehicle-types', { params });
  return response.data?.data ?? [];
};

export const getHourlyTraffic = async (params?: { from?: string; to?: string; signalCode?: string }): Promise<HourlyTraffic[]> => {
  const response = await axiosInstance.get('/api/analytics/hourly-traffic', { params });
  return response.data?.data ?? [];
};

export const getSpeedDistribution = async (params?: { signalCode?: string }): Promise<SpeedDistribution[]> => {
  const response = await axiosInstance.get('/api/analytics/speed-distribution', { params });
  return response.data?.data ?? [];
};

export const getStats = async (params?: { signalCode?: string }): Promise<AnalyticsStats> => {
  const response = await axiosInstance.get('/api/analytics/stats', { params });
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

export const getTrafficState = async (signalCode?: string): Promise<TrafficState> => {
  const response = await fetch('/api/simulation/traffic-state', { cache: 'no-store' });
  if (!response.ok) throw new Error('Unable to fetch signal state');
  const trafficState = (await response.json()) ?? {};
  if (!signalCode) return trafficState;

  const statusResponse = await fetch('/api/simulation/status', { cache: 'no-store' });
  if (!statusResponse.ok) return {};
  const simulationStatus = await statusResponse.json();
  const partitions = simulationStatus?.status ?? {};
  const anyPartitionRunning = Object.values(partitions).some(
    (part) => Boolean((part as { running?: boolean } | null)?.running)
  );
  const simulationActive =
    simulationStatus?.signalSimulationRunning === true ||
    simulationStatus?.starting === true ||
    anyPartitionRunning;
  if (
    !simulationActive ||
    String(simulationStatus?.signalCode ?? '').toUpperCase() !== signalCode.toUpperCase()
  ) return {};
  return trafficState;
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
