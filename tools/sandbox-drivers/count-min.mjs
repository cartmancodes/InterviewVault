// How the built-site check uses the count-min scene: what a drawn stage holds,
// and the things a reader does. See check-sandbox.mjs for the contract.
import { BLUEPRINT, ACCENT } from '../template/sandbox/kit.js';
import { press, setStop, choose } from '../sandbox-browser.mjs';

// Ordinary counters are the line colour, and the probed item's counters the accent: every
// preset probes an item, so both are always drawn.
export const drawn = () => ({ line: BLUEPRINT.line, colours: [ACCENT] });

// The first item on offer that is not the one being estimated. After counting, the probed
// item need not be first in the list, so the choice is read from the page, not by position.
// Every preset offers the true top five, so a choice with nothing else to pick is a broken
// control and fails the check.
async function chooseAnotherItem(figure) {
  const values = await figure.$$eval('[data-control="probe"] input', inputs => inputs.filter(i => !i.checked && !i.disabled).map(i => i.value));
  if (!values.length) throw new Error('[data-control="probe"] offers no other item to estimate');
  await choose(figure, 'probe', values[0]);
}

export const steps = [
  { name: 'counting 200 more events', act: figure => press(figure, '[data-action="count"]') },
  { name: 'moving the width control to its last stop', act: figure => setStop(figure, 'width', 'max') },
  { name: 'moving the depth control to its last stop', act: figure => setStop(figure, 'depth', 'max') },
  { name: 'estimating the second item', act: chooseAnotherItem },
];
