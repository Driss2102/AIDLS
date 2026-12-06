import { copyFileSync,existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from './config.mjs';

if(!existsSync(resolve(ROOT,'.env.local')))copyFileSync(resolve(ROOT,'.env.example'),resolve(ROOT,'.env.local'));
console.log('Configuration locale préparée.\nLancer npm.cmd run workflow, puis ouvrir http://127.0.0.1:3030.\nSaisir les clés dans la page Configuration (champs masqués), sans les coller dans le chat.');
