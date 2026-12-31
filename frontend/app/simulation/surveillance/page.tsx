'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import SimulationPartition from '@/components/SimulationPartition'
import type { LaneId } from '@/components/SignalLanePanel'
import { getTrafficState, type TrafficState } from '@/lib/api'
import { getDefaultVideoByLane, getSimulationVideos, type SimulationVideo } from '@/lib/simulation-videos'
import {
  getSimulationStatus,
  runSimulation,
  stopSimulation,
  pauseSimulation,
  resumeSimulation,
  sleep,
  type SimulationPartitionStatus,
} from '@/lib/simulation'
import { IoIosPlay, IoMdRefresh } from 'react-icons/io'
import { IoPlayOutline, IoSearchSharp, IoStopOutline } from 'react-icons/io5'
import { FiChevronDown, FiPause, FiPlay, FiPlus } from 'react-icons/fi'
import { LuPause } from 'react-icons/lu'
import { GrPause, GrResume } from 'react-icons/gr'
import { RxResume } from 'react-icons/rx'
import LocationBar from '@/components/LocationBar'
import dynamic from 'next/dynamic'
import { useLocationFilter } from '@/context/LocationFilterContext'
import { MAP_SIGNALS } from '@/map/MapData';
import { getSignalIdFromPath } from '@/map/squareLocations';
import { useSurveillanceRealtime } from '@/hooks/useSurveillanceRealtime'

const LANES: LaneId[] = [1, 2, 3, 4]
const CAMERA_LAYOUT_STORAGE_KEY = 'signal-x-surveillance-camera-layout-v2'
const DEFAULT_SURVEILLANCE_VIDEOS: Record<LaneId, string> = {
  1: 'video98.mp4',
  2: 'video97.mp4',
  3: 'video96.mp4',
  4: 'video99.mp4',
}

function getSurveillanceVideoDefaults(
  videos: SimulationVideo[],
  fallback: Record<LaneId, string>
): Record<LaneId, string> {
  const available = new Set(videos.map((video) => video.file))
  return {
    1: available.has(DEFAULT_SURVEILLANCE_VIDEOS[1]) ? DEFAULT_SURVEILLANCE_VIDEOS[1] : fallback[1],
    2: available.has(DEFAULT_SURVEILLANCE_VIDEOS[2]) ? DEFAULT_SURVEILLANCE_VIDEOS[2] : fallback[2],
    3: available.has(DEFAULT_SURVEILLANCE_VIDEOS[3]) ? DEFAULT_SURVEILLANCE_VIDEOS[3] : fallback[3],
    4: available.has(DEFAULT_SURVEILLANCE_VIDEOS[4]) ? DEFAULT_SURVEILLANCE_VIDEOS[4] : fallback[4],
  }
}

const DynamicMap = dynamic(() => import('@/components/RealMap'), { 
  ssr: false, 
  loading: () => <div className="flex-1 flex items-center justify-center bg-[#0a0a0a] text-[#8AB4F8] font-mono animate-pulse">Initializing Satellite Uplink...</div> 
});

export default function SimulationPage() {
  const { isMapOpen,isLocked, setIsMapOpen, pathSegments, handleMapPinClick } = useLocationFilter();
  const activeSignalCode = getSignalIdFromPath(pathSegments) ?? undefined;
  const { lanes: surveillanceLanes } = useSurveillanceRealtime(undefined, activeSignalCode)

  const [state, setState] = useState<TrafficState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [availableVideos, setAvailableVideos] = useState<SimulationVideo[]>([])
  const [videoByLane, setVideoByLane] = useState<Record<LaneId, string>>({
    1: '',
    2: '',
    3: '',
    4: '',
  })
  const [isLoading, setIsLoading] = useState(true)
  const [sectionRefreshing, setSectionRefreshing] = useState(false)
  const [contentRefreshKey, setContentRefreshKey] = useState(0)
  const [isRunning, setIsRunning] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const [startupAccepted, setStartupAccepted] = useState(false)
  const [isStopping, setIsStopping] = useState(false)
  const [isPause, setIsPause] = useState(false)
  const [inferenceMode, setInferenceMode] = useState<'server' | 'browser'>('browser')
  const [browserInferenceOwner, setBrowserInferenceOwner] = useState(false)
  const [streamStatus, setStreamStatus] = useState<Record<LaneId, SimulationPartitionStatus>>({
    1: { running: false },
    2: { running: false },
    3: { running: false },
    4: { running: false },
  })
  /** Videos locked when Run was clicked — prevents stream/dropdown from switching mid-run */
  const [lockedVideos, setLockedVideos] = useState<Partial<Record<LaneId, string>> | null>(null)
  const [wsUrl, setWsUrl] = useState<string | null>(null)
  /** Full traffic.json from WebSocket (partition scripts + simulation.py). */
  const [trafficLiveSnapshot, setTrafficLiveSnapshot] = useState<TrafficState | null>(null)
  const [visibleLanes, setVisibleLanes] = useState<LaneId[]>(LANES)
  const [cameraMenuOpen, setCameraMenuOpen] = useState(false)
  const [cameraLayoutLoaded, setCameraLayoutLoaded] = useState(false)
  const cameraMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CAMERA_LAYOUT_STORAGE_KEY)
      if (saved !== null) {
        const parsed: unknown = JSON.parse(saved)
        if (Array.isArray(parsed)) {
          const savedLanes = new Set(
            parsed.filter((lane): lane is LaneId => LANES.includes(lane as LaneId))
          )
          setVisibleLanes(LANES.filter((lane) => savedLanes.has(lane)))
        }
      }
    } catch {
      // Keep the default four camera layout if stored preferences are invalid.
    } finally {
      setCameraLayoutLoaded(true)
    }
  }, [])

  useEffect(() => {
    if (!cameraLayoutLoaded) return
    try {
      window.localStorage.setItem(CAMERA_LAYOUT_STORAGE_KEY, JSON.stringify(visibleLanes))
    } catch {
      // Layout preferences are optional when browser storage is unavailable.
    }
  }, [cameraLayoutLoaded, visibleLanes])

  useEffect(() => {
    if (!cameraMenuOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !cameraMenuRef.current?.contains(event.target)) {
        setCameraMenuOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setCameraMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [cameraMenuOpen])

  const handleAddCamera = useCallback((lane: LaneId) => {
    setVisibleLanes((previous) =>
      previous.includes(lane)
        ? previous
        : LANES.filter((candidate) => previous.includes(candidate) || candidate === lane)
    )
    setCameraMenuOpen(false)
  }, [])

  const handleCloseCamera = useCallback((lane: LaneId) => {
    setVisibleLanes((previous) => previous.filter((candidate) => candidate !== lane))
  }, [])

  // Load available videos and set defaults
  useEffect(() => {
    let cancelled = false

    const loadVideos = async () => {
      try {
        const videos = await getSimulationVideos()
        const defaults = await getDefaultVideoByLane()

        if (!cancelled) {
          setAvailableVideos(videos)
          setVideoByLane(getSurveillanceVideoDefaults(videos, defaults))
          setIsLoading(false)
        }
      } catch (err) {
        console.error('Error loading videos:', err)
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    loadVideos()
    return () => {
      cancelled = true
    }
  }, [])

  // On load: restore stream URLs only (do not overwrite user video picks unless already running)
  useEffect(() => {
    getSimulationStatus()
      .then((status) => {
        const partitionStatus = status.status || {}
        setError(status.error || null)
        setWsUrl(status.wsUrl || null)
        setInferenceMode(status.inferenceMode || 'server')
        setBrowserInferenceOwner(Boolean(status.browserInferenceOwner))
        setStreamStatus({
          1: partitionStatus[1] || { running: false },
          2: partitionStatus[2] || { running: false },
          3: partitionStatus[3] || { running: false },
          4: partitionStatus[4] || { running: false },
        })
        const hasRunning = LANES.some((lane) => partitionStatus[lane]?.running)
        setIsStarting(Boolean(status.starting))
        setStartupAccepted(Boolean(status.starting))
        setIsRunning(hasRunning || Boolean(status.signalSimulationRunning))
        if (status.signalCode && pathSegments.length < 4) {
          const matchingSignal = MAP_SIGNALS.find(
            (signal) => signal.id.toUpperCase() === String(status.signalCode).toUpperCase()
          )
          if (matchingSignal) handleMapPinClick(matchingSignal.path)
        }
        if (!hasRunning) return
        const locked = {} as Record<LaneId, string>
        for (const lane of LANES) {
          const v = partitionStatus[lane]?.video
          if (typeof v === 'string' && v) locked[lane] = v
        }
        if (Object.keys(locked).length > 0) {
          setLockedVideos(locked)
          setVideoByLane((prev) => ({ ...prev, ...locked }))
        }
      })
      .catch(() => {
        // no-op
      })
  }, [])

  // Live traffic.json updates while simulation is running
  useEffect(() => {
    if (!isRunning || !wsUrl) {
      return
    }

    const ws = new WebSocket(wsUrl)
    ws.onmessage = (event) => {
      try {
        const raw = JSON.parse(event.data) as TrafficState
        setTrafficLiveSnapshot(raw)
      } catch {
        // no-op
      }
    }
    return () => ws.close()
  }, [isRunning, wsUrl])

  const applyStreamStatus = useCallback(
    (partitionStatus: Record<number, SimulationPartitionStatus>) => {
      const nextStatus = {
        1: partitionStatus[1] || { running: false },
        2: partitionStatus[2] || { running: false },
        3: partitionStatus[3] || { running: false },
        4: partitionStatus[4] || { running: false },
      } as Record<LaneId, SimulationPartitionStatus>
      setStreamStatus(nextStatus)
      return nextStatus
    },
    []
  )

  const handleRun = useCallback(async () => {
    if (isRunning) return
    setIsStarting(true)
    setError(null)
    try {
      const locked = {
        1: videoByLane[1],
        2: videoByLane[2],
        3: videoByLane[3],
        4: videoByLane[4],
      } as Record<LaneId, string>
      setLockedVideos(locked)

      const response = await runSimulation({
        signalCode: getSignalIdFromPath(pathSegments) ?? undefined,
        partitions: {
          1: { video: locked[1] },
          2: { video: locked[2] },
          3: { video: locked[3] },
          4: { video: locked[4] },
        },
      })

      setWsUrl(response.wsUrl || null)
      setInferenceMode(response.inferenceMode || 'server')
      setBrowserInferenceOwner(Boolean(response.browserInferenceOwner))
      setIsRunning(true)
      setTrafficLiveSnapshot(null)

      const batchStartedAt = response.batchStartedAt
      applyStreamStatus(
        Object.fromEntries(
          LANES.map((lane) => [
            lane,
            {
              running: Boolean(response.status?.[lane]?.running),
              streamReady: Boolean(response.status?.[lane]?.streamReady),
              streamUrl: response.status?.[lane]?.streamReady
                ? `/streams/partition${lane}/index.m3u8`
                : undefined,
              startedAt: response.status?.[lane]?.startedAt ?? batchStartedAt,
              video: locked[lane],
              error: response.status?.[lane]?.error,
            },
          ])
        ) as Record<number, SimulationPartitionStatus>
      )
      setStartupAccepted(true)
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : 'Unable to start simulation pipelines')
      setIsRunning(false)
      setIsStarting(false)
      setBrowserInferenceOwner(false)
      setStartupAccepted(false)
      setLockedVideos(null)
    }
  }, [isRunning, videoByLane, applyStreamStatus, pathSegments])

  useEffect(() => {
    if (!isStarting || !startupAccepted) return
    let cancelled = false

    const monitorStartup = async () => {
      const deadline = Date.now() + 150_000
      let failure: string | null = null

      while (!cancelled && Date.now() < deadline) {
        try {
          const latest = await getSimulationStatus()
          const nextStatus = applyStreamStatus(latest.status || {})
          const locked = {} as Partial<Record<LaneId, string>>
          for (const lane of LANES) {
            const video = nextStatus[lane]?.video
            if (typeof video === 'string' && video) locked[lane] = video
          }
          if (Object.keys(locked).length > 0) {
            setLockedVideos((previous) => ({ ...(previous || {}), ...locked }))
            setVideoByLane((previous) => ({ ...previous, ...locked }))
          }
          const allStreamsReady = LANES.every(
            (lane) => nextStatus[lane]?.running && nextStatus[lane]?.streamReady
          )

          if (latest.error) {
            failure = latest.error
            break
          }
          if (allStreamsReady && latest.signalSimulationRunning && !latest.starting) {
            setIsRunning(true)
            setIsStarting(false)
            setStartupAccepted(false)
            return
          }
          if (!latest.starting && !latest.signalSimulationRunning) {
            failure = 'Traffic signals did not start after the four live streams became ready.'
            break
          }
        } catch {
          // A short status API interruption should not cancel an otherwise healthy startup.
        }
        await sleep(300)
      }

      if (cancelled) return
      if (!failure) failure = 'Timed out waiting for all four live streams and traffic signals.'
      await stopSimulation().catch(() => {})
      setError(failure)
      setIsRunning(false)
      setIsStarting(false)
      setBrowserInferenceOwner(false)
      setStartupAccepted(false)
      setIsPause(false)
      setLockedVideos(null)
      setWsUrl(null)
      setTrafficLiveSnapshot(null)
      setStreamStatus({
        1: { running: false, streamReady: false },
        2: { running: false, streamReady: false },
        3: { running: false, streamReady: false },
        4: { running: false, streamReady: false },
      })
    }

    void monitorStartup()
    return () => {
      cancelled = true
    }
  }, [isStarting, startupAccepted, applyStreamStatus])

  const handleStop = useCallback(async () => {
    setIsStarting(false)
    setStartupAccepted(false)
    setIsStopping(true)
    setError(null)
    try {
      await stopSimulation()
      setIsRunning(false)
      setBrowserInferenceOwner(false)
      setIsPause(false)
      setLockedVideos(null)
      setWsUrl(null)
      setTrafficLiveSnapshot(null)
      setStreamStatus({
        1: { running: false, streamReady: false },
        2: { running: false, streamReady: false },
        3: { running: false, streamReady: false },
        4: { running: false, streamReady: false },
      })
    } catch {
      setError('Unable to stop simulation pipelines')
    } finally {
      setIsStopping(false)
    }
  }, [])

  const handlePause = useCallback(async () => {
    if (!isRunning || isPause) return
    setError(null)
    try {
      const response = await pauseSimulation()
      const partitionStatus = response.status || {}
      setStreamStatus({
        1: partitionStatus[1] || { running: false },
        2: partitionStatus[2] || { running: false },
        3: partitionStatus[3] || { running: false },
        4: partitionStatus[4] || { running: false },
      })
      setIsPause(true)
    } catch {
      setError('Unable to pause simulation')
    }
  }, [isRunning, isPause])

  const handleResume = useCallback(async () => {
    if (!isRunning || !isPause) return
    setError(null)
    try {
      const response = await resumeSimulation()
      const partitionStatus = response.status || {}
      setStreamStatus({
        1: partitionStatus[1] || { running: false },
        2: partitionStatus[2] || { running: false },
        3: partitionStatus[3] || { running: false },
        4: partitionStatus[4] || { running: false },
      })
      setIsPause(false)
    } catch {
      setError('Unable to resume simulation')
    }
  }, [isRunning, isPause])

  // Load traffic state
  useEffect(() => {
    let cancelled = false

    const fetchState = async () => {
      try {
        const data = await getTrafficState()
        if (!cancelled) {
          setState(data)
        }
      } catch {
        if (!cancelled) {
          setError('Unable to fetch signal state')
        }
      }
    }

    fetchState()
    const id = setInterval(fetchState, 500)
    return () => {
      cancelled = true
      clearInterval(id)
    }
  }, [])

  const handleVideoChange = useCallback(
    (lane: LaneId, file: string) => {
      if (isRunning || isStarting) return
      setVideoByLane((prev) => ({ ...prev, [lane]: file }))
    },
    [isRunning, isStarting]
  )

  const usedVideos = LANES.map((lane) => videoByLane[lane])

  const displayTrafficState = useMemo((): TrafficState | null => {
    if (isRunning && trafficLiveSnapshot) return trafficLiveSnapshot
    return state ?? trafficLiveSnapshot
  }, [isRunning, state, trafficLiveSnapshot])

  const refreshPageData = useCallback(async () => {
    setSectionRefreshing(true)
    setError(null)

    try {
      const results = await Promise.allSettled([
        getSimulationVideos(),
        getDefaultVideoByLane(),
        getSimulationStatus(),
        getTrafficState(),
      ])

      if (results[0].status === 'fulfilled') {
        setAvailableVideos(results[0].value)
      }

      if (results[1].status === 'fulfilled' && !isRunning) {
        const defaults = results[1].value
        const videos = results[0].status === 'fulfilled' ? results[0].value : []
        setVideoByLane(getSurveillanceVideoDefaults(videos, defaults))
      }

      if (results[2].status === 'fulfilled') {
        const status = results[2].value
        setWsUrl(status.wsUrl || null)
        setInferenceMode(status.inferenceMode || 'server')
        setBrowserInferenceOwner(Boolean(status.browserInferenceOwner))
        const nextStatus = applyStreamStatus(status.status || {})
        const hasRunning = LANES.some((lane) => nextStatus[lane]?.running)
        setIsStarting(Boolean(status.starting))
        setStartupAccepted(Boolean(status.starting))
        setIsRunning(hasRunning || Boolean(status.signalSimulationRunning))

        if (hasRunning) {
          const locked = {} as Record<LaneId, string>
          for (const lane of LANES) {
            const video = nextStatus[lane]?.video
            if (typeof video === 'string' && video) locked[lane] = video
          }
          if (Object.keys(locked).length > 0) {
            setLockedVideos(locked)
            setVideoByLane((prev) => ({ ...prev, ...locked }))
          }
        } else {
          setLockedVideos(null)
        }
      }

      if (results[3].status === 'fulfilled') {
        setState(results[3].value)
      }

      if (results.every((result) => result.status === 'rejected')) {
        setError('Failed to refresh surveillance data')
      }

      setContentRefreshKey((key) => key + 1)
    } catch {
      setError('Failed to refresh surveillance data')
    } finally {
      setIsLoading(false)
      setSectionRefreshing(false)
    }
  }, [applyStreamStatus, isRunning])

  const handleRefresh = () => {
    refreshPageData()
  }

  return (
    <div className="max-w-full px-0 py-0">
      <div className="relative z-[100] mb-0 flex min-h-[52px] w-full flex-wrap items-center justify-between gap-y-1 border-b border-[#3c4043] bg-[#131314] p-1 shadow-xl">
        <div className="flex items-center min-w-0 flex-1">
          <div>
            <p className="text-[#ffffff] font-mono text-xl ml-4">Live Surveillance</p>
          </div>
        </div>
        <div className="flex w-full justify-end gap-1 sm:w-auto">
          <div className="flex w-full flex-wrap items-center justify-end gap-1 sm:w-auto">
            <div className="group relative mr-3 flex items-center justify-center gap-1 rounded-sm px-2 transition-all hover:bg-[#202124]" ref={cameraMenuRef}>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={cameraMenuOpen}
                onClick={() => setCameraMenuOpen((open) => !open)}
                className="inline-flex items-center gap-1 py-1 font-medium text-[#669DF6] shadow-lg transition-all hover:text-[#AECBFA] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8] disabled:cursor-not-allowed"
              >
                <FiPlus className="h-5 w-5" />
                <span>Add Camera</span>
                <FiChevronDown className={`h-4 w-4 transition-transform ${cameraMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {cameraMenuOpen && (
                <div
                  role="menu"
                  aria-label="Add a camera to the surveillance layout"
                  className="absolute right-0 top-full z-[120] mt-2 w-56 overflow-hidden rounded-lg border border-[#3c4043] bg-[#1b1c1e] p-1 shadow-2xl"
                >
                  <p className="px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#80868b]">
                    Cameras
                  </p>
                  {LANES.map((lane) => {
                    const isVisible = visibleLanes.includes(lane)
                    return (
                      <button
                        key={lane}
                        type="button"
                        role="menuitem"
                        disabled={isVisible}
                        onClick={() => handleAddCamera(lane)}
                        className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm text-[#e8eaed] transition-colors hover:bg-[#2d2e31] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#8ab4f8] disabled:cursor-default disabled:text-[#80868b]"
                      >
                        <span>Camera {lane}</span>
                        <span className={`text-xs ${isVisible ? 'text-[#81c995]' : 'text-[#9aa0a6]'}`}>
                          {isVisible ? 'On layout' : 'Add'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="group flex items-center gap-1 px-2 mr-3 justify-center hover:bg-[#202124] rounded-sm transition-all"
              onClick={handleRun}
            >
              <IoPlayOutline className="h-5 w-5 text-[#669DF6] group-hover:text-[#AECBFA]"/>
              <button
                type="button"
                disabled={isStarting || isRunning || isStopping}
                className="text-[#669DF6] group-hover:text-[#AECBFA] shadow-lg py-1 font-medium transition-all disabled:cursor-not-allowed"
              >
                {isStarting ? 'Starting...' : isRunning ? 'Running' : 'Run'}
              </button>
            </div>
            { isRunning && (
              <div className="group flex items-center gap-1 px-2 mr-3 justify-center hover:bg-[#202124] rounded-sm transition-all"
                onClick={isPause ? handleResume : handlePause}
              >
                {isPause ? <RxResume className="h-5 w-6 text-[#669DF6] group-hover:text-[#AECBFA]"/> : <GrPause className="h-4.5 w-5 text-[#669DF6] group-hover:text-[#AECBFA]"/> }
                <button
                  type="button"
                  disabled={isStopping || isStarting}
                  className="text-[#669DF6] group-hover:text-[#AECBFA] shadow-lg py-1 font-medium transition-all disabled:cursor-not-allowed "
                >
                  {isPause ? 'Resume' : 'Pause'}
                </button>
              </div>
            )}
            { isRunning && (
              <div className="group flex items-center gap-1 px-2 mr-3 justify-center hover:bg-[#202124] rounded-sm transition-all"
                onClick={handleStop}
                >
                <IoStopOutline className="h-5 w-5 text-[#669DF6] group-hover:text-[#AECBFA]"/>
                <button
                  type="button"
                  disabled={isStopping}
                  className="text-[#669DF6] group-hover:text-[#AECBFA] shadow-lg py-1 font-medium transition-all disabled:cursor-not-allowed "
                >
                  {isStopping ? 'Stopping...' : 'Stop'}
                </button>
              </div>
            )}
          </div>
          <div
            className="group flex items-center gap-1 px-2 mr-3 justify-center hover:bg-[#202124] rounded-sm transition-all"
            onClick={handleRefresh}
          >
            <IoMdRefresh
              className={`h-5 w-5 text-[#669DF6] group-hover:text-[#AECBFA] ${
                sectionRefreshing ? 'animate-spin' : ''
              }`}
            />
            <button
              type="button"
              disabled={sectionRefreshing}
              className="py-1 font-medium transition-all text-[#669DF6] group-hover:text-[#AECBFA] shadow-lg disabled:opacity-50"
            >
              Refresh
            </button>
          </div>
        </div>
      </div>

      {isMapOpen && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="bg-[#131314] w-[95vw] h-[94vh] border-2 border-[#3c4043] rounded-2xl flex flex-col shadow-2xl overflow-hidden relative">
            
            <div className="h-12 border-b border-[#3c4043] bg-black flex items-center justify-between px-5 z-10 shrink-0">
              <h2 className="text-[#8AB4F8] font-mono text-lg flex items-center gap-3">
                <span className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse"></span>
                Global Signal Radar
              </h2>
              <button 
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

      <div key={contentRefreshKey} className="relative min-h-[320px]">
        {sectionRefreshing && (
          <div className="absolute inset-0 z-[90] flex flex-col items-center justify-center bg-[#131314]/90 backdrop-blur-[1px]">
            <div className="w-10 h-10 border-4 border-[#3c4043] border-t-[#8AB4F8] rounded-full animate-spin mb-3" />
            <p className="text-[#9aa0a6] font-mono text-sm">Refreshing surveillance...</p>
          </div>
        )}

        <div className={sectionRefreshing ? 'pointer-events-none select-none' : undefined}>
          <LocationBar />

      {error && !sectionRefreshing && (
        <div className="mx-4 mt-4 px-4 py-3 rounded-md border border-[#d93025]/40 bg-[#d93025]/10 text-[#f28b82] text-sm">
          {error}
        </div>
      )}

      {isLoading && !sectionRefreshing &&
        <div className="text-center py-8 text-[#5f6368] dark:text-[#9aa0a6]">
          Loading videos...
        </div>
      }  

      {!isLoading && 

        (isLocked ?
          (
            <>
              {visibleLanes.length === 0 && (
                <div className="flex min-h-[320px] flex-col items-center justify-center gap-2 border-b border-[#3c4043] bg-[#131314] px-5 text-center">
                  <div className="text-sm font-medium text-[#e8eaed]">No cameras on this layout</div>
                  <p className="max-w-sm text-sm text-[#9aa0a6]">
                    Use Add Camera to choose which surveillance feeds to display.
                  </p>
                </div>
              )}
              <div className={`grid grid-cols-1 gap-0 ${visibleLanes.length > 1 ? 'xl:grid-cols-2' : ''}`}>
                {LANES.map((lane) => (
                  <SimulationPartition
                    key={lane}
                    lane={lane}
                    selectedVideo={videoByLane[lane]}
                    lockedVideo={lockedVideos?.[lane]}
                    state={displayTrafficState}
                    streamUrl={streamStatus[lane].streamReady ? streamStatus[lane].streamUrl : undefined}
                    streamStartedAt={streamStatus[lane].startedAt}
                    partitionError={streamStatus[lane].error}
                    surveillanceObservation={surveillanceLanes[lane]}
                    partitionRunning={Boolean(streamStatus[lane].running && streamStatus[lane].streamReady)}
                    simulationRunning={isRunning || isStarting}
                    inferenceMode={browserInferenceOwner ? inferenceMode : 'server'}
                    model={streamStatus[lane].model}
                    layoutVisible={visibleLanes.includes(lane)}
                    expanded={visibleLanes.length === 1 && visibleLanes.includes(lane)}
                    usedVideos={usedVideos}
                    availableVideos={availableVideos}
                    onVideoChange={handleVideoChange}
                    onClose={handleCloseCamera}
                  />
                ))}
              </div>
            </>
          )
          :
          (
            <div className="flex h-150 w-full items-center justify-center gap-1">
                <div className="text-gray-500 text-xl font-medium self-center justify-self">Invalid location path.</div>
                <div className="text-gray-500 text-xl font-medium">Please select a specific traffic signal location</div>
            </div>
          )
        )
      }

        </div>
      </div>
    </div>
  )
}

