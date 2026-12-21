import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins:[react(),tailwindcss(),{
    name:'pms-browser-entry',
    transformIndexHtml:{order:'pre',handler:html=>html.replace('/src/main.tsx','/src/pilot.tsx')
      .replace(/<link[^>]*https:[^>]*>/g,'')}
  }],
  build:{outDir:'dist-web'}
});
