import { build } from 'esbuild';
import { readdirSync, mkdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const directory=resolve('.sites-runtime/tests');mkdirSync(directory,{recursive:true});
const entries=readdirSync('tests').filter(x=>x.endsWith('.test.mjs')).map(x=>resolve('tests',x));
await build({entryPoints:entries,outdir:directory,outExtension:{'.js':'.mjs'},bundle:true,platform:'node',format:'esm',packages:'external',target:'node24'});
const result=spawnSync(process.execPath,['--test',...entries.map(x=>resolve(directory,basename(x)))],{stdio:'inherit'});process.exitCode=result.status??1;
