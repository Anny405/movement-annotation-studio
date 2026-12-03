/** Writes docs/examples/* from the sample project (npx vite-node scripts/make_doc_examples.ts). */
import { readFileSync, writeFileSync } from 'node:fs';
import { eventsCsv, importProject, spatialCsv, toMovementHealth } from '../src/core/exports';

const { project } = await importProject(readFileSync('public/samples/sample-project.mas-export.json', 'utf8'));
const set = project.annotation_sets[0];
const mh = toMovementHealth(project, set);
writeFileSync('docs/examples/sample.events.csv', eventsCsv(project));
writeFileSync('docs/examples/sample.spatial.csv', spatialCsv(project));
writeFileSync('docs/examples/sample.movement-health.gait-annotation.json', JSON.stringify({ ...mh.document, annotated_at: '2026-12-02T12:00:00.000Z' }, null, 1));
writeFileSync('docs/examples/temporal-annotation.example.json', JSON.stringify(set.annotations.find((a) => a.annotation_type === 'temporal_event'), null, 1));
writeFileSync('docs/examples/spatial-annotation.example.json', JSON.stringify(set.annotations.find((a) => a.annotation_type === 'spatial'), null, 1));
console.log('examples written; MH warnings:', mh.warnings);
