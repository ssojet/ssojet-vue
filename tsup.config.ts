import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  target: 'es2020',
  platform: 'browser',
  // vue-router is only ever imported as types, so it is not in the bundle and
  // the package works without it installed. Listed here in case that changes.
  external: ['vue', 'vue-router'],
  minify: false,
})
