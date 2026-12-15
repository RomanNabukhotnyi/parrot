import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Team ID of the Developer ID certificate (set for release builds, see .env.example). The
// app only installs a driver signed by this team; see install() in src/main/driver.ts.
const teamId = process.env.APPLE_TEAM_ID?.trim() ?? ''
if (teamId && !/^[A-Z0-9]{10}$/.test(teamId)) {
  throw new Error(`APPLE_TEAM_ID must be a 10-character Team ID, got "${teamId}"`)
}

export default defineConfig({
  main: {
    define: { __PARROT_TEAM_ID__: JSON.stringify(teamId) }
  },
  preload: {},
  renderer: {
    plugins: [react(), tailwindcss()]
  }
})
