'use client';

import { useEffect, useRef, useState } from 'react';
import type { SurveillanceObservation } from '@/lib/surveillance';
import { readAuthSession } from '@/lib/authSession';

export type SurveillanceLanes = Partial<Record<1 | 2 | 3 | 4, SurveillanceObservation>>;

function isObservation(value: unknown): value is SurveillanceObservation {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<SurveillanceObservation>;
  return typeof event.eventId === 'string' &&
    typeof event.partition === 'number' && event.partition >= 1 && event.partition <= 4 &&
    typeof event.capturedAt === 'number';
}

export function useSurveillanceRealtime(
  onObservation?: (event: SurveillanceObservation) => void | Promise<void>,
  signalCode?: string,
) {
  const normalizedSignalCode = signalCode?.trim().toUpperCase() || null;
  const [lanes, setLanes] = useState<SurveillanceLanes>({});
  const [connected, setConnected] = useState(false);
  const callbackRef = useRef(onObservation);
  const signalCodeRef = useRef<string | null>(normalizedSignalCode);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const pollNowRef = useRef<(() => void) | null>(null);
  const prevSignalRef = useRef<string | null>(normalizedSignalCode);
  callbackRef.current = onObservation;
  signalCodeRef.current = normalizedSignalCode;

  useEffect(() => {
    if (prevSignalRef.current === normalizedSignalCode) return;
    prevSignalRef.current = normalizedSignalCode;
    seenEventIdsRef.current.clear();
    setLanes({});
    pollNowRef.current?.();
  }, [normalizedSignalCode]);

  useEffect(() => {
    let stopped = false;
    let retryTimer: number | undefined;
    let callbackTimer: number | undefined;
    let fallbackTimer: number | undefined;
    let fallbackInterval: number | undefined;
    let callbackEvent: SurveillanceObservation | null = null;
    let callbackInProgress = false;
    let socket: WebSocket | null = null;
    let attempt = 0;
    let pollInProgress = false;
    const seenEventIds = seenEventIdsRef.current;

    const rememberEvent = (eventId: string) => {
      if (seenEventIds.has(eventId)) return false;
      seenEventIds.add(eventId);
      if (seenEventIds.size > 500) {
        const oldest = seenEventIds.values().next().value;
        if (oldest) seenEventIds.delete(oldest);
      }
      return true;
    };

    const scheduleCallback = () => {
      if (stopped || callbackTimer !== undefined || callbackInProgress || !callbackEvent) return;
      callbackTimer = window.setTimeout(async () => {
        callbackTimer = undefined;
        const event = callbackEvent;
        callbackEvent = null;
        if (stopped || !event) return;

        callbackInProgress = true;
        try {
          await callbackRef.current?.(event);
        } catch (error) {
          console.error('Surveillance realtime refresh failed:', error);
        } finally {
          callbackInProgress = false;
          // Coalesce events that arrived while the previous API refresh ran.
          // This prevents slow production reads from invalidating each other.
          if (!stopped && callbackEvent) scheduleCallback();
        }
      }, 0);
    };

    const receiveObservation = (value: unknown) => {
      if (stopped) return;
      if (!isObservation(value)) return;
      const observation = value;
      const selectedSignal = signalCodeRef.current;
      if (selectedSignal && observation.signalCode?.toUpperCase() !== selectedSignal) return;
      const lane = observation.partition as 1 | 2 | 3 | 4;
      setLanes((current) => {
        if (current[lane] && current[lane]!.capturedAt > observation.capturedAt) return current;
        return { ...current, [lane]: observation };
      });

      if (!rememberEvent(observation.eventId)) return;
      callbackEvent = observation;
      scheduleCallback();
    };

    const pollRecentObservations = async () => {
      if (stopped || pollInProgress) return;
      const session = readAuthSession();
      if (!session?.sessionId) return;
      pollInProgress = true;
      try {
        const selectedSignal = signalCodeRef.current;
        const query = new URLSearchParams({ limit: '100' });
        if (selectedSignal) query.set('signalCode', selectedSignal);
        const response = await fetch(`/api/surveillance/observations?${query.toString()}`, {
          headers: { 'X-Session-Id': session.sessionId },
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) return;
        const payload = await response.json();
        if (stopped || !Array.isArray(payload?.data)) return;
        payload.data
          .filter(isObservation)
          .sort((left: SurveillanceObservation, right: SurveillanceObservation) => left.capturedAt - right.capturedAt)
          .forEach(receiveObservation);
      } catch {
        // Keep reconnecting; the next polling interval can recover from transient DB/API failures.
      } finally {
        pollInProgress = false;
      }
    };
    pollNowRef.current = () => {
      void pollRecentObservations();
    };

    const startObservationPolling = (intervalMs = 3000) => {
      if (stopped || fallbackInterval !== undefined) return;
      void pollRecentObservations();
      fallbackInterval = window.setInterval(() => void pollRecentObservations(), intervalMs);
    };

    const stopFallbackPolling = () => {
      if (fallbackTimer !== undefined) window.clearTimeout(fallbackTimer);
      fallbackTimer = undefined;
      if (fallbackInterval !== undefined) window.clearInterval(fallbackInterval);
      fallbackInterval = undefined;
    };

    const reconcileWhenVisible = () => {
      if (document.visibilityState === 'visible') void pollRecentObservations();
    };
    document.addEventListener('visibilitychange', reconcileWhenVisible);

    const scheduleRetry = () => {
      if (stopped || retryTimer !== undefined) return;
      const delay = Math.min(500 * (2 ** attempt), 15_000);
      attempt += 1;
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (stopped) return;
      try {
        const session = readAuthSession();
        if (!session?.sessionId) throw new Error('No active Signal-X session.');
        const ticketResponse = await fetch('/api/surveillance/ws-ticket', {
          method: 'POST',
          headers: { 'X-Session-Id': session.sessionId },
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        });
        if (!ticketResponse.ok) throw new Error(`Realtime ticket request returned ${ticketResponse.status}.`);
        const ticketPayload = await ticketResponse.json();
        if (stopped || typeof ticketPayload.ticket !== 'string') return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const configuredUrl = process.env.NEXT_PUBLIC_SURVEILLANCE_WS_URL?.trim();
        const defaultOrigin = process.env.NODE_ENV === 'development'
          ? `${protocol}//${window.location.hostname}:8080`
          : `${protocol}//${window.location.host}`;
        const websocketUrl = new URL(configuredUrl || `${defaultOrigin}/ws/surveillance`);
        websocketUrl.searchParams.set('ticket', ticketPayload.ticket);
        socket = new WebSocket(websocketUrl.toString());
        fallbackTimer = window.setTimeout(() => startObservationPolling(), 5000);
        socket.onopen = () => {
          if (stopped) return;
          attempt = 0;
          stopFallbackPolling();
          // Redis Pub/Sub is transient; reconcile against durable PostgreSQL
          // data while connected so other devices recover missed messages.
          startObservationPolling(3000);
          setConnected(true);
        };
        socket.onmessage = (message) => {
          try {
            const payload = JSON.parse(String(message.data)) as Record<string, unknown>;
            if (payload.type === 'surveillance.snapshot') {
              if (Array.isArray(payload.lanes)) {
                payload.lanes
                  .filter(isObservation)
                  .sort((left: SurveillanceObservation, right: SurveillanceObservation) => left.capturedAt - right.capturedAt)
                  .forEach(receiveObservation);
              }
              return;
            }
            receiveObservation(payload);
          } catch {
            // Ignore malformed messages and let the next valid event replace them.
          }
        };
        socket.onclose = () => {
          if (stopped) return;
          stopFallbackPolling();
          setConnected(false);
          startObservationPolling();
          scheduleRetry();
        };
        socket.onerror = () => socket?.close();
      } catch {
        if (stopped) return;
        setConnected(false);
        startObservationPolling();
        scheduleRetry();
      }
    };

    void connect();
    return () => {
      stopped = true;
      pollNowRef.current = null;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      if (callbackTimer !== undefined) window.clearTimeout(callbackTimer);
      stopFallbackPolling();
      document.removeEventListener('visibilitychange', reconcileWhenVisible);
      socket?.close();
    };
  }, []);

  return { lanes, connected };
}
