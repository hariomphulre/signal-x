'use client';

import type { SurveillanceLanes } from '@/hooks/useSurveillanceRealtime';
import { useEffect, useState } from 'react';

interface Props {
  lanes: SurveillanceLanes;
  connected: boolean;
  className?: string;
}

export default function SurveillanceLiveSummary({ lanes, connected, className = '' }: Props) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className={`rounded-lg border border-[#3c4043] bg-[#17181a] p-3 ${className}`} aria-label="Live surveillance detections">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-[#e8eaed]">Live surveillance</h2>
        <span className={`inline-flex items-center gap-1.5 text-xs ${connected ? 'text-[#81c995]' : 'text-[#9aa0a6]'}`}>
          <span className={`h-2 w-2 rounded-full ${connected ? 'bg-[#81c995]' : 'bg-[#9aa0a6]'}`} />
          {connected ? 'Connected' : 'Reconnecting'}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {([1, 2, 3, 4] as const).map((lane) => {
          const event = lanes[lane];
          const fresh = event && now - event.capturedAt < 10_000;
          return (
            <div key={lane} className="rounded-md border border-[#303134] bg-[#202124] px-3 py-2">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-[#e8eaed]">Camera {lane}</span>
                <span className={fresh ? 'text-[#81c995]' : 'text-[#9aa0a6]'}>{fresh ? 'Live' : 'No recent update'}</span>
              </div>
              {event ? (
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#bdc1c6]">
                  <span>Vehicles {event.vehicleCount}</span>
                  <span className={event.accidentCount ? 'text-[#f28b82]' : ''}>Accidents {event.accidentCount}</span>
                  <span className={event.ambulanceCount ? 'text-[#8ab4f8]' : ''}>Ambulance {event.ambulanceCount}</span>
                  <span className="text-[#80868b]">{new Date(event.capturedAt).toLocaleTimeString()}</span>
                </div>
              ) : (
                <p className="text-[11px] text-[#80868b]">Waiting for camera observations</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
