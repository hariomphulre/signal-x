# Signal-X

Advanced Traffic Control, Surveillance and Emergency Response System

Website: [signal-x.hariomphulre.tech](https://signal-x.hariomphulre.tech)

> Signal-X is built for government use only. Access is restricted to authorised officials, operators and emergency drivers. Guests get a read-only view.

---

## Table of Contents

0. [Overview](#0-overview)
1. [Why](#1-why)
2. [What](#2-what)
3. [How](#3-how)
4. [System Architecture](#4-system-architecture)
5. [Results](#5-results)

---

## 0. Overview

Signal-X connects a camera at a traffic signal to a government dashboard. An ML model watches the road, a density-based algorithm runs the signal, and emergency vehicles get a green path before they arrive.

| Area | Summary |
|------|---------|
| Traffic control | Green time and countdown set from live vehicle density per lane |
| Surveillance | Vehicle type, number plate, helmet, speed, triple riding, red-light jump, accident, fire, ambulance and fire brigade detection |
| Emergency response | Nearest-hospital routing, automatic green corridor, SMS alert to hospital |
| Enforcement | Automatic challan with photo proof and full challan history |
| Analytics | Dashboards for signal, city, state and national level |
| Security | Fingerprint login, role-based access, session control, audit logs |
| Deployment | Docker on a single VPS, images built and deployed by GitHub Actions |

---

## 1. Why

- **Fixed-timer signals waste time.** Signals run on a set timer whatever the traffic. Empty lanes get green while packed lanes wait. This causes long jams, wasted fuel and higher emissions.
- **Violations go unchecked.** No helmet, triple riding, red-light jumping and over-speeding are common. Police cannot cover every signal.
- **Emergency vehicles get stuck.** Ambulances and fire engines lose minutes in jams and at red lights.
- **Data is scattered.** Violation and accident records sit in separate places, so tracing a vehicle or building a report is slow and manual.

---

## 2. What

### Main features

1. **Multi-level dashboard** for each signal, city, state and all of India.
2. **Real-time surveillance**: vehicle type, number plate (OCR), helmet, speed, triple riding, red-light jump, accident, fire, ambulance and fire brigade detection.
3. **Accident response**: automatic report with proof (frames and vehicle info) and an SMS alert to the nearest hospital.
4. **Density-based signal algorithm**: busiest lane goes first, dynamic countdown, emergency pre-emption.
5. **Surveillance logs** with vehicle details and images.
6. **Challan records**: automatic challan generation with full history per vehicle.
7. **Ambulance driver role**: pick the nearest hospital on a live map, get the best route, and signals ahead turn green before arrival.
8. **Manual signal control** from the website for special events such as VIP or PM convoys.
9. **IAM**: roles and user management with scope from national down to a single signal.
10. **Session tracking** for every user, with admin revoke.
11. **Thief vehicle tracking**: search a plate to see the latest signal crossed, direction and time.
12. **Fingerprint authentication** using WebAuthn passkeys, plus QR login from a phone.
13. **User activity and audit logs.**

### Website pages

| Page | Purpose |
|------|---------|
| Analytics | National, state, city and signal dashboards |
| Simulation | Live four-lane video with detections and signal state |
| Logs and Images | Detected vehicles with photos, plate, speed and helmet status |
| Accident Reports | Accident list with severity, vehicles and media |
| Challan Records | Challans by vehicle, status, location and date |
| Emergency Route | Traffic controller view with manual override |
| Ambulance Driver and Fire Brigade | Hospital or station selection, live route and green corridor |
| IAM | Users, roles and location scope |
| Sessions and Audit Logs | Active sessions, revoke, action history |
| Login, QR Login, Security Settings | Passkey and QR sign-in, device binding |

---

## 3. How

### 3.1 System design

Signal-X is split into small services so that heavy work (video and ML) never blocks the web app, and live data reaches browsers in under a second.

| Service | Runtime | Responsibility |
|---------|---------|----------------|
| `nginx` | Nginx | Single public gateway. Routes `/api`, `/ws`, `/ml`, `/streams`, `/emergency` and `/socket.io` to the right container. Passes HLS and WebSocket traffic through. |
| `frontend` | Next.js, React | Government web app: dashboards, maps, live video, forms |
| `backend` | Next.js API (Node.js) | REST API for logs, challans, accidents, analytics, IAM, sessions, audit and SMS |
| `ml-service` | FastAPI, Ultralytics YOLO, OpenCV | Runs one detector process per lane, writes lane counts, runs the signal algorithm |
| `worker-service` | Node.js | Reads signal state every 500 ms and publishes it to Redis |
| `websocket-service` | Node.js, `ws` | Fans live analytics out to browsers on `/ws/analytics` |
| `emergency-backend` | Express, Socket.IO | A* routing, green corridor, manual override, live simulation state |
| `mediamtx` | MediaMTX | RTSP and HLS gateway for camera ingest |
| `postgres` | PostgreSQL 16 | Users, passkeys, sessions, vehicle logs, challans, accidents, audit logs |
| `redis` | Redis 7 | Cache, auth challenges, session mirror, pub/sub for live stats |

**Live data path**

```
Camera -> ML service (YOLO) -> traffic.json -> Worker -> Redis pub/sub -> WebSocket service -> Browser
                                    |
                                    +-> Signal algorithm -> LED / LCD (GPIO on Raspberry Pi)
```

- The ML service writes vehicle counts per lane (`T1` to `T4`) to `traffic.json` every 0.5 s, using a file lock so writers never corrupt each other.
- The worker publishes changes to the Redis channel `simulation:stats`. The WebSocket service subscribes and broadcasts to every connected browser.
- New browsers get the latest snapshot on connect, so the dashboard is never blank.

**Data design**

- PostgreSQL tables: `vehicle_logs`, `vehicle_rc_details`, `vehicle_challan_details`, `accidents`, `accident_vehicles`, `accident_media`, `vehicle_images`, `users`, `passkeys`, `user_sessions`, `iam_roles`, `audit_logs`.
- Indexes on detection time, location, plate number, challan status, violation type and due date keep log and challan searches fast.
- Schema changes are versioned SQL files in `postgres/migrations`, applied by a `db-migrate` container before the backend starts.

### 3.2 Real-time surveillance (ML pipeline)

This is the equivalent of "proctoring" for roads: every vehicle is watched, tracked and checked against rules, with proof saved.

1. **Capture.** A Raspberry Pi camera at the signal publishes RTSP video. MediaMTX exposes four partitions (`partition1` to `partition4`), one per lane.
2. **Detect and track.** A custom-trained YOLO model finds bike, car, bus, truck, helmet and licence plate. Tracking gives each vehicle an ID. Inference runs on every third frame; the video keeps streaming at 15 fps with the latest boxes drawn on top.
3. **Specialised models.** Separate models handle accidents and ambulance or fire brigade detection (`new_accident_*.pt`, `new_ambulance_*.pt`).
4. **Speed.** Time taken by a tracked vehicle to cross a marked 10 m stretch gives speed in km/h.
5. **Helmet and plate matching.** Helmet and plate boxes are matched to the nearest tracked vehicle. Plate crops are read with Google Cloud Vision OCR.
6. **Accident handling.** An accident is tracked across frames. Frames, vehicle IDs, confidence and duration are saved as an accident summary, and an SMS goes to the hospital through Twilio.
7. **Live video.** FFmpeg encodes frames to H.264 and writes HLS segments of 0.5 s. The browser plays them with `hls.js` through Nginx.
8. **Storage.** Each detection is saved as a vehicle log with image proof. Violations feed the challan system.

### 3.3 Density-based traffic signal

Implemented in `ml_service/traffic_signal_simulation/simulation.py`.

- Lanes are sorted by vehicle count, busiest first.
- Green time = 2 seconds per vehicle, capped at 30 seconds.
- Yellow lasts 3 seconds.
- Each lane gets a live countdown (`C1` to `C4`) shown on the website and on the LED and LCD hardware.
- If an ambulance flag (`A1` to `A4`) is set, that lane turns green and all others go red until the flag clears. Normal cycling then resumes.

### 3.4 Emergency response

Implemented in `emergency-backend`.

- **Routing.** Modified A* with a weighted cost:

  `cost = distance + (traffic x 0.8) + (signal wait x 1.2) + (congestion trend x 0.5) + (blockage risk x 2.0)`

  Signal wait is weighted at 30% for emergency vehicles, since they can move through a red with care.
- **Green corridor.** Any intersection that is on the route and within 1 km of the vehicle is set to all-green. When the vehicle moves past, the saved signal state is restored.
- **Re-routing.** The route is re-checked about every 1.5 seconds so it follows changing traffic.
- **Manual override.** A traffic controller can set green, red, extend green or emergency on any intersection, for example during a convoy.
- **Alerts.** On a detected accident, Twilio sends an SMS with the location to the hospital.
- **Roles.** Ambulance and fire brigade drivers sign in on their own pages and get the live map and route.

### 3.5 Security and IAM

- **Passkeys (WebAuthn).** Fingerprint or device login using `@simplewebauthn`. Challenges are stored in Redis.
- **QR login.** A phone with an enrolled passkey approves a desktop login by QR code.
- **Bot protection.** Cloudflare Turnstile gate on sign-in, plus a signed gate cookie.
- **RBAC with location scope.** Roles carry a scope of `national`, `state`, `city` or `square`, so an officer only sees data inside their area.
- **Sessions.** Stored in PostgreSQL and mirrored in Redis. Admins see active sessions and can revoke any of them.
- **Audit logs.** Every sensitive action is recorded with user, resource and origin.
- **Guest mode.** Read-only access to live maps and traffic.

### 3.6 Production

| Topic | Approach |
|-------|----------|
| Hosting | One VPS (8 vCPU, 16 GB RAM) running Docker Compose |
| Images | Seven custom images: nginx, ml-service, worker-service, websocket-service, backend, emergency-backend, frontend |
| CI/CD | GitHub Actions on push to the `deploy` branch builds and pushes images to GitHub Container Registry (GHCR), copies config to the VPS over SCP, then pulls images and restarts containers over SSH |
| Edge and network | Cloudflare provides DNS, TLS, WAF and DDoS protection in front of Nginx |
| Reliability | `restart: unless-stopped` on every service, health checks on PostgreSQL and Redis, dependent services wait for healthy dependencies, 60 s graceful stop for PostgreSQL |
| Resource limits | ML service limited to 6 GB; Redis capped at 128 MB with LRU eviction |
| Storage | Named volumes for PostgreSQL and Redis data; detection media mounted from `local_data` |
| Config | All secrets in `.env` on the VPS. Templates: `.env.production.example`, `.env.local.example` |
| Migrations | Idempotent SQL applied by a one-shot `db-migrate` container with `ON_ERROR_STOP` |

### 3.7 Technology stack

| Layer | Technology | Use |
|-------|------------|-----|
| Edge | Raspberry Pi, camera, Python, gpio, I2C | Capture video, drive 12 LEDs and an LCD countdown |
| AI | YOLOv11 (Ultralytics), OpenCV | Detection, tracking, speed |
| OCR | Google Cloud Vision | Number plate reading |
| ML API | FastAPI, Uvicorn | Run, pause and stop lane detectors |
| Video | FFmpeg, MediaMTX, HLS | Live lane streams |
| Backend | Node.js, Next.js API, Express, Socket.IO, `ws` | REST, live updates, emergency routing |
| Data | PostgreSQL, Redis | Storage, cache, sessions, pub/sub |
| Frontend | Next.js, React, Tailwind CSS, Recharts, Zustand | Web app and charts |
| Maps | Leaflet, OpenStreetMap (tiles, Overpass, Nominatim) | Live map and routing |
| Security | WebAuthn, Cloudflare Turnstile, Nginx | Authentication and protection |
| Messaging | Twilio | SMS accident alerts |
| DevOps | Docker, Docker Compose, GitHub Actions, GHCR | Build and deploy |

---

## 4. System Architecture

![Signal-X system architecture](docs/assets/signal-x-architecture.png)

Request flow in short: a browser reaches Cloudflare, then Nginx. Nginx sends pages to the Next.js client, API calls to the backend, WebSocket traffic to the analytics service, HLS to the ML container, and `/emergency` to the emergency service. The ML container writes lane counts and signal state, the worker pushes them to Redis, and the WebSocket service delivers them to browsers.

---

## 5. Results

Results are from a 24-hour simulation of one four-arm junction with Bangalore-style traffic (peaks at 8 to 11 AM and 5 to 8 PM, about 11,600 vehicles per day), averaged over 4 runs. They are model results, not field measurements. Field pilot numbers will replace them.

| Metric | Fixed timer | Signal-X | Change |
|--------|-------------|----------|--------|
| Average wait per vehicle | 52 s | 21 s | -60% |
| Vehicle-hours lost per day | 166 h | 66 h | -60% |
| Wait at 9 to 10 AM peak | 60 s | 27 s | -55% |
| Wait at 5 to 6 PM peak | 57 s | 34 s | -40% |
| Worst 5% wait | 135 s | 70 s | -48% |
| Ambulance trip, 8 km, peak hours | 25.2 min | 18.1 min | -28% |
| Fuel saved per junction per day | n/a | about 80 L | n/a |

Assumptions:

- Fixed plan: 30 s green for each arm.
- Signal-X: rules from `simulation.py` (2 s per vehicle, 30 s maximum, 3 s yellow) with a 6 s minimum green, 2 s all-red and 15% vehicle counting error.
- Ambulance route: 10 signals, siren speed 40 km/h falling to 25 km/h in peak traffic. Under the fixed plan it waits for green at each signal. With a green corridor it passes with about 2 s slowdown per junction.
- Fuel: 0.8 L per idling vehicle-hour.

---

## Repository Structure

```
signal-x/
  frontend/            Next.js web app
  backend/             Next.js API, controllers, models, services
  emergency-backend/   A*, green corridor, signal controller, Socket.IO
  ml_service/          FastAPI, YOLO detectors, signal simulation, models
  worker-service/      traffic.json to Redis publisher
  websocket-service/   Redis to browser fan-out
  mediamtx/            RTSP and HLS gateway config
  nginx/               Gateway config and entrypoint
  postgres/            init.sql, seed.sql, migrations
  local_data/          Detection data and accident summaries
  docker-compose.yml   Production stack
  .github/workflows/   Build and deploy pipeline
```

## Links

- Website: https://signal-x.hariomphulre.tech
- Repository: https://github.com/hariomphulre/signal-x


