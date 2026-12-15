'use client';

import { useState } from 'react';
import { FiX, FiPlus } from 'react-icons/fi';
import { createChallan, type Challan } from '@/lib/api';

const VIOLATION_FINE_MAP: Record<string, number> = {
  'Over Speeding': 2000,
  'Red Light Violation': 1000,
  'Triple Riding': 1000,
  'No Helmet': 500,
};

const VEHICLE_TYPES = ['Car', 'Bike', 'Truck', 'Bus', 'Auto'] as const;

type IssueChallanModalProps = {
  onClose: () => void;
  onCreated: (created: Challan) => void;
};

export function IssueChallanModal({ onClose, onCreated }: IssueChallanModalProps) {
  const [licenseNo, setLicenseNo] = useState('');
  const [vehicleType, setVehicleType] = useState<string>('Car');
  const [ownerName, setOwnerName] = useState('');
  const [violationType, setViolationType] = useState<string>('Over Speeding');
  const [fineAmount, setFineAmount] = useState<string>('2000');
  const [location, setLocation] = useState('');
  const [signalCode, setSignalCode] = useState('');
  const [capturedSpeed, setCapturedSpeed] = useState('');
  const [officerName, setOfficerName] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [violationDescription, setViolationDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleViolationChange = (nextType: string) => {
    setViolationType(nextType);
    const defaultFine = VIOLATION_FINE_MAP[nextType];
    if (defaultFine !== undefined) {
      setFineAmount(String(defaultFine));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!licenseNo.trim() || !location.trim()) {
      setError('License Number and Location are required.');
      return;
    }

    try {
      setSubmitting(true);
      setError(null);
      const created = await createChallan({
        licenseNo: licenseNo.trim().toUpperCase(),
        vehicleType,
        ownerName: ownerName.trim() || undefined,
        violationType,
        fineAmount: fineAmount ? Number(fineAmount) : undefined,
        location: location.trim(),
        signalCode: signalCode.trim().toUpperCase() || undefined,
        capturedSpeed: capturedSpeed ? Number(capturedSpeed) : undefined,
        officerName: officerName.trim() || undefined,
        dueDate: dueDate || undefined,
        violationDescription: violationDescription.trim() || undefined,
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue challan');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-[1px] flex items-center justify-center z-[120] p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#131314] border border-[#3c4043] shadow-2xl rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-[#131314] border-b border-[#3c4043] px-6 py-3 flex justify-between items-center">
          <h2 className="text-lg font-medium text-[#e8eaed] flex items-center gap-2">
            <FiPlus className="text-[#669DF6]" />
            <span>Issue New Challan</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-[#9aa0a6] hover:text-[#e8eaed] p-1 rounded hover:bg-[#202124]"
          >
            <FiX size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-sm">
          {error && (
            <div className="px-3 py-2 rounded border border-[#d93025]/40 bg-[#d93025]/10 text-[#f28b82]">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">License No. *</label>
              <input
                type="text"
                required
                placeholder="e.g. DL-01-AB-1234"
                value={licenseNo}
                onChange={(e) => setLicenseNo(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] font-mono rounded outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Vehicle Type *</label>
              <select
                value={vehicleType}
                onChange={(e) => setVehicleType(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] rounded outline-none"
              >
                {VEHICLE_TYPES.map((vt) => (
                  <option key={vt} value={vt}>
                    {vt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Violation Type *</label>
              <select
                value={violationType}
                onChange={(e) => handleViolationChange(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] rounded outline-none"
              >
                {Object.keys(VIOLATION_FINE_MAP).map((vt) => (
                  <option key={vt} value={vt}>
                    {vt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Fine Amount (₹) *</label>
              <input
                type="number"
                min={0}
                required
                value={fineAmount}
                onChange={(e) => setFineAmount(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] font-mono rounded outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Location *</label>
              <input
                type="text"
                required
                placeholder="e.g. MG Road Junction"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] rounded outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Signal Code</label>
              <input
                type="text"
                placeholder="e.g. KABN5"
                value={signalCode}
                onChange={(e) => setSignalCode(e.target.value.toUpperCase())}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] font-mono rounded outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Deadline (Due Date)</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] rounded outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Captured Speed (km/h)</label>
              <input
                type="number"
                min={0}
                placeholder="Optional"
                value={capturedSpeed}
                onChange={(e) => setCapturedSpeed(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] font-mono rounded outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Owner Name</label>
              <input
                type="text"
                placeholder="Optional (if new vehicle)"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] rounded outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Officer Name</label>
              <input
                type="text"
                placeholder="e.g. Insp. Ravi Kumar"
                value={officerName}
                onChange={(e) => setOfficerName(e.target.value)}
                className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] rounded outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#9aa0a6] mb-1 uppercase">Violation Description</label>
            <textarea
              rows={2}
              placeholder="Optional description..."
              value={violationDescription}
              onChange={(e) => setViolationDescription(e.target.value)}
              className="w-full px-3 py-2 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] rounded outline-none resize-none"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-[#3c4043]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded text-sm font-medium text-[#9aa0a6] hover:text-[#e8eaed] hover:bg-[#292A2D] transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !licenseNo.trim() || !location.trim()}
              className="px-4 py-1.5 rounded text-sm font-medium bg-[#669DF6] text-[#131314] hover:bg-[#AECBFA] transition-colors disabled:bg-[#e8eaed61] disabled:cursor-not-allowed"
            >
              {submitting ? 'Issuing...' : 'Issue Challan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
