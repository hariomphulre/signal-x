'use client'

import { useRef, useState } from 'react'
import { TileLayer } from 'react-leaflet'

const cartoKey = process.env.NEXT_PUBLIC_CARTO_API_KEY?.trim()
const osmUrl = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const osmAttribution = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
const cartoAttribution = `${osmAttribution} &copy; <a href="https://carto.com/attributions">CARTO</a>`

/** Use CARTO when configured and fall back to standard OSM tiles on errors. */
export default function MapBasemap({ dark = true }: { dark?: boolean }) {
  const [useCarto, setUseCarto] = useState(Boolean(cartoKey) && dark)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const tiles = useRef({ loaded: 0, failed: 0 })

  return (
    <>
      <TileLayer
        key={`${useCarto ? 'carto' : 'osm'}-${attempt}`}
        url={useCarto
          ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(cartoKey!)}`
          : osmUrl}
        attribution={useCarto ? cartoAttribution : osmAttribution}
        subdomains={useCarto ? 'abcd' : 'abc'}
        maxZoom={20}
        maxNativeZoom={useCarto ? 20 : 19}
        className={!useCarto && dark ? 'osm-dark-basemap' : undefined}
        eventHandlers={{
          loading: () => { tiles.current = { loaded: 0, failed: 0 } },
          tileload: () => { tiles.current.loaded++ },
          tileerror: () => {
            tiles.current.failed++
            if (useCarto) setUseCarto(false)
          },
          load: () => setFailed(!useCarto && tiles.current.failed > 0 && tiles.current.loaded === 0),
        }}
      />
      {failed && (
        <div
          className="absolute bottom-8 left-2 z-[1000] rounded bg-[#131314] px-3 py-2 text-xs text-white"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          role="status"
        >
          Map tiles could not be loaded.{' '}
          <button type="button" className="underline" onClick={() => {
            setFailed(false)
            setAttempt((value) => value + 1)
          }}>Retry</button>
        </div>
      )}
    </>
  )
}
