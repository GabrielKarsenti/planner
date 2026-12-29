import { defineConfig } from 'vite'
/** One plain script per file, because JavaScriptCore on the phone has no modules. PART is "rules" or "words". */
const part = process.env.PART === 'words' ? { in: 'words', out: '../iPhone/App' } : { in: 'entry', out: '../iPhone/App' }
export default defineConfig({ publicDir: false, build: { outDir: part.out, emptyOutDir: false, target: 'es2022', minify: true, lib: { entry: `src/phone/${part.in}.ts`, formats: ['iife'], name: 'planner', fileName: () => (part.in === 'words' ? 'words.js' : 'rules.js') } } })
