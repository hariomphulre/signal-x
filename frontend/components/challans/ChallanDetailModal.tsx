'use client';

import { useCallback, useState } from 'react';
import {
  FiX,
  FiDownload,
  FiCheckCircle,
  FiXCircle,
  FiRotateCcw,
  FiAlertTriangle,
  FiEye,
  FiImage,
} from 'react-icons/fi';
import { getImageUrl, updateChallanStatus, type Challan, type ChallanStatus } from '@/lib/api';

type ChallanDetailModalProps = {
  challan: Challan;
  onClose: () => void;
  onUpdated: (updated: Challan) => void;
  onOpenVehicleDetails: (licenseNo: string) => void;
};

const PAYMENT_MODES = ['UPI', 'Card', 'NetBanking', 'Cash'] as const;

export function formatChallanDateTime(isoString: string | null | undefined): string {
  if (!isoString) return 'N/A';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return String(isoString);
  return date.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatChallanDate(dateStr: string | null | undefined): string {
  if (!dateStr) return 'N/A';
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return String(dateStr);
  return date.toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function getStatusLabel(status: ChallanStatus): string {
  if (status === 'received') return 'Paid';
  if (status === 'rejected') return 'Rejected';
  return 'Pending';
}

export function ChallanDetailModal({
  challan,
  onClose,
  onUpdated,
  onOpenVehicleDetails,
}: ChallanDetailModalProps) {
  const [paymentMode, setPaymentMode] = useState<string>('UPI');
  const [rejectionReason, setRejectionReason] = useState<string>('');
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<{ src: string; title: string } | null>(null);

  const handleSaveAsPNG = useCallback(async () => {
    try {
      const element = document.getElementById('challan-details-content');
      if (!element) return;

      const { toPng } = await import('html-to-image');
      const dataUrl = await toPng(element, {
        backgroundColor: '#131314',
        pixelRatio: 2,
      });

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `challan-${challan.id}-${challan.licenseNo}-${Date.now()}.png`;
      link.click();
    } catch (err) {
      console.error('Error saving challan PNG:', err);
      setActionError('Failed to export challan snapshot');
    }
  }, [challan.id, challan.licenseNo]);

  const handleStatusChange = async (
    nextStatus: ChallanStatus,
    extra?: { paymentMode?: string; rejectionReason?: string }
  ) => {
    try {
      setSubmitting(true);
      setActionError(null);
      const updated = await updateChallanStatus(challan.id, {
        status: nextStatus,
        ...extra,
      });
      setShowRejectInput(false);
      setRejectionReason('');
      onUpdated(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update challan status');
    } finally {
      setSubmitting(false);
    }
  };

  const vehicleImgSrc = challan.vehicleImagePath ? getImageUrl(challan.vehicleImagePath) : '';
  const plateImgSrc = challan.licensePlatePath ? getImageUrl(challan.licensePlatePath) : '';

  return (
    <div
      className="fixed inset-0 bg-black/70 backdrop-blur-[1px] flex items-center justify-center z-[110] p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#131314] border border-[#3c4043] shadow-2xl rounded-lg max-w-4xl w-full max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Modal Header (matches Logs popup) */}
        <div className="sticky top-0 z-10 bg-[#131314] border-b border-[#3c4043] px-6 py-3 flex justify-between items-center rounded-t-lg">
          <div className="flex flex-wrap gap-3 items-center">
            <h2 className="text-xl font-medium text-[#e8eaed]">Challan Details</h2>
            <span className="text-sm font-mono py-1 px-2.5 rounded-md bg-black border border-[#3c4043] text-[#669DF6]">
              {challan.id}
            </span>
            <span className="text-base font-mono py-1 px-2.5 rounded-md bg-black border border-[#3c4043] text-[#e8eaed]">
              {challan.licenseNo}
            </span>
            <span
              className={`px-2.5 py-0.5 rounded text-xs font-semibold uppercase tracking-wide border ${
                challan.status === 'received'
                  ? 'bg-[#188038]/20 border-[#81c995]/50 text-[#81c995]'
                  : challan.status === 'rejected'
                  ? 'bg-[#3c4043]/40 border-[#9aa0a6]/40 text-[#9aa0a6]'
                  : 'bg-[#fbbc04]/15 border-[#fdd663]/40 text-[#fdd663]'
              }`}
            >
              {getStatusLabel(challan.status)}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenVehicleDetails(challan.licenseNo)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium text-[#669DF6] hover:text-[#AECBFA] hover:bg-[#202124] transition-colors"
              title="View full vehicle challan history"
            >
              <FiEye size={16} />
              <span>Vehicle History</span>
            </button>
            <button
              type="button"
              onClick={handleSaveAsPNG}
              className="text-[#9aa0a6] hover:text-[#e8eaed] p-2 rounded hover:bg-[#202124] transition-colors"
              title="Save as PNG"
            >
              <FiDownload size={19} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-[#9aa0a6] hover:text-[#e8eaed] p-1.5 rounded hover:bg-[#202124] transition-colors"
              title="Close"
            >
              <FiX size={22} />
            </button>
          </div>
        </div>

        <div id="challan-details-content" className="p-5 space-y-5">
          {challan.deadlineCrossed && challan.status === 'pending' && (
            <div className="flex items-start gap-3 px-4 py-3 rounded border border-[#d93025]/50 bg-[#d93025]/10 text-[#f28b82]">
              <FiAlertTriangle className="w-5 h-5 mt-0.5 shrink-0" />
              <div className="text-sm">
                <p className="font-semibold">
                  Deadline Crossed ({challan.daysOverdue} day{challan.daysOverdue === 1 ? '' : 's'} overdue)
                </p>
                <p className="text-[#f28b82]/90">
                  Extra late fee of ₹{challan.penaltyAmount.toLocaleString('en-IN')} has been applied on top of ₹
                  {challan.fineAmount.toLocaleString('en-IN')} base fine. Total payable: ₹
                  {challan.totalAmount.toLocaleString('en-IN')}.
                </p>
              </div>
            </div>
          )}

          {/* Side-by-side Basic Details & Violation/Fine Details tables (matching Logs modal) */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <p className="text-xs font-semibold text-[#9aa0a6] mb-2 uppercase tracking-wider">
                Basic Details
              </p>
              <table className="border-collapse w-full border border-[#3C4043] text-sm">
                <tbody>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2 w-40">Challan No.</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] font-mono px-3 py-2">
                      {challan.challanNumber}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Date & Time</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {formatChallanDateTime(challan.dateTime)}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Location</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.location || <span className="text-[#e8eaed61]">N/A</span>}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Signal Code</td>
                    <td className="border border-[#3C4043] font-mono px-3 py-2">
                      {challan.signalCode ? (
                        <span className="text-[#669DF6]">{challan.signalCode}</span>
                      ) : (
                        <span className="text-[#e8eaed61]">-</span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">License No.</td>
                    <td className="border border-[#3C4043] font-mono px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onOpenVehicleDetails(challan.licenseNo)}
                        className="text-[#669DF6] hover:text-[#AECBFA] hover:underline font-medium"
                      >
                        {challan.licenseNo}
                      </button>
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Vehicle Type</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.vehicleType || <span className="text-[#e8eaed61]">N/A</span>}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Deadline</td>
                    <td
                      className={`border border-[#3C4043] px-3 py-2 font-medium ${
                        challan.deadlineCrossed ? 'text-[#f28b82]' : 'text-[#e8eaed]'
                      }`}
                    >
                      {formatChallanDate(challan.deadline)}
                      {challan.deadlineCrossed && challan.daysOverdue > 0 && (
                        <span className="ml-2 text-xs text-[#f28b82]">({challan.daysOverdue}d overdue)</span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div>
              <p className="text-xs font-semibold text-[#9aa0a6] mb-2 uppercase tracking-wider">
                Violation & Fine Details
              </p>
              <table className="border-collapse w-full border border-[#3C4043] text-sm">
                <tbody>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2 w-40">Violation Type</td>
                    <td className="border border-[#3C4043] text-[#f28b82] font-semibold px-3 py-2">
                      {challan.violationType}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Details</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.violationDescription || (
                        <span className="text-[#e8eaed61]">Standard traffic violation</span>
                      )}
                      {challan.capturedSpeed != null && (
                        <span className="ml-2 text-xs font-mono text-[#f28b82]">
                          ({challan.capturedSpeed} km/h)
                        </span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Base Fine</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] font-mono px-3 py-2">
                      ₹{challan.fineAmount.toLocaleString('en-IN')}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Extra Charges</td>
                    <td
                      className={`border border-[#3C4043] font-mono px-3 py-2 ${
                        challan.penaltyAmount > 0 ? 'text-[#f28b82] font-semibold' : 'text-[#9aa0a6]'
                      }`}
                    >
                      ₹{challan.penaltyAmount.toLocaleString('en-IN')}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Total Amount</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] font-mono font-bold px-3 py-2">
                      ₹{challan.totalAmount.toLocaleString('en-IN')}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Penalty Points</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] font-mono px-3 py-2">
                      {challan.penaltyPoints} pts
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">
                      {challan.status === 'received'
                        ? 'Payment Info'
                        : challan.status === 'rejected'
                        ? 'Rejection Note'
                        : 'Issuing Officer'}
                    </td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.status === 'received' ? (
                        <span className="text-[#81c995]">
                          {challan.paymentMode || 'Online'} • {formatChallanDateTime(challan.paymentDate)}
                        </span>
                      ) : challan.status === 'rejected' ? (
                        <span className="text-[#9aa0a6]">
                          {challan.rejectionReason || 'Rejected by traffic authority'}
                        </span>
                      ) : (
                        challan.officerName || <span className="text-[#e8eaed61]">Automated ANPR</span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Vehicle & Owner Details from RC DB */}
          <div>
            <p className="text-xs font-semibold text-[#9aa0a6] mb-2 uppercase tracking-wider">
              Vehicle & Owner Details
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2">
              <table className="border-collapse w-full border border-[#3C4043] text-sm">
                <tbody>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2 w-40">Owner Name</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.ownerName || <span className="text-[#e8eaed61]">Unregistered</span>}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Make / Model</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.vehicleMake || challan.vehicleModel ? (
                        `${challan.vehicleMake ?? ''} ${challan.vehicleModel ?? ''}`.trim()
                      ) : (
                        <span className="text-[#e8eaed61]">N/A</span>
                      )}
                    </td>
                  </tr>
                </tbody>
              </table>
              <table className="border-collapse w-full border border-[#3C4043] text-sm">
                <tbody>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2 w-40">Year / Color</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.vehicleYear || challan.vehicleColor ? (
                        `${challan.vehicleYear ?? '-'} • ${challan.vehicleColor ?? '-'}`
                      ) : (
                        <span className="text-[#e8eaed61]">N/A</span>
                      )}
                    </td>
                  </tr>
                  <tr>
                    <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Fuel / RC Status</td>
                    <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                      {challan.fuelType || 'N/A'} •{' '}
                      <span
                        className={
                          challan.rcStatus === 'Suspended'
                            ? 'text-[#f28b82] font-medium'
                            : challan.rcStatus === 'Active'
                            ? 'text-[#81c995] font-medium'
                            : 'text-[#9aa0a6]'
                        }
                      >
                        {challan.rcStatus || 'Unknown'}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Captured Evidence Images */}
          <div>
            <h3 className="text-xs font-semibold text-[#9aa0a6] mb-2 uppercase tracking-wider">
              Captured Images
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-[#1b1c1e] p-2 h-52 flex flex-col items-center justify-center border border-[#3C4043] rounded overflow-hidden relative">
                {vehicleImgSrc ? (
                  <>
                    <img
                      src={vehicleImgSrc}
                      alt={`Vehicle ${challan.licenseNo}`}
                      onClick={() => setZoomImage({ src: vehicleImgSrc, title: `${challan.id} — Vehicle Capture` })}
                      className="w-full h-full object-contain cursor-zoom-in"
                    />
                    <span className="absolute bottom-2 left-2 text-[11px] bg-black/80 text-[#9aa0a6] px-2 py-0.5 rounded border border-[#3c4043]">
                      Vehicle Image
                    </span>
                  </>
                ) : (
                  <div className="text-center text-[#e8eaed61]">
                    <FiImage className="mx-auto mb-2 w-8 h-8" />
                    <p className="text-sm text-[#9aa0a6]">Vehicle Image</p>
                    <p className="text-xs">Image not available</p>
                  </div>
                )}
              </div>

              <div className="bg-[#1b1c1e] p-2 h-52 flex flex-col items-center justify-center border border-[#3C4043] rounded overflow-hidden relative">
                {plateImgSrc ? (
                  <>
                    <img
                      src={plateImgSrc}
                      alt={`License Plate ${challan.licenseNo}`}
                      onClick={() => setZoomImage({ src: plateImgSrc, title: `${challan.id} — License Plate` })}
                      className="w-full h-full object-contain cursor-zoom-in"
                    />
                    <span className="absolute bottom-2 left-2 text-[11px] bg-black/80 text-[#9aa0a6] px-2 py-0.5 rounded border border-[#3c4043]">
                      License Plate
                    </span>
                  </>
                ) : (
                  <div className="text-center text-[#e8eaed61]">
                    <FiImage className="mx-auto mb-2 w-8 h-8" />
                    <p className="text-sm text-[#9aa0a6]">License Plate</p>
                    <p className="text-xs">Image not available</p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Action Controls (persisted to PostgreSQL + Redis invalidation) */}
          <div className="border-t border-[#3c4043] pt-4">
            {actionError && (
              <div className="mb-3 px-3 py-2 rounded border border-[#d93025]/40 bg-[#d93025]/10 text-[#f28b82] text-xs">
                {actionError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#9aa0a6]">
                Officer: <span className="text-[#e8eaed]">{challan.officerName || 'Traffic Control Desk'}</span>
              </div>

              {challan.status === 'pending' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value)}
                    disabled={submitting}
                    className="bg-[#292A2D] border border-[#3c4043] text-[#e8eaed] text-sm rounded px-3 py-1.5 outline-none focus:border-[#669DF6]"
                  >
                    {PAYMENT_MODES.map((mode) => (
                      <option key={mode} value={mode}>
                        {mode}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleStatusChange('received', { paymentMode })}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded text-sm font-medium bg-[#669DF6] text-[#131314] hover:bg-[#AECBFA] transition-colors disabled:bg-[#e8eaed61] disabled:cursor-not-allowed"
                  >
                    <FiCheckCircle size={15} />
                    <span>{submitting ? 'Processing...' : `Mark Paid (₹${challan.totalAmount.toLocaleString('en-IN')})`}</span>
                  </button>

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setShowRejectInput((prev) => !prev)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium bg-[#292A2D] border border-[#3c4043] text-[#f28b82] hover:bg-[#3c4043] transition-colors disabled:text-[#e8eaed61] disabled:cursor-not-allowed"
                  >
                    <FiXCircle size={15} />
                    <span>Reject</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleStatusChange('pending')}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded text-sm font-medium bg-[#292A2D] border border-[#3c4043] text-[#669DF6] hover:text-[#AECBFA] hover:bg-[#3c4043] transition-colors disabled:text-[#e8eaed61] disabled:cursor-not-allowed"
                >
                  <FiRotateCcw size={14} />
                  <span>{submitting ? 'Updating...' : 'Reopen as Pending'}</span>
                </button>
              )}
            </div>

            {showRejectInput && challan.status === 'pending' && (
              <div className="mt-3 flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="Enter rejection / contest reason..."
                  className="flex-1 px-3 py-1.5 bg-[#1b1c1e] border border-[#3c4043] focus:border-[#669DF6] text-[#e8eaed] placeholder:text-[#9aa0a6] text-sm rounded outline-none"
                />
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    handleStatusChange('rejected', {
                      rejectionReason: rejectionReason.trim() || 'Contested / Rejected by authority',
                    })
                  }
                  className="px-4 py-1.5 rounded text-sm font-medium bg-[#d93025] text-white hover:bg-[#f28b82] hover:text-[#131314] transition-colors disabled:bg-[#e8eaed61]"
                >
                  Confirm Reject
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Lightbox Image Zoom */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-[150] bg-black/90 flex items-center justify-center p-6"
          onClick={() => setZoomImage(null)}
        >
          <div className="max-w-4xl w-full bg-[#131314] border border-[#3c4043] rounded-lg overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#3c4043]">
              <span className="text-sm font-mono text-[#e8eaed]">{zoomImage.title}</span>
              <button
                type="button"
                onClick={() => setZoomImage(null)}
                className="text-[#9aa0a6] hover:text-[#e8eaed]"
              >
                <FiX size={20} />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center bg-black max-h-[80vh]">
              <img src={zoomImage.src} alt={zoomImage.title} className="max-h-[75vh] object-contain" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
