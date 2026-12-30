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

export function useSurveillanceRealtime(onObservation?: (event: SurveillanceObservation) => void) {
  const [lanes, setLanes] = useState<SurveillanceLanes>({});
  const [connected, setConnected] = useState(false);
  const [lastEvent, setLastEvent] = useState<SurveillanceObservation | null>(null);
  const callbackRef = useRef(onObservation);
  callbackRef.current = onObservation;

  useEffect(() => {
    let stopped = false;
    let retryTimer: number | undefined;
    let callbackTimer: number | undefined;
    let callbackEvent: SurveillanceObservation | null = null;
    let socket: WebSocket | null = null;
    let attempt = 0;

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
        });
        if (!ticketResponse.ok) throw new Error(`Realtime ticket request returned ${ticketResponse.status}.`);
        const ticketPayload = await ticketResponse.json();
        if (stopped || typeof ticketPayload.ticket !== 'string') return;
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        socket = new WebSocket(`${protocol}//${window.location.host}/ws/surveillance?ticket=${encodeURIComponent(ticketPayload.ticket)}`);
        socket.onopen = () => {
          attempt = 0;
          setConnected(true);
        };
        socket.onmessage = (message) => {
          try {
            const payload = JSON.parse(String(message.data)) as Record<string, unknown>;
            if (payload.type === 'surveillance.snapshot') {
              const next: SurveillanceLanes = {};
              if (Array.isArray(payload.lanes)) {
                for (const lane of payload.lanes) {
                  if (isObservation(lane)) next[lane.partition as 1 | 2 | 3 | 4] = lane;
                }
              }
              setLanes((current) => {
                const merged = { ...next };
                for (const [laneKey, currentEvent] of Object.entries(current)) {
                  const lane = Number(laneKey) as 1 | 2 | 3 | 4;
                  if (currentEvent && (!merged[lane] || merged[lane]!.capturedAt < currentEvent.capturedAt)) {
                    merged[lane] = currentEvent;
                  }
                }
                return merged;
              });
              return;
            }
            if (!isObservation(payload)) return;
            const observation = payload as SurveillanceObservation;
            setLanes((current) => {
              const lane = observation.partition as 1 | 2 | 3 | 4;
              if (current[lane] && current[lane]!.capturedAt > observation.capturedAt) return current;
              return { ...current, [lane]: observation };
            });
            setLastEvent(observation);
            callbackEvent = observation;
            if (callbackTimer === undefined) {
              callbackTimer = window.setTimeout(() => {
                callbackTimer = undefined;
                if (callbackEvent) callbackRef.current?.(callbackEvent);
              }, 1200);
            }
          } catch {
            // Ignore malformed messages and let the next valid event replace them.
          }
        };
        socket.onclose = () => {
          setConnected(false);
          scheduleRetry();
        };
        socket.onerror = () => socket?.close();
      } catch {
        setConnected(false);
        scheduleRetry();
      }
    };

    void connect();
    const freshnessTimer = window.setInterval(() => {
      setLanes((current) => Object.keys(current).length ? { ...current } : current);
    }, 5000);
    return () => {
      stopped = true;
      window.clearInterval(freshnessTimer);
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      if (callbackTimer !== undefined) window.clearTimeout(callbackTimer);
      socket?.close();
    };
  }, []);

  return { lanes, connected, lastEvent };
}
