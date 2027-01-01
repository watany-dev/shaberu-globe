import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

const dir = new URL('./public/audio/', import.meta.url);

export default defineConfig(({ command }) => ({
  base: './',
  define: {
    // MP3s in public/ keep their filenames; version their playback URLs by content.
    __AUDIO_VERSIONS__: JSON.stringify(Object.fromEntries(command === 'build'
      ? readdirSync(dir).filter(file => file.endsWith('.mp3')).map(file => [
          file.slice(0, -4), createHash('sha256').update(readFileSync(new URL(file, dir))).digest('hex').slice(0, 12),
        ])
      : [])),
  },
}));
