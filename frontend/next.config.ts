import type { NextConfig } from 'next'

const backendInternal =
  process.env.BACKEND_INTERNAL_URL || 'http://127.0.0.1:3001'
const mlInternal = process.env.ML_SERVICE_URL || 'http://127.0.0.1:8000'

/** Backend API prefixes (simulation + videos are handled by Next.js routes). */
const backendApiPrefixes = [
  'logs',
  'challans',
  'accidents',
  'images',
  'analytics',
  'ambulance',
  'auth',
  'iam',
  'sessions',
  'surveillance',
] as const

const nextConfig: NextConfig = {
  reactStrictMode: false,
  // Keep Turbopack module resolution inside this app. The repository and the
  // user's home directory can contain other lockfiles that would otherwise
  // make Next choose a parent directory without this app's dependencies.
  turbopack: {
    root: process.cwd(),
  },
  async rewrites() {
    const rules: { source: string; destination: string }[] = []

    for (const prefix of backendApiPrefixes) {
      rules.push({
        source: `/api/${prefix}`,
        destination: `${backendInternal}/api/${prefix}`,
      })
      rules.push({
        source: `/api/${prefix}/:path*`,
        destination: `${backendInternal}/api/${prefix}/:path*`,
      })
    }

    // Only signal state lives on the backend; coordinates are a frontend route.
    rules.push({
      source: '/api/signals/state',
      destination: `${backendInternal}/api/signals/state`,
    })

    rules.push({
      source: '/streams/:path*',
      destination: `${mlInternal}/streams/:path*`,
    })

    rules.push({
      source: '/video-files/:path*',
      destination: `${mlInternal}/video-files/:path*`,
    })

    rules.push({
      source: '/model-files/:path*',
      destination: `${mlInternal}/model-files/:path*`,
    })

    return rules
  },
}

export default nextConfig
