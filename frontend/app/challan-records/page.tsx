'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  FiFilter,
  FiSearch,
  FiPlus,
  FiEye,
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiXCircle,
} from 'react-icons/fi';
import { IoMdRefresh } from 'react-icons/io';
import {
  MdReceipt,
  MdPendingActions,
  MdCheckCircleOutline,
  MdOutlineCancel,
  MdWarningAmber,
} from 'react-icons/md';
import {
  getChallans,
  getChallanStats,
  type Challan,
  type ChallanStats,
} from '@/lib/api';
import LocationBar from '@/components/LocationBar';
import { useLocationFilter } from '@/context/LocationFilterContext';
import { MAP_SIGNALS } from '@/map/MapData';
import { ChartDurationPicker } from '@/components/analytics/ChartDurationPicker';
import { CustomDurationModal } from '@/components/analytics/CustomDurationModal';
import { VehicleTypeFilter } from '@/components/logs/VehicleTypeFilter';
import { useDurationFilter } from '@/hooks/useDurationFilter';
import type { LogVehicleTypeFilter } from '@/lib/logFilters';
import {
  ChallanStatusFilter,
  type ChallanStatusFilterValue,
} from '@/components/challans/ChallanStatusFilter';
import {
  ChallanDetailModal,
  formatChallanDate,
  formatChallanDateTime,
  getStatusLabel,
} from '@/components/challans/ChallanDetailModal';
import { VehicleChallanModal } from '@/components/challans/VehicleChallanModal';
import { IssueChallanModal } from '@/components/challans/IssueChallanModal';
import SurveillanceLiveSummary from '@/components/SurveillanceLiveSummary';
import { useSurveillanceRealtime } from '@/hooks/useSurveillanceRealtime';

type SelectedVehicleType = Exclude<LogVehicleTypeFilter, 'All'>;

const DynamicMap = dynamic(() => import('@/components/RealMap'), {
  ssr: false,
  loading: () => (
    <div className="flex-1 flex items-center justify-center bg-[#0a0a0a] text-[#669DF6] font-mono animate-pulse">
      Initializing Satellite Uplink...
    </div>
  ),
});

export default function ChallanRecords() {
  const { isMapOpen, setIsMapOpen, pathSegments, handleMapPinClick } = useLocationFilter();

  const [challans, setChallans] = useState<Challan[]>([]);
  const [stats, setStats] = useState<ChallanStats>({
    total: 0,
    pending: 0,
    received: 0,
    rejected: 0,
    overdue: 0,
    totalFines: 0,
    totalPenalties: 0,
    collectedFines: 0,
    pendingFines: 0,
  });

  // Modals
  const [selectedChallan, setSelectedChallan] = useState<Challan | null>(null);
  const [vehicleProfilePlate, setVehicleProfilePlate] = useState<string | null>(null);
  const [isIssueModalOpen, setIsIssueModalOpen] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState<ChallanStatusFilterValue>('all');
  const [vehicleTypeFilter, setVehicleTypeFilter] = useState<SelectedVehicleType[]>([]);
  const [violationFilters, setViolationFilters] = useState({
    speeding: false,
    helmetless: false,
    redLight: false,
    tripling: false,
  });
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Loading & Pagination
  const [initialLoading, setInitialLoading] = useState(true);
  const [tableLoading, setTableLoading] = useState(false);
  const [sectionRefreshing, setSectionRefreshing] = useState(false);
  const [contentRefreshKey, setContentRefreshKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const hasInitiallyLoaded = useRef(false);
  const PAGE_SIZE = 50;

  const {
    selectedDuration,
    dateRange,
    isDefaultDuration,
    handleDurationSelect,
    isCustomModalOpen,
    customStart,
    customEnd,
    setCustomStart,
    setCustomEnd,
    handleCustomApply,
    closeCustomModal,
    resetDuration,
  } = useDurationFilter('all time');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // LocationBar integration: 4th segment is signalCode, 2nd/3rd is city/area
  const locationSignalCode = pathSegments.length >= 4 ? pathSegments[3] : undefined;
  const locationAreaOrCity =
    pathSegments.length === 3
      ? pathSegments[2]
      : pathSegments.length === 2
      ? pathSegments[1]
      : undefined;

  useEffect(() => {
    setPage(1);
  }, [
    statusFilter,
    violationFilters.speeding,
    violationFilters.helmetless,
    violationFilters.redLight,
    violationFilters.tripling,
    debouncedSearch,
    vehicleTypeFilter.join(','),
    selectedDuration,
    dateRange.from,
    dateRange.to,
    locationSignalCode,
    locationAreaOrCity,
  ]);

  const fetchChallanData = useCallback(
    async (loadMode: 'initial' | 'table' | 'section' | 'realtime') => {
      if (loadMode === 'section') {
        setSectionRefreshing(true);
      } else if (loadMode === 'table') {
        setTableLoading(true);
      }

      try {
        setError(null);
        const filterParams: Record<string, unknown> = {};

        if (statusFilter !== 'all') filterParams.status = statusFilter;
        if (violationFilters.speeding) filterParams.speeding = true;
        if (violationFilters.helmetless) filterParams.helmetless = true;
        if (violationFilters.redLight) filterParams.redLight = true;
        if (violationFilters.tripling) filterParams.tripling = true;
        if (debouncedSearch) filterParams.search = debouncedSearch;
        if (vehicleTypeFilter.length > 0) filterParams.vehicleType = vehicleTypeFilter.join(',');
        if (dateRange.from) filterParams.from = dateRange.from;
        if (dateRange.to) filterParams.to = dateRange.to;
        if (locationSignalCode) filterParams.signalCode = locationSignalCode;
        else if (locationAreaOrCity) filterParams.location = locationAreaOrCity;

        const [challansResponse, statsResponse] = await Promise.all([
          getChallans({
            page,
            limit: PAGE_SIZE,
            ...(filterParams as Parameters<typeof getChallans>[0]),
          }),
          getChallanStats(filterParams as Parameters<typeof getChallanStats>[0]),
        ]);

        setChallans(challansResponse.data || []);
        setTotal(challansResponse.total || 0);
        setStats(statsResponse);
        hasInitiallyLoaded.current = true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to fetch challan records');
        console.error('Error fetching challans:', err);
      } finally {
        setInitialLoading(false);
        setTableLoading(false);
        setSectionRefreshing(false);
        if (loadMode === 'section') {
          setContentRefreshKey((key) => key + 1);
        }
      }
    },
    [
      page,
      statusFilter,
      violationFilters.speeding,
      violationFilters.helmetless,
      violationFilters.redLight,
      violationFilters.tripling,
      debouncedSearch,
      vehicleTypeFilter,
      dateRange.from,
      dateRange.to,
      locationSignalCode,
      locationAreaOrCity,
    ]
  );

  useEffect(() => {
    const loadMode = hasInitiallyLoaded.current ? 'table' : 'initial';
    fetchChallanData(loadMode);
  }, [fetchChallanData]);

  const handleRefresh = () => {
    fetchChallanData('section');
  };

  const handleSurveillanceUpdate = useCallback(() => {
    if (hasInitiallyLoaded.current) void fetchChallanData('realtime');
  }, [fetchChallanData]);

  const { lanes: surveillanceLanes, connected: surveillanceConnected } =
    useSurveillanceRealtime(handleSurveillanceUpdate);

  const toggleViolationFilter = (key: keyof typeof violationFilters) => {
    setViolationFilters((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleVehicleTypeToggle = (value: SelectedVehicleType) => {
    setVehicleTypeFilter((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]
    );
  };

  const handleVehicleTypeClear = () => {
    setVehicleTypeFilter([]);
  };

  const violationFilterCount = Object.values(violationFilters).filter(Boolean).length;
  const intervalFilterCount = isDefaultDuration ? 0 : 1;
  const vehicleTypeFilterCount = vehicleTypeFilter.length;
  const statusFilterCount = statusFilter !== 'all' ? 1 : 0;
  const activeFilterCount =
    violationFilterCount + intervalFilterCount + vehicleTypeFilterCount + statusFilterCount;

  const clearAllFilters = () => {
    setViolationFilters({
      speeding: false,
      helmetless: false,
      redLight: false,
      tripling: false,
    });
    setVehicleTypeFilter([]);
    setStatusFilter('all');
    setSearchInput('');
    resetDuration();
    setPage(1);
  };

  const sectionBusy = initialLoading || sectionRefreshing;

  return (
    <div className="max-w-full bg-[#131314] min-h-full">
      <CustomDurationModal
        isOpen={isCustomModalOpen}
        customStart={customStart}
        customEnd={customEnd}
        onCustomStartChange={setCustomStart}
        onCustomEndChange={setCustomEnd}
        onClose={closeCustomModal}
        onApply={handleCustomApply}
      />

      {/* Header Bar (matching Logs page) */}
      <div className="w-full flex items-center justify-between h-13 mb-0 border-b border-[#3c4043] bg-[#131314] p-1 shadow-xl relative z-[100]">
        <div className="flex items-center min-w-170 flex-1">
          <div>
            <p className="text-[#ffffff] font-mono text-xl ml-4">Challan Records</p>
          </div>

          <div className="flex items-center gap-1 ml-0 pl-4">
            <button
              type="button"
              onClick={() => setIsIssueModalOpen(true)}
              className="group flex items-center gap-1 px-3 py-1 justify-center rounded-sm transition-all cursor-pointer hover:bg-[#202124] font-medium text-[#669DF6] group-hover:text-[#AECBFA] hover:text-[#AECBFA]"
            >
              <FiPlus className="h-4 w-4 text-[#669DF6] group-hover:text-[#AECBFA]" />
              <span>Issue Challan</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={sectionRefreshing}
          className="group flex items-center gap-1 px-2.5 py-1 mr-3 justify-center hover:bg-[#202124] rounded-sm transition-all font-medium text-[#669DF6] hover:text-[#AECBFA] disabled:text-[#e8eaed61] disabled:cursor-not-allowed"
        >
          <IoMdRefresh
            className={`h-5 w-5 text-[#669DF6] group-hover:text-[#AECBFA] ${
              sectionRefreshing ? 'animate-spin' : ''
            }`}
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Map Modal */}
      {isMapOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="bg-[#131314] w-[95vw] h-[94vh] border-2 border-[#3c4043] rounded-2xl flex flex-col shadow-2xl overflow-hidden relative">
            <div className="h-12 border-b border-[#3c4043] bg-black flex items-center justify-between px-5 z-10 shrink-0">
              <h2 className="text-[#669DF6] font-mono text-lg flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse" />
                Global Signal Radar
              </h2>
              <button
                type="button"
                onClick={() => setIsMapOpen(false)}
                className="text-[#9aa0a6] hover:text-white transition-colors font-bold text-xl"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 relative z-0">
              <DynamicMap
                signals={MAP_SIGNALS}
                pathSegments={pathSegments}
                onPinClick={handleMapPinClick}
              />
            </div>
          </div>
        </div>
      )}

      <div key={contentRefreshKey} className="relative min-h-[360px]">
        {sectionBusy && (
          <div className="absolute inset-0 z-[90] flex flex-col items-center justify-center bg-[#131314]/90 backdrop-blur-[1px]">
            <div className="w-10 h-10 border-4 border-[#3c4043] border-t-[#669DF6] rounded-full animate-spin mb-3" />
            <p className="text-[#9aa0a6] font-mono text-sm">
              {initialLoading ? 'Loading challan records...' : 'Refreshing challan records...'}
            </p>
          </div>
        )}

        <div className={sectionBusy ? 'pointer-events-none select-none' : undefined}>
          <LocationBar />
          <div className="px-4 pt-4">
            <SurveillanceLiveSummary lanes={surveillanceLanes} connected={surveillanceConnected} />
            <p className="mt-2 text-xs text-[#9aa0a6]">
              Camera detections update live here. Challans still require a verified vehicle plate and violation record.
            </p>
          </div>

          {/* Compact Live KPI Ribbon */}
          <div className="grid grid-cols-2 md:grid-cols-5 border-b border-[#3c4043] bg-[#131314]">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-4 py-3 border-b md:border-b-0 border-r border-[#3c4043] text-left hover:bg-[#202124] transition-colors group ${
                statusFilter === 'all' ? 'bg-[#202124]/60' : ''
              }`}
            >
              <div className="flex items-center gap-2 text-[#9aa0a6] group-hover:text-[#669DF6] text-xs uppercase tracking-wide">
                <MdReceipt className="w-4 h-4" />
                <span>Total Challans</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-mono text-[#e8eaed]">{stats.total}</span>
                <span className="text-xs font-mono text-[#9aa0a6]">
                  ₹{(stats.totalFines + stats.totalPenalties).toLocaleString('en-IN')}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))}
              className={`px-4 py-3 border-b md:border-b-0 border-r border-[#3c4043] text-left hover:bg-[#202124] transition-colors group ${
                statusFilter === 'pending' ? 'bg-[#202124]' : ''
              }`}
            >
              <div className="flex items-center gap-2 text-[#9aa0a6] group-hover:text-[#fdd663] text-xs uppercase tracking-wide">
                <MdPendingActions className="w-4 h-4 text-[#fdd663]" />
                <span>Pending</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-mono text-[#fdd663]">{stats.pending}</span>
                <span className="text-xs font-mono text-[#9aa0a6]">
                  ₹{stats.pendingFines.toLocaleString('en-IN')} due
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((prev) => (prev === 'received' ? 'all' : 'received'))}
              className={`px-4 py-3 border-b md:border-b-0 border-r border-[#3c4043] text-left hover:bg-[#202124] transition-colors group ${
                statusFilter === 'received' ? 'bg-[#202124]' : ''
              }`}
            >
              <div className="flex items-center gap-2 text-[#9aa0a6] group-hover:text-[#81c995] text-xs uppercase tracking-wide">
                <MdCheckCircleOutline className="w-4 h-4 text-[#81c995]" />
                <span>Paid</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-mono text-[#81c995]">{stats.received}</span>
                <span className="text-xs font-mono text-[#9aa0a6]">
                  ₹{stats.collectedFines.toLocaleString('en-IN')} collected
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((prev) => (prev === 'rejected' ? 'all' : 'rejected'))}
              className={`px-4 py-3 border-b md:border-b-0 border-r border-[#3c4043] text-left hover:bg-[#202124] transition-colors group ${
                statusFilter === 'rejected' ? 'bg-[#202124]' : ''
              }`}
            >
              <div className="flex items-center gap-2 text-[#9aa0a6] group-hover:text-[#e8eaed] text-xs uppercase tracking-wide">
                <MdOutlineCancel className="w-4 h-4" />
                <span>Rejected</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-mono text-[#9aa0a6]">{stats.rejected}</span>
                <span className="text-xs font-mono text-[#e8eaed61]">Dismissed</span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter((prev) => (prev === 'overdue' ? 'all' : 'overdue'))}
              className={`col-span-2 md:col-span-1 px-4 py-3 text-left hover:bg-[#202124] transition-colors group ${
                statusFilter === 'overdue' ? 'bg-[#202124]' : ''
              }`}
            >
              <div className="flex items-center gap-2 text-[#9aa0a6] group-hover:text-[#f28b82] text-xs uppercase tracking-wide">
                <MdWarningAmber className="w-4 h-4 text-[#f28b82]" />
                <span>Deadline Crossed</span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="text-2xl font-mono text-[#f28b82]">{stats.overdue}</span>
                <span className="text-xs font-mono text-[#f28b82]/90">
                  +₹{stats.totalPenalties.toLocaleString('en-IN')} late
                </span>
              </div>
            </button>
          </div>

          <div className="py-5 px-4 bg-[#131314] relative">
            {error && !sectionBusy && (
              <div className="mb-4 px-4 py-3 rounded-md border border-[#d93025]/40 bg-[#d93025]/10 text-[#f28b82] text-sm">
                {error}
              </div>
            )}

            {/* Filters & Search Bar (Logs UI pattern) */}
            <div className="mb-4 p-0 bg-[#131314]">
              <div className="flex flex-col md:flex-row gap-4 items-start md:items-center justify-between">
                <div className="flex flex-wrap gap-2 items-center">
                  <ChartDurationPicker
                    variant="logs"
                    isActive={!isDefaultDuration}
                    selectedDuration={selectedDuration}
                    onSelect={handleDurationSelect}
                    disabled={sectionBusy}
                  />

                  <VehicleTypeFilter
                    selected={vehicleTypeFilter}
                    onToggle={handleVehicleTypeToggle}
                    onClear={handleVehicleTypeClear}
                  />

                  <ChallanStatusFilter value={statusFilter} onChange={setStatusFilter} />

                  <button
                    type="button"
                    onClick={() => toggleViolationFilter('speeding')}
                    className={`px-4 py-2 text-sm font-medium transition-colors rounded ${
                      violationFilters.speeding
                        ? 'bg-[#669DF6] text-[#131314]'
                        : 'bg-[#292A2D] text-[#9aa0a6] hover:bg-[#3c4043] hover:text-[#e8eaed]'
                    }`}
                  >
                    <FiFilter className="inline mr-2" />
                    Over Speeding
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleViolationFilter('helmetless')}
                    className={`px-4 py-2 text-sm font-medium transition-colors rounded ${
                      violationFilters.helmetless
                        ? 'bg-[#669DF6] text-[#131314]'
                        : 'bg-[#292A2D] text-[#9aa0a6] hover:bg-[#3c4043] hover:text-[#e8eaed]'
                    }`}
                  >
                    <FiFilter className="inline mr-2" />
                    Helmet-less
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleViolationFilter('redLight')}
                    className={`px-4 py-2 text-sm font-medium transition-colors rounded ${
                      violationFilters.redLight
                        ? 'bg-[#669DF6] text-[#131314]'
                        : 'bg-[#292A2D] text-[#9aa0a6] hover:bg-[#3c4043] hover:text-[#e8eaed]'
                    }`}
                  >
                    <FiFilter className="inline mr-2" />
                    Red Light
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleViolationFilter('tripling')}
                    className={`px-4 py-2 text-sm font-medium transition-colors rounded ${
                      violationFilters.tripling
                        ? 'bg-[#669DF6] text-[#131314]'
                        : 'bg-[#292A2D] text-[#9aa0a6] hover:bg-[#3c4043] hover:text-[#e8eaed]'
                    }`}
                  >
                    <FiFilter className="inline mr-2" />
                    Tripling
                  </button>

                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="px-4 py-2 text-sm font-medium bg-[#292A2D] text-[#669DF6] hover:bg-[#3c4043] hover:text-[#AECBFA] transition-colors rounded"
                    >
                      Clear All ({activeFilterCount})
                    </button>
                  )}
                </div>

                <div className="relative w-full md:w-96 border border-[#3C4043] rounded-md transition-colors focus-within:border-[#669DF6]">
                  <FiSearch className="absolute left-3 top-1/2 transform -translate-y-1/2 text-[#9aa0a6]" />
                  <input
                    type="text"
                    placeholder="Search ID, License No., Location, Signal..."
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    className="w-full pl-10 pr-4 py-2 outline-none text-sm bg-transparent text-[#e8eaed] placeholder:text-[#9aa0a6]"
                  />
                </div>
              </div>
            </div>

            <div className="mb-4 text-sm text-[#9aa0a6]">
              Showing {challans.length} of {total} challan logs
            </div>

            {/* Challan Logs Table (matching Logs UI) */}
            <div className="gcloud-card overflow-hidden relative !bg-[#131314] !border-[#3c4043]">
              {tableLoading && !sectionBusy && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#131314]/75 backdrop-blur-[1px]">
                  <div className="w-8 h-8 border-4 border-[#3c4043] border-t-[#669DF6] rounded-full animate-spin" />
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full gcloud-table">
                  <thead className="bg-[#292A2D] border-b border-[#5f6368]">
                    <tr>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Date &amp; Time
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        License No.
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Location
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Signal Code
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Vehicle Type
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Violation Type
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Challan Amount
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Challan Status
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Deadline
                      </th>
                      <th className="px-4 py-2.5 text-left text-sm font-medium text-[#e8eaed] whitespace-nowrap">
                        Details
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-[#3c4043]">
                    {!tableLoading && challans.length === 0 && !sectionBusy && (
                      <tr>
                        <td colSpan={10} className="px-4 py-10 text-center text-sm text-[#9aa0a6]">
                          No challan logs found matching your filters.
                        </td>
                      </tr>
                    )}

                    {challans.map((challan) => (
                      <tr
                        key={challan.id}
                        onClick={() => setSelectedChallan(challan)}
                        className="bg-[#131314] hover:bg-[#2A2B2E] cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-3 text-sm text-[#9aa0a6] whitespace-nowrap">
                          {formatChallanDateTime(challan.dateTime)}
                        </td>

                        <td className="px-4 py-3 text-sm whitespace-nowrap">
                          <span className="font-mono font-medium text-[#669DF6] hover:text-[#AECBFA]">
                            {challan.licenseNo}
                          </span>
                        </td>

                        <td className="px-4 py-3 text-sm text-[#9aa0a6] whitespace-nowrap">
                          {challan.location || <span className="text-[#e8eaed61]">N/A</span>}
                        </td>

                        <td className="px-4 py-3 text-sm font-mono whitespace-nowrap">
                          {challan.signalCode ? (
                            <span className="text-[#669DF6]">{challan.signalCode}</span>
                          ) : (
                            <span className="text-[#e8eaed61]">-</span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-sm text-[#9aa0a6] whitespace-nowrap">
                          {challan.vehicleType || <span className="text-[#e8eaed61]">N/A</span>}
                        </td>

                        <td className="px-4 py-3 text-sm whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-[#f28b82] font-medium">
                            <FiAlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>{challan.violationType}</span>
                          </span>
                        </td>

                        <td className="px-4 py-3 text-sm whitespace-nowrap">
                          <div className="flex flex-col">
                            <span className="font-mono font-semibold text-[#e8eaed]">
                              ₹{challan.totalAmount.toLocaleString('en-IN')}
                            </span>
                            {challan.penaltyAmount > 0 && (
                              <span className="text-[11px] font-mono text-[#f28b82]">
                                +₹{challan.penaltyAmount.toLocaleString('en-IN')} late fee
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3 text-sm whitespace-nowrap">
                          {challan.status === 'received' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-medium bg-[#188038]/20 text-[#81c995] border border-[#81c995]/40">
                              <FiCheckCircle className="w-3.5 h-3.5" />
                              {getStatusLabel(challan.status)}
                            </span>
                          ) : challan.status === 'rejected' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-medium bg-[#3c4043]/40 text-[#9aa0a6] border border-[#9aa0a6]/30">
                              <FiXCircle className="w-3.5 h-3.5" />
                              {getStatusLabel(challan.status)}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-xs font-medium bg-[#fbbc04]/15 text-[#fdd663] border border-[#fdd663]/40">
                              <FiClock className="w-3.5 h-3.5" />
                              {getStatusLabel(challan.status)}
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-sm whitespace-nowrap">
                          <div className="flex flex-col">
                            <span
                              className={`font-mono ${
                                challan.deadlineCrossed ? 'text-[#f28b82] font-medium' : 'text-[#9aa0a6]'
                              }`}
                            >
                              {formatChallanDate(challan.deadline)}
                            </span>
                            {challan.deadlineCrossed && challan.status === 'pending' && (
                              <span className="text-[11px] text-[#f28b82]">
                                Crossed ({challan.daysOverdue}d)
                              </span>
                            )}
                          </div>
                        </td>

                        <td
                          className="px-4 py-3 text-sm whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => setVehicleProfilePlate(challan.licenseNo)}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-xs font-medium bg-[#202124] border border-[#3c4043] text-[#669DF6] hover:text-[#AECBFA] hover:border-[#669DF6] transition-colors cursor-pointer"
                            title={`View full challan history for ${challan.licenseNo}`}
                          >
                            <FiEye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination (matching Logs UI) */}
              <div className="flex items-center justify-between py-2.5 px-4 border-t border-[#3c4043] bg-[#131314]">
                <div className="text-sm text-[#9aa0a6]">
                  Showing {total > 0 ? (page - 1) * PAGE_SIZE + 1 : 0}-
                  {Math.min(page * PAGE_SIZE, total)} of {total} challan logs
                </div>

                <div className="flex gap-2 items-center">
                  <button
                    type="button"
                    onClick={() => setPage((prev) => Math.max(prev - 1, 1))}
                    disabled={page === 1}
                    className="px-2.5 py-1.5 text-[#669DF6] hover:text-[#AECBFA] rounded-md disabled:text-[#e8eaed61] disabled:cursor-not-allowed hover:bg-[#202124] transition-colors font-medium text-sm"
                  >
                    ← Previous
                  </button>
                  <span className="px-2 py-1 text-[#e8eaed] font-medium text-sm">
                    Page {page}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPage((prev) => prev + 1)}
                    disabled={page * PAGE_SIZE >= total}
                    className="px-2.5 py-1.5 text-[#669DF6] hover:text-[#AECBFA] rounded-md disabled:text-[#e8eaed61] disabled:cursor-not-allowed hover:bg-[#202124] transition-colors font-medium text-sm"
                  >
                    Next →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 1. Row Click -> Challan Details Popup */}
      {selectedChallan && (
        <ChallanDetailModal
          challan={selectedChallan}
          onClose={() => setSelectedChallan(null)}
          onUpdated={(updated) => {
            setSelectedChallan(updated);
            fetchChallanData('table');
          }}
          onOpenVehicleDetails={(licenseNo) => {
            setSelectedChallan(null);
            setVehicleProfilePlate(licenseNo);
          }}
        />
      )}

      {/* 2. Details View Button -> Detailed Vehicle Info & Full Challan History Modal */}
      {vehicleProfilePlate && (
        <VehicleChallanModal
          licenseNo={vehicleProfilePlate}
          onClose={() => setVehicleProfilePlate(null)}
          onChallanMutated={() => fetchChallanData('table')}
          onSelectChallan={(challan) => {
            setVehicleProfilePlate(null);
            setSelectedChallan(challan);
          }}
        />
      )}

      {/* 3. Issue New Challan Modal */}
      {isIssueModalOpen && (
        <IssueChallanModal
          onClose={() => setIsIssueModalOpen(false)}
          onCreated={() => {
            setIsIssueModalOpen(false);
            setPage(1);
            fetchChallanData('table');
          }}
        />
      )}
    </div>
  );
}
