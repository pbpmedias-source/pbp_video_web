import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base relative : fonctionne sur GitHub Pages (https://<compte>.github.io/pbp_video_web/).
export default defineConfig({ base: './', plugins: [react()] })
