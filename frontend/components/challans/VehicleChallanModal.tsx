'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  FiX,
  FiDownload,
  FiAlertTriangle,
  FiCheckCircle,
  FiXCircle,
  FiImage,
  FiRefreshCw,
} from 'react-icons/fi';
import {
  getImageUrl,
  getVehicleChallanProfile,
  updateChallanStatus,
  type Challan,
  type ChallanStatus,
  type VehicleChallanProfile,
} from '@/lib/api';
import {
  formatChallanDate,
  formatChallanDateTime,
  getStatusLabel,
} from './ChallanDetailModal';

type VehicleChallanModalProps = {
  licenseNo: string;
  onClose: () => void;
  onChallanMutated: () => void;
  onSelectChallan?: (challan: Challan) => void;
};

export function VehicleChallanModal({
  licenseNo,
  onClose,
  onChallanMutated,
  onSelectChallan,
}: VehicleChallanModalProps) {
  const [profile, setProfile] = useState<VehicleChallanProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | ChallanStatus>('all');
  const [violationFilter, setViolationFilter] = useState<string>('all');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<{ src: string; title: string } | null>(null);

  const loadProfile = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await getVehicleChallanProfile(licenseNo);
      setProfile(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load vehicle challan details');
    } finally {
      setLoading(false);
    }
  }, [licenseNo]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleSaveAsPNG = useCallback(async () => {
    try {
      const element = document.getElementById('vehicle-challan-history-content');
      if (!element) return;

      const { toPng } = await import('html-to-image');
      const dataUrl = await toPng(element, {
        backgroundColor: '#131314',
        pixelRatio: 2,
      });

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `vehicle-challans-${licenseNo}-${Date.now()}.png`;
      link.click();
    } catch (err) {
      console.error('Error exporting vehicle challan history PNG:', err);
    }
  }, [licenseNo]);

  const handleQuickAction = async (challan: Challan, nextStatus: ChallanStatus) => {
    try {
      setUpdatingId(challan.id);
      await updateChallanStatus(challan.id, {
        status: nextStatus,
        paymentMode: nextStatus === 'received' ? 'UPI' : undefined,
        rejectionReason: nextStatus === 'rejected' ? 'Rejected from vehicle history view' : undefined,
      });
      await loadProfile();
      onChallanMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update challan');
    } finally {
      setUpdatingId(null);
    }
  };

  const filteredChallans =
    profile?.challans.filter((ch) => {
      if (statusFilter !== 'all' && ch.status !== statusFilter) return false;
      if (violationFilter !== 'all' && ch.violationType !== violationFilter) return false;
      return true;
    }) ?? [];

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-[1px] flex items-center justify-center z-[120] p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#131314] border border-[#3c4043] shadow-2xl rounded-lg max-w-6xl w-full max-h-[92vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Sticky Header */}
        <div className="bg-[#131314] border-b border-[#3c4043] px-6 py-3 flex justify-between items-center shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-xl font-medium text-[#e8eaed]">Vehicle Challan Profile</h2>
            <span className="text-base font-mono py-1 px-3 rounded-md bg-black border border-[#3c4043] text-[#669DF6]">
              {licenseNo}
            </span>
            {profile?.vehicle.vehicleType && (
              <span className="text-xs px-2.5 py-1 rounded bg-[#292A2D] border border-[#3c4043] text-[#9aa0a6]">
                {profile.vehicle.vehicleType}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadProfile}
              disabled={loading}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-sm font-medium text-[#669DF6] hover:text-[#AECBFA] hover:bg-[#202124] transition-colors disabled:text-[#e8eaed61]"
              title="Refresh vehicle records"
            >
              <FiRefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleSaveAsPNG}
              disabled={loading || !profile}
              className="text-[#9aa0a6] hover:text-[#e8eaed] p-2 rounded hover:bg-[#202124] transition-colors disabled:text-[#e8eaed61]"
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

        {/* Body */}
        <div id="vehicle-challan-history-content" className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center">
              <div className="w-9 h-9 border-4 border-[#3c4043] border-t-[#669DF6] rounded-full animate-spin mb-3" />
              <p className="text-sm font-mono text-[#9aa0a6]">Loading vehicle RC & challan history...</p>
            </div>
          ) : error ? (
            <div className="px-4 py-3 rounded border border-[#d93025]/40 bg-[#d93025]/10 text-[#f28b82] text-sm">
              {error}
            </div>
          ) : profile ? (
            <>
              {/* 1. Detailed Vehicle RC Info */}
              <div>
                <p className="text-xs font-semibold text-[#9aa0a6] mb-2 uppercase tracking-wider">
                  Detailed Vehicle & Registration Information
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2">
                  <table className="border-collapse w-full border border-[#3C4043] text-sm">
                    <tbody>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2 w-40">License No.</td>
                        <td className="border border-[#3C4043] text-[#669DF6] font-mono font-medium px-3 py-2">
                          {profile.vehicle.licenseNo}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Owner Name</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                          {profile.vehicle.ownerName || <span className="text-[#e8eaed61]">N/A</span>}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Vehicle Type</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                          {profile.vehicle.vehicleType || <span className="text-[#e8eaed61]">N/A</span>}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Make & Model</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                          {profile.vehicle.make || profile.vehicle.model ? (
                            `${profile.vehicle.make ?? ''} ${profile.vehicle.model ?? ''}`.trim()
                          ) : (
                            <span className="text-[#e8eaed61]">N/A</span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Year / Color</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                          {profile.vehicle.year || profile.vehicle.color ? (
                            `${profile.vehicle.year ?? '-'} • ${profile.vehicle.color ?? '-'}`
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
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2 w-40">Fuel Type</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                          {profile.vehicle.fuelType || <span className="text-[#e8eaed61]">N/A</span>}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Chassis No.</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] font-mono px-3 py-2">
                          {profile.vehicle.chassisNumber || <span className="text-[#e8eaed61]">N/A</span>}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Engine No.</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] font-mono px-3 py-2">
                          {profile.vehicle.engineNumber || <span className="text-[#e8eaed61]">N/A</span>}
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">RC Status</td>
                        <td className="border border-[#3C4043] px-3 py-2">
                          <span
                            className={
                              profile.vehicle.rcStatus === 'Suspended'
                                ? 'text-[#f28b82] font-semibold'
                                : profile.vehicle.rcStatus === 'Active'
                                ? 'text-[#81c995] font-semibold'
                                : 'text-[#9aa0a6]'
                            }
                          >
                            {profile.vehicle.rcStatus || 'Unknown'}
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td className="border border-[#3C4043] text-[#9aa0a6] px-3 py-2">Registered At</td>
                        <td className="border border-[#3C4043] text-[#e8eaed] px-3 py-2">
                          {formatChallanDate(profile.vehicle.registeredAt)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 2. Summary Metrics Ribbon */}
              <div>
                <p className="text-xs font-semibold text-[#9aa0a6] mb-2 uppercase tracking-wider">
                  Challan Record Summary
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 border border-[#3c4043] rounded overflow-hidden">
                  <div className="p-3 bg-[#1b1c1e] border-b lg:border-b-0 border-r border-[#3c4043]">
                    <p className="text-xs text-[#9aa0a6] uppercase">Total Challans</p>
                    <p className="text-2xl font-mono text-[#e8eaed] mt-1">
                      {profile.summary.totalChallans}
                    </p>
                    <p className="text-[11px] text-[#9aa0a6] mt-0.5">
                      {profile.summary.totalPenaltyPoints} penalty pts
                    </p>
                  </div>

                  <div className="p-3 bg-[#1b1c1e] border-b lg:border-b-0 border-r border-[#3c4043]">
                    <p className="text-xs text-[#9aa0a6] uppercase">Pending</p>
                    <p className="text-2xl font-mono text-[#fdd663] mt-1">
                      {profile.summary.pendingChallans}
                    </p>
                    <p className="text-[11px] text-[#9aa0a6] mt-0.5">
                      ₹{profile.summary.totalPendingAmount.toLocaleString('en-IN')} due
                    </p>
                  </div>

                  <div className="p-3 bg-[#1b1c1e] border-b lg:border-b-0 border-r border-[#3c4043]">
                    <p className="text-xs text-[#9aa0a6] uppercase">Paid</p>
                    <p className="text-2xl font-mono text-[#81c995] mt-1">
                      {profile.summary.paidChallans}
                    </p>
                    <p className="text-[11px] text-[#9aa0a6] mt-0.5">
                      ₹{profile.summary.totalPaidAmount.toLocaleString('en-IN')} paid
                    </p>
                  </div>

                  <div className="p-3 bg-[#1b1c1e] border-b sm:border-b-0 border-r border-[#3c4043]">
                    <p className="text-xs text-[#9aa0a6] uppercase">Rejected</p>
                    <p className="text-2xl font-mono text-[#9aa0a6] mt-1">
                      {profile.summary.rejectedChallans}
                    </p>
                    <p className="text-[11px] text-[#9aa0a6] mt-0.5">Dismissed</p>
                  </div>

                  <div className="p-3 bg-[#1b1c1e] border-r border-[#3c4043]">
                    <p className="text-xs text-[#9aa0a6] uppercase">Deadline Crossed</p>
                    <p className="text-2xl font-mono text-[#f28b82] mt-1">
                      {profile.summary.deadlineCrossCount}
                    </p>
                    <p className="text-[11px] text-[#f28b82]/90 mt-0.5">
                      +₹{profile.summary.totalExtraCharges.toLocaleString('en-IN')} extra
                    </p>
                  </div>

                  <div className="p-3 bg-[#1b1c1e]">
                    <p className="text-xs text-[#9aa0a6] uppercase">Total Amount</p>
                    <p className="text-2xl font-mono text-[#e8eaed] mt-1">
                      ₹{profile.summary.totalPayable.toLocaleString('en-IN')}
                    </p>
                    <p className="text-[11px] text-[#9aa0a6] mt-0.5">
                      Base ₹{profile.summary.totalBaseFine.toLocaleString('en-IN')}
                    </p>
                  </div>
                </div>
              </div>

              {/* 3. Separate Challan Type Counts */}
              <div>
                <p className="text-xs font-semibold text-[#9aa0a6] mb-2 uppercase tracking-wider">
                  Breakdown by Violation Type
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {profile.summary.byViolationType.map((item) => {
                    const isSelected = violationFilter === item.violationType;
                    return (
                      <button
                        key={item.violationType}
                        type="button"
                        onClick={() =>
                          setViolationFilter((prev) =>
                            prev === item.violationType ? 'all' : item.violationType
                          )
                        }
                        className={`text-left p-3.5 rounded border transition-colors ${
                          isSelected
                            ? 'bg-[#669DF6]/15 border-[#669DF6]'
                            : 'bg-[#1b1c1e] border-[#3c4043] hover:border-[#669DF6]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-[#e8eaed]">
                            {item.violationType}
                          </span>
                          <span className="text-lg font-mono font-bold text-[#669DF6]">
                            {item.count}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-xs text-[#9aa0a6]">
                          <span>
                            P: <strong className="text-[#fdd663]">{item.pendingCount}</strong> • Paid:{' '}
                            <strong className="text-[#81c995]">{item.paidCount}</strong> • Rej:{' '}
                            <strong>{item.rejectedCount}</strong>
                          </span>
                          <span className="font-mono text-[#e8eaed]">
                            ₹{item.totalAmount.toLocaleString('en-IN')}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 4. Detailed Challan History Logs with Captured Images */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                  <p className="text-xs font-semibold text-[#9aa0a6] uppercase tracking-wider">
                    Detailed Challan History ({filteredChallans.length} of {profile.challans.length})
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    {(['all', 'pending', 'received', 'rejected'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatusFilter(st)}
                        className={`px-3 py-1 rounded text-xs font-medium transition-colors ${
                          statusFilter === st
                            ? 'bg-[#669DF6] text-[#131314]'
                            : 'bg-[#292A2D] text-[#9aa0a6] hover:bg-[#3c4043]'
                        }`}
                      >
                        {st === 'all'
                          ? 'All'
                          : st === 'received'
                          ? 'Paid'
                          : st.charAt(0).toUpperCase() + st.slice(1)}
                      </button>
                    ))}
                    {violationFilter !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setViolationFilter('all')}
                        className="px-2.5 py-1 rounded text-xs font-medium bg-[#292A2D] text-[#669DF6] hover:text-[#AECBFA]"
                      >
                        Clear Type ({violationFilter})
                      </button>
                    )}
                  </div>
                </div>

                {filteredChallans.length === 0 ? (
                  <div className="p-8 border border-[#3c4043] rounded text-center text-sm text-[#9aa0a6]">
                    No challan records match the selected filters for this vehicle.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredChallans.map((ch) => {
                      const vehImg = ch.vehicleImagePath ? getImageUrl(ch.vehicleImagePath) : '';
                      const plateImg = ch.licensePlatePath ? getImageUrl(ch.licensePlatePath) : '';

                      return (
                        <div
                          key={ch.id}
                          className="border border-[#3c4043] rounded-md bg-[#1b1c1e] overflow-hidden"
                        >
                          {/* History Card Header */}
                          <div className="px-4 py-2.5 bg-[#292A2D] border-b border-[#3c4043] flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => onSelectChallan?.(ch)}
                                className="font-mono text-sm font-semibold text-[#669DF6] hover:text-[#AECBFA] hover:underline"
                              >
                                {ch.id}
                              </button>
                              <span className="text-xs font-mono text-[#9aa0a6]">
                                ({ch.challanNumber})
                              </span>
                              <span className="text-xs text-[#9aa0a6]">•</span>
                              <span className="text-xs text-[#e8eaed] font-medium">
                                {formatChallanDateTime(ch.dateTime)}
                              </span>
                              <span className="text-xs text-[#9aa0a6]">•</span>
                              <span className="text-xs text-[#9aa0a6]">{ch.location || 'N/A'}</span>
                              {ch.signalCode && (
                                <span className="text-xs font-mono text-[#669DF6] bg-[#131314] px-2 py-0.5 rounded border border-[#3c4043]">
                                  {ch.signalCode}
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-2">
                              {ch.deadlineCrossed && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-[#d93025]/15 text-[#f28b82] border border-[#d93025]/40">
                                  <FiAlertTriangle size={12} />
                                  Deadline Crossed{ch.daysOverdue > 0 ? ` (${ch.daysOverdue}d)` : ''}
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded text-xs font-semibold uppercase border ${
                                  ch.status === 'received'
                                    ? 'bg-[#188038]/20 border-[#81c995]/50 text-[#81c995]'
                                    : ch.status === 'rejected'
                                    ? 'bg-[#3c4043]/40 border-[#9aa0a6]/40 text-[#9aa0a6]'
                                    : 'bg-[#fbbc04]/15 border-[#fdd663]/40 text-[#fdd663]'
                                }`}
                              >
                                {getStatusLabel(ch.status)}
                              </span>
                            </div>
                          </div>

                          {/* History Card Content */}
                          <div className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                            {/* Left: Challan Metadata */}
                            <div className="lg:col-span-6 space-y-2 text-sm">
                              <div className="flex items-center justify-between">
                                <span className="text-[#9aa0a6]">Violation:</span>
                                <span className="font-semibold text-[#f28b82]">{ch.violationType}</span>
                              </div>
                              {ch.violationDescription && (
                                <div className="flex items-start justify-between gap-4">
                                  <span className="text-[#9aa0a6] shrink-0">Description:</span>
                                  <span className="text-[#e8eaed] text-right">{ch.violationDescription}</span>
                                </div>
                              )}
                              <div className="flex items-center justify-between">
                                <span className="text-[#9aa0a6]">Challan Amount:</span>
                                <span className="font-mono text-[#e8eaed] font-semibold">
                                  ₹{ch.totalAmount.toLocaleString('en-IN')}
                                  {ch.penaltyAmount > 0 && (
                                    <span className="ml-2 text-xs text-[#f28b82] font-normal">
                                      (₹{ch.fineAmount.toLocaleString('en-IN')} + ₹
                                      {ch.penaltyAmount.toLocaleString('en-IN')} late fee)
                                    </span>
                                  )}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-[#9aa0a6]">Deadline:</span>
                                <span
                                  className={`font-mono ${
                                    ch.deadlineCrossed ? 'text-[#f28b82]' : 'text-[#e8eaed]'
                                  }`}
                                >
                                  {formatChallanDate(ch.deadline)}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-[#9aa0a6]">Officer:</span>
                                <span className="text-[#e8eaed]">{ch.officerName || 'Traffic Control Desk'}</span>
                              </div>
                              {ch.status === 'received' && (
                                <div className="flex items-center justify-between">
                                  <span className="text-[#9aa0a6]">Paid On:</span>
                                  <span className="text-[#81c995]">
                                    {formatChallanDateTime(ch.paymentDate)} ({ch.paymentMode || 'Online'})
                                  </span>
                                </div>
                              )}
                              {ch.status === 'rejected' && ch.rejectionReason && (
                                <div className="flex items-start justify-between gap-4">
                                  <span className="text-[#9aa0a6] shrink-0">Reason:</span>
                                  <span className="text-[#9aa0a6] text-right">{ch.rejectionReason}</span>
                                </div>
                              )}

                              {ch.status === 'pending' && (
                                <div className="pt-2 flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={updatingId === ch.id}
                                    onClick={() => handleQuickAction(ch, 'received')}
                                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium bg-[#669DF6] text-[#131314] hover:bg-[#AECBFA] transition-colors disabled:bg-[#e8eaed61]"
                                  >
                                    <FiCheckCircle size={13} />
                                    <span>{updatingId === ch.id ? 'Updating...' : 'Mark Paid (UPI)'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={updatingId === ch.id}
                                    onClick={() => handleQuickAction(ch, 'rejected')}
                                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium bg-[#292A2D] border border-[#3c4043] text-[#f28b82] hover:bg-[#3c4043] transition-colors disabled:text-[#e8eaed61]"
                                  >
                                    <FiXCircle size={13} />
                                    <span>Reject</span>
                                  </button>
                                </div>
                              )}
                            </div>

                            {/* Right: Captured Images for this Challan */}
                            <div className="lg:col-span-6 grid grid-cols-2 gap-3">
                              <div className="bg-[#131314] border border-[#3c4043] rounded h-36 flex items-center justify-center relative overflow-hidden p-1">
                                {vehImg ? (
                                  <>
                                    <img
                                      src={vehImg}
                                      alt={`${ch.id} Vehicle`}
                                      onClick={() =>
                                        setZoomImage({ src: vehImg, title: `${ch.id} — Vehicle Image` })
                                      }
                                      className="w-full h-full object-contain cursor-zoom-in"
                                    />
                                    <span className="absolute bottom-1.5 left-1.5 text-[10px] bg-black/80 text-[#9aa0a6] px-1.5 py-0.5 rounded border border-[#3c4043]">
                                      Vehicle
                                    </span>
                                  </>
                                ) : (
                                  <div className="text-center text-[#e8eaed61] text-xs">
                                    <FiImage className="mx-auto mb-1 w-5 h-5" />
                                    No Vehicle Image
                                  </div>
                                )}
                              </div>

                              <div className="bg-[#131314] border border-[#3c4043] rounded h-36 flex items-center justify-center relative overflow-hidden p-1">
                                {plateImg ? (
                                  <>
                                    <img
                                      src={plateImg}
                                      alt={`${ch.id} Plate`}
                                      onClick={() =>
                                        setZoomImage({ src: plateImg, title: `${ch.id} — License Plate` })
                                      }
                                      className="w-full h-full object-contain cursor-zoom-in"
                                    />
                                    <span className="absolute bottom-1.5 left-1.5 text-[10px] bg-black/80 text-[#9aa0a6] px-1.5 py-0.5 rounded border border-[#3c4043]">
                                      Plate
                                    </span>
                                  </>
                                ) : (
                                  <div className="text-center text-[#e8eaed61] text-xs">
                                    <FiImage className="mx-auto mb-1 w-5 h-5" />
                                    No Plate Image
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>

      {/* Lightbox Image Zoom */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-[150] bg-black/90 flex items-center justify-center p-6"
          onClick={() => setZoomImage(null)}
        >
          <div
            className="max-w-4xl w-full bg-[#131314] border border-[#3c4043] rounded-lg overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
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
