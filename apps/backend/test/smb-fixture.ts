/** Escribe el paquete que espera smb.integration.test.ts: node smb-fixture.ts <destino> */
import { writeFileSync } from 'node:fs';
import { sampleData } from './servers.ts';

const target = process.argv[2];
if (!target) throw new Error('Indica el fichero de destino.');
writeFileSync(target, sampleData(700_001));
