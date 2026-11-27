import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  // Produktions-Build: relative Base-Pfade, damit das Build-Artefakt auf
  // jedem Subpfad läuft (GitHub-Projektseite, beliebiger statischer Host).
  // Der Dev-Server bleibt unverändert bei '/'.
  base: command === 'build' ? './' : '/',
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
