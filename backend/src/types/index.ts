// ─── Vehicle Types ────────────────────────────────────────────────────────────

export type VehicleType = 'Car' | 'Bike' | 'Truck' | 'Bus' | 'Auto';
export type RcStatus    = 'Active' | 'Suspended' | 'Expired';

export interface VehicleRc {
  registration_number: string;
  owner_name:          string | null;
  vehicle_type:        VehicleType | null;
  make:                string | null;
  model:               string | null;
  year:                number | null;
  color:               string | null;
  fuel_type:           string | null;
  chassis_number:      string | null;
  engine_number:       string | null;
  rc_status:           RcStatus;
  registered_at:       Date;
}

// ─── Vehicle Logs ─────────────────────────────────────────────────────────────

export interface VehicleLogRow {
  log_id:          number;
  license_no:      string;
  vehicle_type:    VehicleType;
  location:        string;
  speed:           number;
  helmet_status:   boolean | null;   // null for non-bikes
  red_light_cross: boolean;
  tripling:        boolean;
  detected_at:     Date;
}

export interface VehicleLogResponse {
  id:            string;            // "VEH-000001"
  dateTime:      string;            // ISO string from database
  location:      string;
  signalCode?:   string | null;
  licenseNo:     string;
  vehicleType:   string;
  speed:         number | null;
  helmetStatus:  boolean | 'N/A';
  redLightCross: boolean | null;
  tripling:      boolean | null;
}

// ─── Challans ─────────────────────────────────────────────────────────────────

export type ViolationType  = 'No Helmet' | 'Triple Riding' | 'Red Light Violation' | 'Over Speeding';
export type ChallanStatus  = 'pending' | 'received' | 'rejected';

export interface ChallanRow {
  challan_id:            number;
  registration_number:   string;
  challan_number:        string;
  log_id?:               number | null;
  violation_type:        ViolationType;
  violation_description: string | null;
  fine_amount:           string;       // pg returns numeric as string
  penalty_amount:        string;
  penalty_points:        number;
  challan_status:        ChallanStatus;
  location:              string | null;
  signal_code?:          string | null;
  officer_name:          string | null;
  captured_speed?:       string | number | null;
  vehicle_image_path?:   string | null;
  license_plate_path?:   string | null;
  rejection_reason?:     string | null;
  issue_date:            Date;
  due_date:              Date | null;
  payment_date:          Date | null;
  payment_mode:          string | null;
  created_at:            Date;
  updated_at?:           Date;
  // Joined fields from vehicle_rc_details & vehicle_images
  vehicle_type?:         VehicleType | null;
  owner_name?:           string | null;
  make?:                 string | null;
  model?:                string | null;
  year?:                 number | null;
  color?:                string | null;
  fuel_type?:            string | null;
  chassis_number?:       string | null;
  engine_number?:        string | null;
  rc_status?:            RcStatus | null;
  registered_at?:        Date | string | null;
  img_vehicle_path?:     string | null;
  img_plate_path?:       string | null;
  effective_penalty?:    string | number | null;
  days_overdue?:         number | null;
  deadline_crossed?:     boolean | null;
}

export interface ChallanResponse {
  id:                   string;            // "CH-000001"
  challanId:            number;
  challanNumber:        string;
  dateTime:             string;            // ISO string from database
  issueDate:            string | null;
  deadline:             string | null;     // due_date ISO string
  location:             string | null;
  signalCode:           string | null;
  licenseNo:            string;
  vehicleType:          VehicleType | null;
  violationType:        ViolationType;
  violationDescription: string | null;
  fineAmount:           number;
  penaltyAmount:        number;
  totalAmount:          number;
  penaltyPoints:        number;
  status:               ChallanStatus;
  deadlineCrossed:      boolean;
  daysOverdue:          number;
  officerName:          string | null;
  capturedSpeed:        number | null;
  paymentDate:          string | null;     // ISO string from database
  paymentMode:          string | null;
  rejectionReason:      string | null;
  vehicleImagePath:     string | null;
  licensePlatePath:     string | null;
  ownerName?:           string | null;
  vehicleMake?:         string | null;
  vehicleModel?:        string | null;
  vehicleYear?:         number | null;
  vehicleColor?:        string | null;
  fuelType?:            string | null;
  rcStatus?:            RcStatus | null;
}

export interface ChallanStats {
  total:          number;
  pending:        number;
  received:       number;
  rejected:       number;
  overdue:        number;
  totalFines:     number;
  totalPenalties: number;
  collectedFines: number;
  pendingFines:   number;
}

export interface VehicleChallanTypeBreakdown {
  violationType: ViolationType;
  count:         number;
  pendingCount:  number;
  paidCount:     number;
  rejectedCount: number;
  totalAmount:   number;
}

export interface VehicleChallanSummary {
  totalChallans:      number;
  pendingChallans:    number;
  paidChallans:       number;
  rejectedChallans:   number;
  deadlineCrossCount: number;
  totalBaseFine:      number;
  totalExtraCharges:  number;
  totalPayable:       number;
  totalPaidAmount:    number;
  totalPendingAmount: number;
  totalPenaltyPoints: number;
  byViolationType:    VehicleChallanTypeBreakdown[];
}

export interface VehicleRcInfo {
  licenseNo:      string;
  ownerName:      string | null;
  vehicleType:    VehicleType | null;
  make:           string | null;
  model:          string | null;
  year:           number | null;
  color:          string | null;
  fuelType:       string | null;
  chassisNumber:  string | null;
  engineNumber:   string | null;
  rcStatus:       RcStatus | null;
  registeredAt:   string | null;
}

export interface VehicleChallanProfileResponse {
  vehicle:  VehicleRcInfo;
  summary:  VehicleChallanSummary;
  challans: ChallanResponse[];
}

// ─── Accidents ────────────────────────────────────────────────────────────────

export type Severity = 'low' | 'medium' | 'high';

export interface AccidentVehicle {
  licenseNo:   string;
  speed:       number;
  vehicleType: string;
}

export interface AccidentRow {
  accident_id:   string;
  location:      string;
  description:   string | null;
  severity:      Severity;
  has_recording: boolean;
  occurred_at:   Date;
  total_vehicles?: number | null;
  signal_code?:  string | null;
  vehicles_involved: AccidentVehicle[] | null;
}

export interface AccidentResponse {
  id:               string;         // "ACC-0001"
  location:         string;
  dateTime:         string;         // ISO string from database
  description:      string | null;
  severity:         Severity;
  hasRecording:     boolean;
  totalVehicles?:   number;
  signalCode?:      string | null;
  vehiclesInvolved: AccidentVehicle[];
}

export interface AccidentStats {
  high:   number;
  medium: number;
  low:    number;
  total:  number;
}

// ─── Images ───────────────────────────────────────────────────────────────────

export interface VehicleImageRow {
  image_id:           number;
  log_id:             number;
  license_no:         string;
  vehicle_type:       VehicleType;
  image_path:         string;
  license_plate_path: string;
  captured_at:        Date;
}

export interface VehicleImageResponse {
  id:               number;
  vehicleId:        string;         // "VEH-000001"
  licenseNo:        string;
  vehicleType:      VehicleType;
  timestamp:        string;         // ISO string from database
  imagePath:        string;
  licensePlatePath: string;
}

export type MediaType = 'image' | 'video';

export interface AccidentMediaRow {
  media_id:    number;
  accident_id: number;
  location:    string;
  media_type:  MediaType;
  file_path:   string;
  duration:    string | null;
  severity:    Severity;
  recorded_at: Date;
}

export interface AccidentMediaResponse {
  id:        string;                // "ACC-0001"
  location:  string;
  timestamp: string;                // ISO string from database
  type:      MediaType;
  path:      string;
  duration:  string | null;
  severity:  Severity;
}

// ─── Analytics ────────────────────────────────────────────────────────────────

export interface NameCount {
  name:  string;
  count: number;
}

export interface HourlyTraffic {
  hour:       string;
  bucketStart: string;
  vehicles:   number;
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

export interface SpeedRange {
  range: string;
  count: number;
}

export interface AnalyticsStats {
  totalVehicles:   number;
  totalViolations: number;
  helmetless:      number;
  tripling:        number;
  redLightCross:   number;
  totalAccidents:  number;
  activeAmbulances: number;
}

export interface Hotspot {
  name:       string;
  violations: number;
  lat:        number;
  lng:        number;
  severity:   Severity;
}

// ─── Pagination ───────────────────────────────────────────────────────────────

export interface PaginatedResponse<T> {
  data:  T[];
  total: number;
  page:  number;
  limit: number;
}

export interface PaginationQuery {
  page?:  string | number;
  limit?: string | number;
}

// ─── Error ────────────────────────────────────────────────────────────────────

export interface ApiError {
  error: {
    code:    string;
    message: string;
    details: string[];
  };
}
