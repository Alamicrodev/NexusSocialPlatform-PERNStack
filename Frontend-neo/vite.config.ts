import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'

// Vite configuration file: tells vite how to build and serve the react application. 

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')

  return {
  plugins: [react(), tailwindcss()],    //these are plugins(extra capabilities)  i)react() teaches vite how to compile react's jsx/tsx  ii) tailwindcss plugin allows vite to process tailwind classes
  resolve: {                            //how to resolve imports e.g instead of import something from "../../../components/Button" we can now just do import something from "@/components/Button"
    alias: {
      '@': path.resolve(import.meta.dirname, './src'), 
    },
  },
  server: {
    port: 5173,                        //which port to run on 
    host: true,
    strictPort: true,
    proxy: {
      '/api/v1': {
          target: env.VITE_DEV_API_PROXY_TARGET || 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  }
})
