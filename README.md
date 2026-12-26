# Signal-X

Signal-X is a traffic monitoring and control platform that combines video-based vehicle detection, lane traffic simulation, live dashboards, and emergency vehicle routing.

Website: [signal-x.hariomphulre.tech](https://signal-x.hariomphulre.tech)

## Contents

- [0. Overview](#0-overview)
- [1. Why?](#1-why)
- [2. What?](#2-what)
- [3. How?](#3-how)
- [4. System Architecture](#4-system-architecture)
- [5. Results](#5-results)

## 0. Overview

Signal-X brings traffic simulations, vehicle monitoring, traffic analytics, and emergency response tools into one web platform. Its services run as Docker containers and communicate through REST APIs, WebSockets, Redis, and HLS video streams.

## 1. Why ?

Fixed signal schedules do not reflect changing traffic conditions. Congestion also makes it harder for emergency vehicles to reach hospitals or fire stations quickly.

Signal-X provides a place to inspect traffic activity, view lane-level counts, explore signal states, and simulate emergency routes. The platform is designed to support traffic operators with live system information and historical records.

## 2. What ?

Signal-X includes:

- Four-lane video simulations with AI vehicle detection and lane counts.
- A traffic signal simulation with live signal states and countdowns.
- HLS playback of processed lane video.
- Dashboards for traffic analytics, vehicle logs, accidents, and challans.
- Map views for traffic signals and emergency response simulations.
- Ambulance and fire brigade route planning with signal override controls.
- Passkey authentication, QR-based login flows, location-scoped roles, session management, and audit logs.

## 3. How ?

### System design

The platform is split into services so video inference, application APIs, live updates, data storage, and emergency simulation can run independently.

- **Web application:** Next.js and React provide the dashboards, maps, simulation controls, logs, and account administration. Leaflet renders maps, HLS.js plays lane streams, and Socket.IO connects the emergency simulation.
- **Application API:** A separate Next.js service exposes REST endpoints for analytics, logs, images, challans, accidents, ambulance and fire brigade features, authentication, sessions, and role management.
- **Video and AI service:** A Python FastAPI service manages up to four lane pipelines. OpenCV reads the selected video, Ultralytics YOLO detects and classifies vehicles, and FFmpeg encodes the processed output as HLS. The current lane simulation counts cars, bikes, buses, and trucks.
- **Traffic state and live updates:** The lane pipelines and traffic simulation update traffic.json. A worker reads the file and publishes state through Redis. The WebSocket service distributes updates to connected dashboards.
- **Emergency response service:** An Express and Socket.IO service runs the ambulance and fire brigade simulation. It updates vehicle positions and routes, models road density and blocks, and accepts signal overrides.
- **Data services:** PostgreSQL stores application records, accounts, passkeys, sessions, roles, and audit history. Redis supports cache, authentication challenges, and real-time message delivery. Database migrations run as a Compose service before the main backend starts.
- **Maps and external services:** Map views use OpenStreetMap-based tiles and data services. Cloudflare provides the public DNS, TLS, and security layer shown in the architecture. Turnstile protects supported authentication flows. Twilio is configured for SMS alerts.

### Authentication and access control

Users can authenticate with WebAuthn passkeys. QR login supports pairing a mobile authenticator with the web session. Cloudflare Turnstile is used as an additional verification gate. The IAM module applies role permissions with geographic scope, while session tools support reviewing and revoking active sessions. Audit records capture administrative activity.

### Traffic simulation and surveillance

Operators can select videos for four lane partitions and start or stop the simulation. The AI service produces processed HLS streams and lane counts. A traffic signal simulation uses the lane state to show signal phases and countdowns in the dashboard.

The platform also has traffic logs, analytics, accident records, and challan views backed by application APIs and PostgreSQL. These records support filtering and review from the web interface.

### Emergency response

The emergency service simulates ambulance or fire brigade movement on a road network. It computes a route, streams position and traffic changes to the map, and allows an operator to override signal states. This is an interactive simulation and control interface. Physical traffic light control depends on separately connected edge hardware.

### Proctoring and Judge0

This repository does not contain exam proctoring or a Judge0 code execution integration. Its video monitoring features are for traffic simulation and vehicle detection. The attached architecture describes Signal-X traffic services, so this README does not present proctoring or Judge0 as project features.

### Production deployment

GitHub Actions builds the Nginx, frontend, backend, emergency backend, ML, worker, and WebSocket images and publishes them to GitHub Container Registry. The deployment job connects to the VPS over SSH and updates the Docker Compose stack.

Nginx is the public entry point and routes requests to the web app, APIs, WebSocket services, HLS streams, and emergency service. PostgreSQL and Redis use persistent Docker volumes. Compose runs database migrations before starting the main backend and restarts configured services after failures. MediaMTX is available as an optional Compose profile for streaming setups.

Production configuration is supplied through environment variables. Copy .env.production.example to .env on the VPS and fill in the required domain, database, authentication, Turnstile, and service settings before deploying. Keep secret values out of source control.

## 4. System Architecture

The diagram shows the application services, data flow, deployment path, and the external edge hardware integration.

![Signal-X system architecture](docs/assets/signal-x-architecture.png)

The Raspberry Pi, camera, and physical signal equipment shown in the diagram represent edge hardware integrations. The Docker Compose stack runs the web platform, APIs, data stores, video processing, and emergency simulation services.

## 5. Results

The repository provides a working software prototype with a web dashboard, lane-based video inference, HLS playback, live traffic updates, analytics and record views, and an emergency route simulation.

The architecture supports a path from selected lane videos through AI inference to live dashboard updates. It also separates the production web and API services from the video processing and emergency simulation services. No measured accuracy, latency, or traffic improvement figures are claimed here.
