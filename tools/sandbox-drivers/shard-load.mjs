// How the built-site check uses the shard-load scene: what a drawn stage holds,
// and the things a reader does. See check-sandbox.mjs for the contract.
import { BLUEPRINT, ACCENT } from '../template/sandbox/kit.js';
import { create } from '../template/sandbox/scenes/shard-load.model.js';
import { press, setStop, choose } from '../sandbox-browser.mjs';

// Ordinary coins are the line colour, and the hot key's coins the accent when the entry starts with one.
export const drawn = preset => ({ line: BLUEPRINT.line, colours: [create(preset).hotShare > 0 ? ACCENT : BLUEPRINT.line] });

// The last shard key on offer that is not already chosen, or false when the figure has no choice of key.
async function chooseAnotherKey(figure) {
  const values = await figure.$$eval('[data-control="strategy"] input', inputs => inputs.filter(i => !i.disabled && !i.checked).map(i => i.value));
  if (!values.length) return false;
  await choose(figure, 'strategy', values.at(-1));
}

export const steps = [
  { name: 'sending 100 more requests', act: figure => press(figure, '[data-action="send"]') },
  { name: 'moving the shards control to its last stop', act: figure => setStop(figure, 'shards', 'max') },
  { name: 'moving the hot key share to its last stop', act: figure => setStop(figure, 'hot', 'max') },
  { name: 'choosing another shard key', act: chooseAnotherKey },
];
