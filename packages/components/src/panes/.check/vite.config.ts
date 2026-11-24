import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  root: import.meta.dirname,
  plugins: [vue()],
  build: {
    outDir: `${import.meta.dirname}/dist`,
    emptyOutDir: true,
  },
})
