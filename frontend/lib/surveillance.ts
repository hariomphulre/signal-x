export interface SurveillanceObservation {
  type?: 'surveillance.observation';
  eventId: string;
  runId: string;
  partition: number;
  capturedAt: number;
  vehicleCount: number;
  vehicleTypes: Record<string, number>;
  newVehicleCount: number;
  newVehicleTypes: Record<string, number>;
  accidentCount: number;
  accidentConfidence: number;
  ambulanceCount: number;
  ambulanceConfidence: number;
}
