// How the built-site check uses the lsm scene: what a drawn stage holds,
// and the things a reader does. See check-sandbox.mjs for the contract.
import { BLUEPRINT } from '../template/sandbox/kit.js';
import { create } from '../template/sandbox/scenes/lsm.model.js';
import { PAD } from '../template/sandbox/scenes/lsm.js';
import { blend, press, setStop, setSwitch } from '../sandbox-browser.mjs';

// Files and the memtable are the line colour, and each level stands on a pad: the kit's white pad at
// the scene's opacity, as it lands on the stage. Every preset starts with files on disk and no read
// yet, so no accent, and the line colour and the pads are always drawn.
export const drawn = () => ({ line: BLUEPRINT.line, colours: [blend('#FFFFFF', BLUEPRINT.stage, PAD)] });

export const steps = [
  { name: 'writing 20 more keys', act: figure => press(figure, '[data-action="write"]') },
  { name: 'reading a key', act: figure => press(figure, '[data-action="read"]') },
  { name: 'moving the memtable size to its last stop', act: figure => setStop(figure, 'memtable', 'max') },
  // Every preset shows the switch. Off from a preset that starts with it on, or on from one that starts with it off.
  { name: 'switching compaction', act: (figure, page, preset) => setSwitch(figure, 'compaction', !create(preset).compaction) },
];
