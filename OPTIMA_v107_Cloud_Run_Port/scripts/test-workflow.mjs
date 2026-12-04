import { build } from 'esbuild';
import { readdirSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
const directory=resolve('.sites-runtime/tests');mkdirSync(directory,{recursive:true});
const names=['activity-filter','api-read','complimentary-items','decimal-money','payment-workflow','pricing-calculator-state','print-assets','quotation-discount','quotation-price-display','withholding','workspace-datetime'];
const entries=names.map(name=>resolve('tests',name+'.test.mjs'));
await build({entryPoints:entries,outdir:directory,outExtension:{'.js':'.mjs'},bundle:true,platform:'node',format:'esm',packages:'external',target:'node24'});
const result=spawnSync(process.execPath,['--test',...entries.map(x=>resolve(directory,x.split('/').at(-1)))],{stdio:'inherit'});process.exitCode=result.status??1;
