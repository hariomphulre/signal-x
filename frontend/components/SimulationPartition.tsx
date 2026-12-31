'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { FiAlertTriangle, FiPause, FiPlay, FiRotateCw, FiX } from 'react-icons/fi'
import { FaAmbulance, FaFireAlt, FaCarCrash } from 'react-icons/fa'
import { PiFireTruckFill } from 'react-icons/pi'
import type { TrafficState } from '@/lib/api'
import { drawDetections, inferVideoFrame, normalizeVehicleType, type BrowserDetection, type DetectionSource } from '@/lib/browser-onnx'
import {
  getSimulationVideoUrl,
  type SimulationVideo,
} from '@/lib/simulation-videos'
import SignalLanePanel, { type LaneId } from '@/components/SignalLanePanel'
import { IoMdRefresh } from 'react-icons/io'
import type { SurveillanceObservation } from '@/lib/surveillance'

const PANEL_BORDER = 'border-[#dadce0] dark:border-[#3c4043]'

interface VehicleTrack {
  type: string
  detection: BrowserDetection
  firstSeenAt: number
  lastSeenAt: number
  centerX: number
  centerY: number
  hasHelmet: boolean
  reportedHelmetless: boolean
  reportedRedLight: boolean
  reportedOverspeed: boolean
  reportedSpeedBucket: boolean
}

function speedBucketFor(speedKmh: number): string {
  if (speedKmh <= 20) return '0-20'
  if (speedKmh <= 40) return '21-40'
  if (speedKmh <= 60) return '41-60'
  if (speedKmh <= 80) return '61-80'
  if (speedKmh <= 100) return '81-100'
  return '100+'
}

function detectionOverlap(left: BrowserDetection, right: BrowserDetection): number {
  const width = Math.max(0, Math.min(left.x2, right.x2) - Math.max(left.x1, right.x1))
  const height = Math.max(0, Math.min(left.y2, right.y2) - Math.max(left.y1, right.y1))
  const intersection = width * height
  const leftArea = Math.max(0, left.x2 - left.x1) * Math.max(0, left.y2 - left.y1)
  const rightArea = Math.max(0, right.x2 - right.x1) * Math.max(0, right.y2 - right.y1)
  const union = leftArea + rightArea - intersection
  return union > 0 ? intersection / union : 0
}

function bikeHasHelmet(bike: BrowserDetection, helmets: BrowserDetection[]): boolean {
  const bikeHeight = Math.max(12, bike.y2 - bike.y1)
  const padX = Math.max(8, (bike.x2 - bike.x1) * 0.15)
  for (const helmet of helmets) {
    const hx = (helmet.x1 + helmet.x2) / 2
    const hy = (helmet.y1 + helmet.y2) / 2
    if (
      hx >= bike.x1 - padX &&
      hx <= bike.x2 + padX &&
      hy >= bike.y1 - bikeHeight * 0.45 &&
      hy <= bike.y2
    ) {
      return true
    }
  }
  return false
}

function updateVehicleTracks(
  previous: VehicleTrack[],
  detections: BrowserDetection[],
  now: number,
  isRedSignal: boolean
): {
  tracks: VehicleTrack[]
  newVehicleTypes: Record<string, number>
  helmetlessCount: number
  redLightCount: number
  overspeedCount: number
  speedBuckets: Record<string, number>
  avgSpeed: number | null
} {
  const tracks = previous.filter((track) => now - track.lastSeenAt <= 2500)
  const helmets = detections.filter((detection) => detection.label.trim().toLowerCase() === 'helmet')
  const vehicles = detections.flatMap((detection) => {
    const type = normalizeVehicleType(detection.label)
    return type ? [{ type, detection }] : []
  })
  const candidates: Array<{ overlap: number; trackIndex: number; detectionIndex: number }> = []
  tracks.forEach((track, trackIndex) => {
    vehicles.forEach((vehicle, detectionIndex) => {
      if (track.type !== vehicle.type) return
      const overlap = detectionOverlap(track.detection, vehicle.detection)
      if (overlap >= 0.12) candidates.push({ overlap, trackIndex, detectionIndex })
    })
  })
  candidates.sort((left, right) => right.overlap - left.overlap)
  const assignedTracks = new Set<number>()
  const assignedDetections = new Set<number>()

  let helmetlessCount = 0
  let redLightCount = 0
  let overspeedCount = 0
  const speedBuckets: Record<string, number> = {}
  const speedSamples: number[] = []

  for (const candidate of candidates) {
    if (assignedTracks.has(candidate.trackIndex) || assignedDetections.has(candidate.detectionIndex)) continue
    const prev = tracks[candidate.trackIndex]
    const det = vehicles[candidate.detectionIndex].detection
    const cx = (det.x1 + det.x2) / 2
    const cy = (det.y1 + det.y2) / 2
    const boxHeight = Math.max(12, det.y2 - det.y1)
    const dtSec = (now - prev.lastSeenAt) / 1000
    const dist = Math.hypot(cx - prev.centerX, cy - prev.centerY)
    const hasHelmet = prev.hasHelmet || (prev.type === 'Bike' && bikeHasHelmet(det, helmets))

    let reportedSpeedBucket = prev.reportedSpeedBucket
    let reportedOverspeed = prev.reportedOverspeed
    let reportedRedLight = prev.reportedRedLight
    let reportedHelmetless = prev.reportedHelmetless

    if (dtSec >= 0.15 && dtSec <= 2.0) {
      const speedKmh = dist < 3 ? 0 : Math.min(140, Math.round((dist / boxHeight) * 4.2 * 3.6 / dtSec))
      speedSamples.push(speedKmh)
      if (!reportedSpeedBucket) {
        reportedSpeedBucket = true
        const bucket = speedBucketFor(speedKmh)
        speedBuckets[bucket] = (speedBuckets[bucket] || 0) + 1
      }
      if (speedKmh > 60 && !reportedOverspeed) {
        reportedOverspeed = true
        overspeedCount += 1
      }
      if (isRedSignal && dist >= Math.max(10, boxHeight * 0.35) && !reportedRedLight) {
        reportedRedLight = true
        redLightCount += 1
      }
    }

    if (prev.type === 'Bike' && !hasHelmet && !reportedHelmetless && now - prev.firstSeenAt >= 500) {
      reportedHelmetless = true
      helmetlessCount += 1
    }

    tracks[candidate.trackIndex] = {
      ...prev,
      detection: det,
      lastSeenAt: now,
      centerX: cx,
      centerY: cy,
      hasHelmet,
      reportedHelmetless,
      reportedRedLight,
      reportedOverspeed,
      reportedSpeedBucket,
    }
    assignedTracks.add(candidate.trackIndex)
    assignedDetections.add(candidate.detectionIndex)
  }

  const newVehicleTypes: Record<string, number> = {}
  vehicles.forEach((vehicle, detectionIndex) => {
    if (assignedDetections.has(detectionIndex)) return
    const det = vehicle.detection
    tracks.push({
      type: vehicle.type,
      detection: det,
      firstSeenAt: now,
      lastSeenAt: now,
      centerX: (det.x1 + det.x2) / 2,
      centerY: (det.y1 + det.y2) / 2,
      hasHelmet: vehicle.type === 'Bike' ? bikeHasHelmet(det, helmets) : false,
      reportedHelmetless: false,
      reportedRedLight: false,
      reportedOverspeed: false,
      reportedSpeedBucket: false,
    })
    newVehicleTypes[vehicle.type] = (newVehicleTypes[vehicle.type] || 0) + 1
  })

  const avgSpeed = speedSamples.length > 0
    ? Number((speedSamples.reduce((sum, s) => sum + s, 0) / speedSamples.length).toFixed(2))
    : null

  return {
    tracks,
    newVehicleTypes,
    helmetlessCount,
    redLightCount,
    overspeedCount,
    speedBuckets,
    avgSpeed,
  }
}

/** Wait until FFmpeg has written a playlist that references at least one .ts segment. */
async function waitForLivePlaylist(
  url: string,
  isCancelled: () => boolean,
  timeoutMs = 90_000
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline && !isCancelled()) {
    try {
      const res = await fetch(`${url}?_=${Date.now()}`, { cache: 'no-store' })
      if (res.ok) {
        const body = await res.text()
        if (body.includes('#EXTINF') && body.includes('.ts')) {
          return true
        }
      }
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

const EMERGENCY_ICONS = [
  { label: 'Ambulance', Icon: FaAmbulance },
  { label: 'Fire brigade', Icon: PiFireTruckFill },
  { label: 'Fire', Icon: FaFireAlt },
  { label: 'Accident', Icon: FaCarCrash },
] as const

interface SimulationPartitionProps {
  lane: LaneId
  /** Video chosen in dropdown (editable only when not running) */
  selectedVideo: string
  /** Frozen at Run — stream and label use this so video does not switch mid-run */
  lockedVideo?: string
  state: TrafficState | null
  streamUrl?: string
  streamStartedAt?: number
  partitionRunning?: boolean
  inferenceMode?: 'server' | 'browser'
  model?: string
  partitionError?: string
  surveillanceObservation?: SurveillanceObservation
  simulationRunning?: boolean
  expanded?: boolean
  layoutVisible?: boolean
  onClose?: (lane: LaneId) => void
  usedVideos: string[]
  availableVideos: SimulationVideo[]
  onVideoChange: (lane: LaneId, file: string) => void
}

export default function SimulationPartition({
  lane,
  selectedVideo,
  lockedVideo,
  state,
  streamUrl,
  streamStartedAt,
  partitionRunning = false,
  inferenceMode = 'server',
  model,
  partitionError,
  surveillanceObservation,
  simulationRunning = false,
  expanded = false,
  layoutVisible = true,
  onClose,
  usedVideos,
  availableVideos,
  onVideoChange,
}: SimulationPartitionProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null)
  const latestDetectionsRef = useRef<Record<DetectionSource, BrowserDetection[]>>({
    traffic: [],
    accident: [],
    ambulance: [],
  })
  const vehicleTracksRef = useRef<VehicleTrack[]>([])
  const vehicleTotalsRef = useRef<Record<string, number>>({})
  const trackerSessionIdRef = useRef<string | null>(null)
  const trackingRunRef = useRef<number | undefined>(undefined)
  const inferenceFitRef = useRef<'cover' | 'contain'>('cover')
  const trafficStateRef = useRef<TrafficState | null>(state)
  trafficStateRef.current = state
  const hlsRef = useRef<{ destroy: () => void } | null>(null)
  const livePlayingRef = useRef(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [videoError, setVideoError] = useState(false)
  const [streamLoading, setStreamLoading] = useState(false)
  const [streamStalled, setStreamStalled] = useState(false)
  const [browserInferenceErrors, setBrowserInferenceErrors] = useState<Record<DetectionSource, string | null>>({
    traffic: null,
    accident: null,
    ambulance: null,
  })
  const [inferenceCounts, setInferenceCounts] = useState({
    accident: 0,
    ambulance: 0,
  })

  const activeVideoFile = simulationRunning && lockedVideo ? lockedVideo : selectedVideo
  const showLiveStream = simulationRunning && partitionRunning && Boolean(streamUrl)
  const activeInferenceErrors = (Object.entries(browserInferenceErrors) as Array<[DetectionSource, string | null]>)
    .filter(([, message]) => Boolean(message))
    .map(([source, message]) => `${source}: ${message}`)
    .join(' · ')
  inferenceFitRef.current = expanded ? 'contain' : 'cover'

  // In browser mode, run ONNX inference against the VPS HLS stream. Every lane
  // remains mounted while hidden from the layout so all four feeds keep updating.
  useEffect(() => {
    const video = videoRef.current
    const overlay = overlayCanvasRef.current
    if (
      !video ||
      !overlay ||
      inferenceMode !== 'browser' ||
      !showLiveStream
    ) {
      latestDetectionsRef.current = { traffic: [], accident: [], ambulance: [] }
      if (!showLiveStream) {
        vehicleTracksRef.current = []
        vehicleTotalsRef.current = {}
        trackerSessionIdRef.current = null
        trackingRunRef.current = undefined
      }
      setBrowserInferenceErrors({ traffic: null, accident: null, ambulance: null })
      setInferenceCounts({ accident: 0, ambulance: 0 })
      if (overlay) {
        const context = overlay.getContext('2d')
        context?.clearRect(0, 0, overlay.width, overlay.height)
      }
      return
    }

    if (trackingRunRef.current !== streamStartedAt || !trackerSessionIdRef.current) {
      vehicleTracksRef.current = []
      vehicleTotalsRef.current = {}
      trackerSessionIdRef.current = globalThis.crypto?.randomUUID?.()
        ?? `${lane}-${Date.now()}-${Math.random().toString(36).slice(2)}`
      trackingRunRef.current = streamStartedAt
    }

    let cancelled = false
    const timers = new Set<number>()
    const trafficModel = (model || 'new_car4_with_helmet.pt').replace(/\.pt$/i, '.onnx')
    const modelRuns: Array<{ source: DetectionSource; modelName: string; intervalMs: number }> = [
      { source: 'traffic', modelName: trafficModel, intervalMs: 350 },
    ]
    if (layoutVisible) {
      modelRuns.push(
        { source: 'accident', modelName: 'new_accident_2.onnx', intervalMs: 1000 },
        { source: 'ambulance', modelName: 'new_ambulance_7.onnx', intervalMs: 1000 }
      )
    }

    latestDetectionsRef.current = { traffic: [], accident: [], ambulance: [] }
    setInferenceCounts({ accident: 0, ambulance: 0 })
    setBrowserInferenceErrors({ traffic: null, accident: null, ambulance: null })

    const renderOverlay = () => {
      drawDetections(
        overlay,
        video,
        [
          ...latestDetectionsRef.current.traffic,
          ...latestDetectionsRef.current.accident,
          ...latestDetectionsRef.current.ambulance,
        ],
        inferenceFitRef.current
      )
    }

    const runModel = async (
      source: DetectionSource,
      modelName: string,
      intervalMs: number,
      scratchCanvas: HTMLCanvasElement,
      retryDelay = intervalMs
    ): Promise<void> => {
      if (cancelled) return
      let nextDelay = retryDelay
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        try {
          const modelUrl = `/model-files/${encodeURIComponent(modelName)}`
          const result = await inferVideoFrame(modelUrl, video, scratchCanvas)
          if (cancelled) return

          latestDetectionsRef.current = {
            ...latestDetectionsRef.current,
            [source]: result.detections.map((detection) => ({ ...detection, source })),
          }
          renderOverlay()
          if (source === 'accident' || source === 'ambulance') {
            setInferenceCounts((current) => ({ ...current, [source]: result.detections.length }))
          }
          setBrowserInferenceErrors((current) => ({ ...current, [source]: null }))

          if (source === 'traffic') {
            const vehicleTypes: Record<string, number> = {}
            for (const detection of result.detections) {
              const name = normalizeVehicleType(detection.label)
              if (name) vehicleTypes[name] = (vehicleTypes[name] || 0) + 1
            }
            const isRedSignal = Boolean(trafficStateRef.current?.[`R${lane}`])
            const tracked = updateVehicleTracks(
              vehicleTracksRef.current,
              result.detections,
              Date.now(),
              isRedSignal
            )
            vehicleTracksRef.current = tracked.tracks
            for (const [name, count] of Object.entries(tracked.newVehicleTypes)) {
              vehicleTotalsRef.current[name] = Math.min(
                1000000,
                (vehicleTotalsRef.current[name] || 0) + count
              )
            }
            const latest = latestDetectionsRef.current
            const maxConfidence = (detections: BrowserDetection[]) =>
              detections.reduce((maximum, detection) => Math.max(maximum, detection.confidence), 0)
            const response = await fetch('/api/simulation/traffic-count', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                partition: lane,
                count: result.vehicleCount,
                vehicleTypes,
                trackerSessionId: trackerSessionIdRef.current,
                trackedVehicleTotals: vehicleTotalsRef.current,
                helmetlessCount: tracked.helmetlessCount,
                redLightCount: tracked.redLightCount,
                overspeedCount: tracked.overspeedCount,
                speedBuckets: tracked.speedBuckets,
                avgSpeed: tracked.avgSpeed,
                accidentCount: latest.accident.length,
                accidentConfidence: maxConfidence(latest.accident),
                ambulanceCount: latest.ambulance.length,
                ambulanceConfidence: maxConfidence(latest.ambulance),
              }),
              cache: 'no-store',
            })
            if (!response.ok) {
              const payload = await response.json().catch(() => ({}))
              throw new Error(payload.detail || `Traffic count update failed (${response.status}).`)
            }
          }
          nextDelay = intervalMs
        } catch (error) {
          if (cancelled) return
          latestDetectionsRef.current = { ...latestDetectionsRef.current, [source]: [] }
          renderOverlay()
          if (source === 'accident' || source === 'ambulance') {
            setInferenceCounts((current) => ({ ...current, [source]: 0 }))
          }
          setBrowserInferenceErrors((current) => ({
            ...current,
            [source]: error instanceof Error ? error.message : `${source} ONNX inference failed.`,
          }))
          nextDelay = Math.min(Math.max(intervalMs, nextDelay) * 2, 10_000)
        }
      }
      if (!cancelled) {
        const timer = window.setTimeout(() => {
          timers.delete(timer)
          void runModel(source, modelName, intervalMs, scratchCanvas, nextDelay)
        }, nextDelay)
        timers.add(timer)
      }
    }

    for (const run of modelRuns) {
      void runModel(run.source, run.modelName, run.intervalMs, document.createElement('canvas'))
    }
    return () => {
      cancelled = true
      for (const timer of timers) window.clearTimeout(timer)
      timers.clear()
      const context = overlay.getContext('2d')
      context?.clearRect(0, 0, overlay.width, overlay.height)
    }
  }, [inferenceMode, lane, layoutVisible, model, showLiveStream, streamStartedAt])

  // Pipeline failed or not up yet while simulation is marked running
  useEffect(() => {
    if (!simulationRunning) return
    if (partitionError) {
      setVideoError(true)
      setStreamLoading(false)
      return
    }
    if (!partitionRunning && !streamUrl) {
      setStreamLoading(true)
      setVideoError(false)
    }
  }, [simulationRunning, partitionRunning, streamUrl, partitionError])

  // No stream URL while running → pipeline not ready for this partition
  useEffect(() => {
    if (simulationRunning && partitionRunning && !streamUrl) {
      setVideoError(true)
      setStreamLoading(false)
    }
  }, [simulationRunning, partitionRunning, streamUrl])

  // Preview mode: static MP4 from API
  useEffect(() => {
    if (simulationRunning) return
    const video = videoRef.current
    if (!video) return

    if (hlsRef.current) {
      hlsRef.current.destroy()
      hlsRef.current = null
    }

    video.pause()
    video.src = getSimulationVideoUrl(selectedVideo)
    video.load()
    setIsPlaying(false)
    setVideoError(false)
    setStreamLoading(false)
  }, [simulationRunning, selectedVideo])

  // Live mode: wait for HLS manifest, then autoplay (no extra click)
  useEffect(() => {
    if (!simulationRunning || !partitionRunning || !streamUrl) {
      setStreamLoading(false)
      return
    }

    const video = videoRef.current
    if (!video) return

    let cancelled = false
    const isCancelled = () => cancelled
    setStreamLoading(true)
    setVideoError(false)
    setStreamStalled(false)

    livePlayingRef.current = false
    const onPlaying = () => {
      if (cancelled) return
      livePlayingRef.current = true
      setStreamLoading(false)
      setStreamStalled(false)
      setIsPlaying(true)
    }

    const playNativeHls = () => {
      video.src = streamUrl
      video.addEventListener('playing', onPlaying, { once: true })
      void video.play().catch(() => {
        /* autoplay may need muted — already muted */
      })
    }

    const stallTimer = window.setTimeout(() => {
      if (!cancelled && !livePlayingRef.current) {
        setStreamStalled(true)
      }
    }, 90_000)

    const startLive = async () => {
      const ready = await waitForLivePlaylist(streamUrl, isCancelled)
      if (cancelled) return
      if (!ready) {
        setVideoError(true)
        setStreamLoading(false)
        return
      }

      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }

      let HlsCtor: typeof import('hls.js').default | null = null
      try {
        HlsCtor = (await import('hls.js')).default
      } catch {
        HlsCtor = null
      }
      if (cancelled) return

      video.addEventListener('playing', onPlaying)

      if (HlsCtor?.isSupported()) {
        const player = new HlsCtor({
          enableWorker: true,
          lowLatencyMode: true,
          liveSyncDurationCount: 2,
          liveMaxLatencyDurationCount: 5,
          maxLiveSyncPlaybackRate: 1.5,
          manifestLoadingTimeOut: 20_000,
          manifestLoadingMaxRetry: 12,
          levelLoadingMaxRetry: 6,
          fragLoadingMaxRetry: 6,
        })
        hlsRef.current = player
        player.loadSource(`${streamUrl}?run=${streamStartedAt ?? Date.now()}`)
        player.attachMedia(video)
        player.on(HlsCtor.Events.MANIFEST_PARSED, () => {
          if (cancelled) return
          void video.play().catch(() => undefined)
        })
        let fatalRetries = 0
        player.on(HlsCtor.Events.ERROR, (_event: string, data) => {
          if (cancelled || !data.fatal) return
          if (data.type === HlsCtor!.ErrorTypes.NETWORK_ERROR && fatalRetries < 8) {
            fatalRetries += 1
            player.startLoad()
            return
          }
          if (data.type === HlsCtor!.ErrorTypes.MEDIA_ERROR && fatalRetries < 4) {
            fatalRetries += 1
            player.recoverMediaError()
            return
          }
          setVideoError(true)
          setStreamLoading(false)
        })
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        playNativeHls()
      } else {
        setVideoError(true)
        setStreamLoading(false)
      }
    }

    void startLive()

    return () => {
      cancelled = true
      window.clearTimeout(stallTimer)
      video.removeEventListener('playing', onPlaying)
      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }
      // Do not clear video.src here — React strict mode remount caused blank panels
    }
  }, [simulationRunning, partitionRunning, streamUrl, streamStartedAt])

  const togglePlay = useCallback(async () => {
    if (simulationRunning) return
    const video = videoRef.current
    if (!video || videoError) return
    try {
      if (video.paused) {
        await video.play()
        setIsPlaying(true)
      } else {
        video.pause()
        setIsPlaying(false)
      }
    } catch {
      setIsPlaying(false)
    }
  }, [simulationRunning, videoError])

  const reloadVideo = useCallback(() => {
    if (simulationRunning) return
    const video = videoRef.current
    if (!video) return
    video.pause()
    video.currentTime = 0
    video.load()
    setIsPlaying(false)
    setVideoError(false)
  }, [simulationRunning])

  const handleSelect = (file: string) => {
    if (simulationRunning) return
    if (usedVideos.includes(file) && file !== selectedVideo) return
    onVideoChange(lane, file)
  }

  const trafficCount =
    state && typeof state[`T${lane}`] === 'number' ? (state[`T${lane}`] as number) : null
  const heavyTraffic = trafficCount !== null && trafficCount > 5

  const selectValue = activeVideoFile
  const videoFrameSize = expanded
    ? 'max-w-none h-[clamp(320px,68vh,760px)]'
    : 'max-w-[500px] h-[300px]'
  const partitionSize = expanded ? 'min-h-[calc(100vh-190px)]' : 'h-full'
  const partitionContentLayout = expanded
    ? 'flex min-h-[calc(100vh-280px)] flex-col gap-4'
    : 'flex flex-1 flex-col gap-4 lg:flex-row'

  return (
    <div
      aria-hidden={layoutVisible ? undefined : true}
      style={layoutVisible ? undefined : {
        position: 'fixed',
        left: '-12000px',
        top: 0,
        width: 500,
        height: 300,
        opacity: 0,
        pointerEvents: 'none',
      }}
      className={`bg-[#131314] border-r border-b border-[#3c4043] p-3 ${partitionSize} flex flex-col gap-2`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h2 className="text-sm font-medium text-[#202124] dark:text-[#e8eaed]">
            Camera {lane}
          </h2>
          <span className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-sm text-[#5f6368] dark:text-[#9aa0a6] bg-[#f8f9fa] dark:bg-[#060606] border-[#dadce0] dark:border-[#3c4043]">
            Traffic:{' '}
            <span className="font-semibold text-[#1a73e8] dark:text-[#8ab4f8] tabular-nums">
              {trafficCount ?? '—'}
            </span>
          </span>
          {heavyTraffic && (
            <span className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-sm text-[#5f6368] dark:text-[#9aa0a6] bg-[#f8f9fa] dark:bg-[#292a2d] border-[#dadce0] dark:border-[#3c4043]">
              <FiAlertTriangle className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
              Heavy traffic
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <label
            className={`flex items-center gap-2 text-xs ${
              simulationRunning
                ? 'text-[#9aa0a6] dark:text-[#80868b] cursor-not-allowed'
                : 'text-[#5f6368] dark:text-[#9aa0a6]'
            }`}
          >
            <span className="whitespace-nowrap">Video</span>
            <select
              value={selectValue}
              disabled={simulationRunning}
              onChange={(e) => handleSelect(e.target.value)}
              className={`text-sm rounded border px-2 py-1.5 min-w-[140px] focus:outline-none focus:ring-2 focus:ring-[#1a73e8]/40 ${
                simulationRunning
                  ? 'cursor-not-allowed border-[#e8eaed] dark:border-[#3c4043] bg-[#f1f3f4] dark:bg-[#2d2e31] text-[#9aa0a6] dark:text-[#80868b] opacity-90'
                  : 'border-[#dadce0] dark:border-[#3c4043] bg-white dark:bg-[#35363a] text-[#202124] dark:text-[#e8eaed]'
              }`}
            >
              {availableVideos.length === 0 ? (
                <option disabled>No videos available</option>
              ) : (
                availableVideos.map((v: SimulationVideo) => {
                  const taken =
                    !simulationRunning &&
                    usedVideos.includes(v.file) &&
                    v.file !== selectedVideo
                  return (
                    <option key={v.id} value={v.file} disabled={taken}>
                      {v.label}
                      {taken ? ' (in use)' : ''}
                    </option>
                  )
                })
              )}
            </select>
          </label>
          <button
            type="button"
            onClick={reloadVideo}
            disabled={simulationRunning}
            className={`inline-flex items-center justify-center w-9 h-9 rounded-md border ${PANEL_BORDER} text-[#5f6368] dark:text-[#9aa0a6] transition-colors ${
              simulationRunning
                ? 'opacity-50 cursor-not-allowed'
                : 'hover:bg-[#f1f3f4] dark:hover:bg-[#3c4043]'
            }`}
            title="Reload video from start"
            aria-label="Reload video from start"
          >
            <IoMdRefresh className="w-5 h-5" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={() => onClose(lane)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#3c4043] bg-[#1b1c1e] text-[#9aa0a6] transition-colors hover:border-[#7a3434] hover:bg-[#351b1b] hover:text-[#f28b82] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8ab4f8]"
              title={`Remove Camera ${lane} from layout`}
              aria-label={`Remove Camera ${lane} from layout`}
            >
              <FiX className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className={partitionContentLayout}>
        <div className={`relative w-full ${videoFrameSize} shrink-0 mx-auto lg:mx-0 rounded-lg overflow-hidden bg-[#111827] border border-[#dadce0] dark:border-[#3c4043]`}>
          <video
            ref={videoRef}
            className={`w-full h-full ${expanded ? 'object-contain' : 'object-cover'}`}
            playsInline
            autoPlay={showLiveStream}
            loop={!showLiveStream}
            preload="metadata"
            muted
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onError={() => {
              // Clearing src when switching preview ↔ live can fire spurious errors
              if (simulationRunning && streamUrl) return
              setVideoError(true)
              setIsPlaying(false)
              setStreamLoading(false)
            }}
          />
          {inferenceMode === 'browser' && showLiveStream && (
            <canvas
              ref={overlayCanvasRef}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
          )}
          {streamLoading && simulationRunning && !videoError && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/50 text-sm text-white px-4 text-center">
              {partitionRunning ? 'Starting live stream…' : 'Starting camera pipeline…'}
            </div>
          )}

          {streamStalled && simulationRunning && !videoError && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/60 text-sm text-amber-200 px-4 text-center">
              Stream is slow to start. Wait or check{' '}
              <code className="text-xs">docker compose logs ml-service</code>.
            </div>
          )}

          {videoError ? (
            <div className="absolute inset-0 flex items-center justify-center bg-black/70 text-sm text-[#f28b82] px-4 text-center">
              {partitionError
                ? `Camera pipeline failed: ${partitionError}`
                : 'Could not load live stream. Ensure ml_service is running, rebuild the image after dependency changes, and wait for detection to start.'}
            </div>
          ) : !simulationRunning ? (
            <button
              type="button"
              onClick={togglePlay}
              className="absolute inset-0 flex items-center justify-center bg-black/30 hover:bg-black/40 transition-colors group"
              aria-label={isPlaying ? 'Pause video' : 'Play video'}
            >
              <span
                className={`flex items-center justify-center w-16 h-16 rounded-full bg-white/90 text-[#1a73e8] shadow-lg transition-transform group-hover:scale-105 ${
                  isPlaying ? 'opacity-0 group-hover:opacity-100' : 'opacity-100'
                }`}
              >
                {isPlaying ? (
                  <FiPause className="w-8 h-8" />
                ) : (
                  <FiPlay className="w-8 h-8 ml-1" />
                )}
              </span>
            </button>
          ) : null}
          {activeInferenceErrors && showLiveStream && !videoError && (
            <div className="absolute bottom-2 left-2 right-2 rounded border border-[#f28b82]/50 bg-black/75 px-2 py-1 text-xs text-[#f28b82]">
              ONNX inference: {activeInferenceErrors}
            </div>
          )}
        </div>

        <div className="flex-1 flex items-center justify-center gap-3 min-w-0">
          <div className={`gcloud-card !bg-[#131314] p-3 max-w-[100px] border ${PANEL_BORDER}`}>
            <SignalLanePanel lane={lane} state={state} compact />
          </div>
          <div className="flex flex-col items-center justify-center gap-3 shrink-0">
            {EMERGENCY_ICONS.map(({ label, Icon }) => {
              const observationIsFresh = Boolean(surveillanceObservation && Date.now() - surveillanceObservation.capturedAt < 10_000)
              const active = label === 'Accident'
                ? inferenceCounts.accident > 0 || (observationIsFresh && (surveillanceObservation?.accidentCount ?? 0) > 0)
                : label === 'Ambulance'
                  ? inferenceCounts.ambulance > 0 || (observationIsFresh && (surveillanceObservation?.ambulanceCount ?? 0) > 0)
                  : false
              const activeClass = label === 'Accident'
                ? 'border-[#f28b82]/70 bg-[#f28b82]/15 shadow-[0_0_14px_rgba(242,139,130,0.32)]'
                : 'border-[#8ab4f8]/70 bg-[#8ab4f8]/15 shadow-[0_0_14px_rgba(138,180,248,0.32)]'
              const iconClass = label === 'Accident' ? 'text-[#f28b82]' : 'text-[#8ab4f8]'
              return (
              <button
                key={label}
                type="button"
                disabled
                aria-label={label}
                aria-pressed={active}
                className={`group relative flex items-center justify-center rounded-xl border p-2 transition-colors ${PANEL_BORDER} cursor-default ${active ? activeClass : ''}`}
              >
                <Icon className={`w-5 h-5 ${active ? iconClass : 'text-[#9aa0a6] dark:text-[#80868b]'}`} />
                <span
                  className={`pointer-events-none absolute left-full ml-2 z-10 whitespace-nowrap rounded px-2 py-0.5 text-[12px] font-medium text-[#202124] dark:text-[#e8eaed] bg-white dark:bg-black border opacity-0 transition-opacity group-hover:opacity-100 ${PANEL_BORDER}`}
                >
                  {label}
                </span>
              </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
