import { actions, useStore } from '../state/store';

/** Fetch the bundled SYNTHETIC sample video (a drawn stick figure, no person) and import it. */
export async function loadSampleVideo(kind: 'mp4' | 'mov' | 'image' = 'mp4') {
  const name = kind === 'image' ? 'foot_outline_synthetic.png' : `walking_synthetic_60fps_h264.${kind}`;
  const res = await fetch(`${import.meta.env.BASE_URL}samples/${name}`);
  if (!res.ok) throw new Error(`sample ${name} not found`);
  const type = kind === 'image' ? 'image/png' : kind === 'mov' ? 'video/quicktime' : 'video/mp4';
  const file = new File([await res.blob()], name, { type });
  if (!useStore.getState().project) await actions.newProject('Sample project (synthetic)', { annotator_id: 'demo', display_name: 'Demo annotator', role: 'annotator' });
  await actions.importFiles([file]);
}

/** Open the bundled sample project (demo annotations on the synthetic video) and relink its media by hash. */
export async function openSampleProject() {
  const base = `${import.meta.env.BASE_URL}samples/`;
  const text = await (await fetch(`${base}sample-project.mas-export.json`)).text();
  await actions.importProjectText(text, 'open');
  const p = useStore.getState().project;
  const m = p?.media[0];
  if (!m) return;
  const blob = await (await fetch(`${base}${m.file_name}`)).blob();
  await actions.relinkMedia(m.media_id, new File([blob], m.file_name, { type: m.mime }));
}
