
'use client'

import { CustomDurationModal } from '@/components/analytics/CustomDurationModal'
import LocationBar from '@/components/LocationBar'
import { useLocationFilter } from '@/context/LocationFilterContext'
import { useDurationFilter } from '@/hooks/useDurationFilter'
import { getAuditLogs, type AuditLog } from '@/lib/api'
import { MAP_SIGNALS } from '@/map/MapData'
import dynamic from 'next/dynamic'
import React, { useCallback, useEffect, useState } from 'react'
import { FiEye, FiSearch, FiX } from 'react-icons/fi'
import { IoMdRefresh } from 'react-icons/io'

const DynamicMap = dynamic(() => import('@/components/RealMap'), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center bg-[#0a0a0a] font-mono text-[#8AB4F8] animate-pulse">
      Initializing Satellite Uplink...
    </div>
  ),
})

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

const ActionBadge = ({ action }: { action: string }) => {
  const colors: Record<string, string> = {
    create: 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20',
    update: 'bg-[#8AB4F8]/10 text-[#8AB4F8] border-[#8AB4F8]/20',
    delete: 'bg-[#f28b82]/10 text-[#f28b82] border-[#f28b82]/20',
  }

  return (
    <span
      className={`px-2 py-0.5 rounded text-[11px] font-mono uppercase border ${
        colors[action] ||
        'bg-[#3c4043]/10 text-[#9aa0a6] border-[#3c4043]/20'
      }`}
    >
      {action}
    </span>
  )
}

export default function AuditLogsPage() {
  const {
    isMapOpen,
    setIsMapOpen,
    pathSegments,
    handleMapPinClick,
  } = useLocationFilter()

  const {
    dateRange,
    isCustomModalOpen,
    customStart,
    customEnd,
    setCustomStart,
    setCustomEnd,
    handleCustomApply,
    closeCustomModal,
  } = useDurationFilter('all time')

  const [logs, setLogs] = useState<AuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [selectedLog, setSelectedLog] = useState<AuditLog | null>(null)

  const fetchLogs = useCallback(async (isRefresh = false) => {
    try {
      if (isRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }

      setError(null)

      const filter: {
        state?: string
        city?: string
        squareId?: string
        from?: string
        to?: string
      } = {}

      if (pathSegments.length > 0) {
        filter.state = pathSegments[0]

        if (pathSegments[1]) {
          filter.city = pathSegments[1]
        }

        if (pathSegments[3]) {
          filter.squareId = pathSegments[3]
        }
      }

      // dateRange.from and dateRange.to are already strings.
      if (dateRange.from) {
        filter.from = dateRange.from
      }

      if (dateRange.to) {
        filter.to = dateRange.to
      }

      const response = await getAuditLogs(filter)

      setLogs(response.data ?? [])
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to load audit logs'
      )
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [pathSegments, dateRange])

  useEffect(() => {
    void fetchLogs()
  }, [fetchLogs])

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim().toLowerCase())
    }, 300)

    return () => clearTimeout(timer)
  }, [searchInput])

  const filteredLogs = logs.filter((log) => {
    if (!debouncedSearch) return true

    return (
      log.username.toLowerCase().includes(debouncedSearch) ||
      log.resourceType.toLowerCase().includes(debouncedSearch) ||
      (log.resourceLabel || '').toLowerCase().includes(debouncedSearch) ||
      log.action.toLowerCase().includes(debouncedSearch) ||
      log.origin.toLowerCase().includes(debouncedSearch)
    )
  })

  return (
    <div className="max-w-full dark:bg-[#131314]">
      <CustomDurationModal
        isOpen={isCustomModalOpen}
        customStart={customStart}
        customEnd={customEnd}
        onCustomStartChange={setCustomStart}
        onCustomEndChange={setCustomEnd}
        onClose={closeCustomModal}
        onApply={handleCustomApply}
      />

      {/* Header */}
      <div className="w-full flex items-center justify-between h-13 mb-0 border-b border-[#3c4043] bg-[#131314] p-1 shadow-xl relative z-[60]">
        <div className="flex items-center min-w-0 flex-1">
          <p className="text-[#ffffff] font-mono text-xl ml-4">
            Audit Logs
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void fetchLogs(true)}
          className="group flex items-center gap-1 px-2 mr-3 justify-center hover:bg-[#202124] rounded-sm transition-all disabled:opacity-50"
        >
          <IoMdRefresh
            className={`h-5 w-5 text-[#8AB4F8] group-hover:text-[#AECBFA] ${
              refreshing ? 'animate-spin' : ''
            }`}
          />
          <span className="py-1 font-medium text-[#8AB4F8] group-hover:text-[#AECBFA]">
            Refresh
          </span>
        </button>
      </div>

      {/* Map Modal */}
      {isMapOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="bg-[#131314] w-[95vw] h-[94vh] border-2 border-[#3c4043] rounded-2xl flex flex-col shadow-2xl overflow-hidden relative">
            <div className="h-12 border-b border-[#3c4043] bg-black flex items-center justify-between px-5 z-10 shrink-0">
              <h2 className="text-[#8AB4F8] font-mono text-lg flex items-center gap-3">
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

      {/* Location Filter */}
      <div className="w-full relative font-sans z-[55]">
        <LocationBar />
      </div>

      {/* Search and Count */}
      <div className="flex w-full px-4 h-14 items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm text-[#9aa0a6]">
            Total Logs:{' '}
            <span className="text-[#8AB4F8]">
              {filteredLogs.length}
            </span>
          </span>
        </div>

        <div className="relative w-full md:w-80 border border-[#3C4043] rounded-md transition-colors focus-within:border-[#8AB4F8] focus-within:ring-1 focus-within:ring-[#8AB4F8]">
          <FiSearch className="absolute left-3 top-1/2 transform -translate-y-1/2 text-[#5f6368] dark:text-[#9aa0a6]" />

          <input
            type="text"
            placeholder="Search username, action, resource..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="w-full pl-10 pr-4 py-2 outline-none text-sm bg-transparent text-[#e8eaed]"
          />
        </div>
      </div>

      {/* Audit Logs Table */}
      <div className="bg-[#131314] mx-0 mb-4 overflow-hidden relative">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#131314]/75 backdrop-blur-[1px]">
            <div className="w-8 h-8 border-4 border-[#3c4043] border-t-[#8AB4F8] rounded-full animate-spin" />
          </div>
        )}

        {error && (
          <div className="px-4 py-3 text-sm text-[#f28b82] border-b border-[#3c4043]">
            {error}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full gcloud-table">
            <thead className="bg-[#f8f9fa] dark:bg-[#292A2D] border-b border-[#dadce0] dark:border-[#5f6368]">
              <tr>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  S.No.
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  Date &amp; Time
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  Username
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  Roles
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  Origin
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  Action
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  Resource
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                  Changes
                </th>
                <th className="px-4 py-2 text-left text-md font-medium text-[#5f6368] dark:text-[#e8eaed]">
                </th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[#dadce0] dark:divide-[#3c4043]">
              {!loading && filteredLogs.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-10 text-center text-sm text-[#9aa0a6]"
                  >
                    No audit logs found.
                  </td>
                </tr>
              )}

              {filteredLogs.map((log) => (
                <tr
                  key={log.id}
                  className="hover:bg-[#202124]/50 transition-colors"
                >
                  <td className="px-4 py-3 text-sm text-[#9aa0a6]">
                    {log.sno}
                  </td>

                  <td className="px-4 py-3 text-sm text-[#e8eaed]">
                    {formatDateTime(log.dateTime)}
                  </td>

                  <td className="px-4 py-3 text-sm text-[#e8eaed]">
                    {log.username}
                  </td>

                  <td className="px-4 py-3 text-sm">
                    <div className="flex flex-wrap gap-1">
                      {log.roles.map((role) => (
                        <span
                          key={role}
                          className="text-[11px] text-[#8AB4F8] bg-[#8AB4F8]/10 px-1.5 py-0.5 rounded capitalize"
                        >
                          {role}
                        </span>
                      ))}
                    </div>
                  </td>

                  <td
                    className="px-4 py-3 text-sm text-[#9aa0a6] truncate max-w-[150px]"
                    title={log.origin}
                  >
                    {log.origin}
                  </td>

                  <td className="px-4 py-3 text-sm">
                    <ActionBadge action={log.action} />
                  </td>

                  <td className="px-4 py-3 text-sm text-[#e8eaed]">
                    <div className="flex flex-col">
                      <span className="text-[11px] text-[#9aa0a6] uppercase">
                        {log.resourceType}
                      </span>
                      <span className="font-medium">
                        {log.resourceLabel || log.resourceId}
                      </span>
                    </div>
                  </td>

                  <td className="px-4 py-3 text-sm text-[#9aa0a6]">
                    {log.changes.length}{' '}
                    change{log.changes.length !== 1 ? 's' : ''}
                  </td>

                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedLog(log)}
                      className="p-1.5 text-[#8AB4F8] hover:bg-[#8AB4F8]/10 rounded-full transition-all"
                      title="View Details"
                    >
                      <FiEye className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Audit Log Details Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="bg-[#131314] border border-[#3c4043] rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-[#3c4043] flex items-center justify-between bg-gradient-to-r from-[#8AB4F8]/10 to-transparent">
              <div>
                <h2 className="text-lg font-medium text-[#e8eaed]">
                  Audit Details
                </h2>
                <p className="text-xs text-[#9aa0a6] mt-0.5">
                  {selectedLog.id}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="text-[#9aa0a6] hover:text-[#e8eaed] p-1.5 rounded-md hover:bg-[#3c4043] transition-all"
              >
                <FiX size={18} />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 max-h-[70vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-6 mb-8">
                <div>
                  <label className="text-[11px] uppercase text-[#5f6368] font-bold tracking-wider">
                    Date &amp; Time
                  </label>
                  <p className="text-sm text-[#e8eaed] mt-1">
                    {formatDateTime(selectedLog.dateTime)}
                  </p>
                </div>

                <div>
                  <label className="text-[11px] uppercase text-[#5f6368] font-bold tracking-wider">
                    User
                  </label>
                  <p className="text-sm text-[#e8eaed] mt-1">
                    {selectedLog.username} ({selectedLog.roles.join(', ')})
                  </p>
                </div>

                <div>
                  <label className="text-[11px] uppercase text-[#5f6368] font-bold tracking-wider">
                    Origin
                  </label>
                  <p className="text-sm text-[#e8eaed] mt-1">
                    {selectedLog.origin}
                  </p>
                </div>

                <div>
                  <label className="text-[11px] uppercase text-[#5f6368] font-bold tracking-wider">
                    Action
                  </label>

                  <div className="mt-1 flex items-center gap-2">
                    <ActionBadge action={selectedLog.action} />
                    <span className="text-sm text-[#e8eaed]">
                      {selectedLog.resourceType}:{' '}
                      {selectedLog.resourceLabel || selectedLog.resourceId}
                    </span>
                  </div>
                </div>
              </div>

              {/* Changes */}
              <div>
                <label className="text-[11px] uppercase text-[#5f6368] font-bold tracking-wider block mb-3">
                  Changes
                </label>

                <div className="space-y-3">
                  {selectedLog.changes.map((change, idx) => (
                    <div
                      key={idx}
                      className="bg-[#1c1c1e] border border-[#3c4043] rounded-lg p-3"
                    >
                      <div className="text-xs font-mono text-[#8AB4F8] mb-2">
                        {change.field}
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        {/* Previous Value */}
                        <div className="overflow-hidden">
                          <span className="text-[10px] uppercase text-[#5f6368] block mb-1">
                            From
                          </span>

                          <div
                            className="text-sm text-[#f28b82] truncate bg-[#f28b82]/5 px-2 py-1 rounded border border-[#f28b82]/10 min-h-7"
                            title={change.from || 'null'}
                          >
                            {change.from || (
                              <span className="italic text-[#5f6368]">
                                null
                              </span>
                            )}
                          </div>
                        </div>

                        {/* New Value */}
                        <div className="overflow-hidden">
                          <span className="text-[10px] uppercase text-[#5f6368] block mb-1">
                            To
                          </span>

                          <div
                            className="text-sm text-[#81c995] truncate bg-[#81c995]/5 px-2 py-1 rounded border border-[#81c995]/10 min-h-7"
                            title={change.to || 'null'}
                          >
                            {change.to || (
                              <span className="italic text-[#5f6368]">
                                null
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-[#3c4043] flex justify-end bg-[#131314]">
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="px-4 py-2 text-sm bg-[#8AB4F8] hover:bg-[#aecbfa] text-[#202124] font-medium rounded-md transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
