import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base relative : fonctionne sur GitHub Pages (https://<compte>.github.io/pbp_video_web/).
// Worker en module ES : la transcription (transformers.js) charge ses morceaux à la demande.
export default defineConfig({ base: './', plugins: [react()], worker: { format: 'es' } })
