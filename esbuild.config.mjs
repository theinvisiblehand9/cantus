import esbuild from 'esbuild';
import process from 'process';
import { builtinModules } from 'node:module';

const banner = `/* cantus — built from src/main.ts, do not edit main.js by hand */`;

const mode = process.argv[2]; // 'watch' | 'production' | undefined
const watch = mode === 'watch';
const prod = mode === 'production';

// The mp3 encoder runs in a Web Worker. Bundle it (with LAME) first and hand
// the code to main.ts as a string; convert.ts starts it from a Blob URL.
const worker = await esbuild.build({
	entryPoints: ['src/encoder.worker.ts'],
	bundle: true,
	format: 'iife',
	target: 'es2018',
	minify: true,
	write: false,
	logLevel: 'warning',
});
const workerSrc = worker.outputFiles[0].text;

const context = await esbuild.context({
	banner: { js: banner },
	define: { ENCODER_WORKER_SRC: JSON.stringify(workerSrc) },
	entryPoints: ['src/main.ts'],
	bundle: true,
	external: ['obsidian', 'electron', ...builtinModules],
	format: 'cjs',
	target: 'es2018',
	logLevel: 'info',
	sourcemap: watch ? 'inline' : false,
	treeShaking: true,
	outfile: 'main.js',
	minify: prod,
});

if (watch) {
	await context.watch();
} else {
	await context.rebuild();
	await context.dispose();
	process.exit(0);
}
