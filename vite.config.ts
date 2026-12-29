import { loadEnv } from 'vite'
import { defineConfig, configDefaults } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
  // Chemins absolus depuis la racine — évite /auth/assets/* sur Render (routes SPA directes).
  // Compatible Capacitor (origin https://localhost/assets/…).
  base: '/',
  plugins: [
    react(),
    {
      name: 'splove-supabase-env-check',
      buildStart() {
        const url = env.VITE_SUPABASE_URL?.trim()
        const key = env.VITE_SUPABASE_ANON_KEY?.trim()
        if (
          mode === 'splove-gps-test' &&
          (url !== 'https://mdutrpmgxxbisjhaygzh.supabase.co' || !key)
        ) {
          throw new Error('GPS test: serveur non autorise')
        }
        if (
          env.VITE_PRIVATE_GPS === '1' &&
          mode !== 'splove-gps-test' &&
          (
            mode !== 'production' ||
            url !== 'https:' + '//qkcmtnhkfhxnfsbybugf.supabase.co' ||
            !key
          )
        ) {
          throw new Error('GPS prive: configuration officielle invalide')
        }

        if (!url || !key) {
          this.warn(
            '[splove] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY absents au build — ' +
              'Capacitor iOS échouera sur setSession (Load failed, status 0). Copiez .env.example → .env',
          )
        } else if (!url.startsWith('https://')) {
          this.warn(`[splove] VITE_SUPABASE_URL doit être https (actuel: ${url.slice(0, 40)}…)`)
        }
      },
    },
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    exclude: [
      ...configDefaults.exclude,
      'supabase/functions/moderate-photo/publishDecision.test.ts',
      'supabase/functions/moderate-photo/sightengine.test.ts',
      'supabase/functions/review-profile-photo/reviewAdminRead.test.ts',
      'supabase/functions/review-profile-photo/reviewHuman.test.ts',
    ],
  },
  server: {
    port: 5173,
  },
  }
})
