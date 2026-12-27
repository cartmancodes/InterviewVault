// Turns a built sandbox figure into a live 3D scene when the reader comes near
// it. The static diagram stays in the page and returns if anything fails.
const THREE_URL = document.querySelector('script[data-sandbox-loader]')?.dataset.three;
const FAILED = 'The 3D sandbox could not load. The diagram above still shows the idea.';
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
let webgl2;

function canDraw() {
  if (webgl2 === undefined) {
    try {
      const gl = document.createElement('canvas').getContext('webgl2');
      webgl2 = !!gl;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { webgl2 = false; }
  }
  return webgl2;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

// Change the figure without moving what the reader is reading: when its bottom
// edge is above the window and shifts, scroll by the same amount.
function keepPlace(figure, change) {
  const before = figure.getBoundingClientRect().bottom;
  change();
  requestAnimationFrame(() => {
    const moved = figure.getBoundingClientRect().bottom - before;
    if (before < 0 && Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' });
  });
}

// While the sandbox shows, the heading and caption are the entry's. Otherwise
// they are the diagram's own, as built.
async function load(figure, { focus = false } = {}) {
  const viewport = figure.querySelector('.figure-viewport');
  const expand = figure.querySelector('.figure-expand');
  const heading = figure.querySelector('.figure-heading strong');
  const caption = figure.querySelector('figcaption');
  const own = [heading.textContent, caption.textContent];
  const words = ([title, text]) => { heading.textContent = title; caption.textContent = text; };
  let host = null, toggle = null, mounted = null, kit = null, failed = false;
  // The kit also reaches a stage that a scene made before it threw.
  const dispose = () => {
    try { mounted?.dispose(); } catch { /* The diagram comes back either way. */ }
    try { kit?.dispose(); } catch { /* As above. */ }
    mounted = null;
  };
  const fail = reason => {
    if (failed) return;
    failed = true;
    console.warn(`Sandbox ${figure.dataset.sandbox} fell back to the diagram:`, reason);
    dispose();
    host?.remove();
    toggle?.remove();
    viewport.hidden = false;
    expand.hidden = false;
    words(own);
    figure.dataset.sandboxState = 'failed';
    if (!figure.querySelector(':scope > p.sandbox-note')) {
      const note = element('p', 'sandbox-note', FAILED);
      note.setAttribute('role', 'status');
      caption.after(note);
    }
  };
  figure.dataset.sandboxState = 'loading';
  try {
    const entry = JSON.parse(figure.querySelector('.figure-sandbox').textContent);
    const [THREE, { createKit }, scene] = await Promise.all([
      import(THREE_URL),
      import(new URL('./kit.js', import.meta.url).href),
      import(new URL(`./scenes/${entry.scene}.js`, import.meta.url).href),
    ]);
    kit = createKit(THREE);
    host = document.createElement('div');
    host.className = 'sandbox-host';
    host.hidden = true;
    host.addEventListener('sandbox:lost', () => fail('the WebGL context was lost'));
    viewport.after(host);
    mounted = await scene.mount(host, { kit, THREE, preset: entry.preset, reducedMotion: motion.matches });
    if (failed) return dispose();   // the context was lost while the scene was mounting
    await nextFrame();
    await nextFrame();
    if (failed) return;
    toggle = element('button', 'sandbox-toggle', '');
    toggle.type = 'button';
    let diagram;
    const show = next => {
      diagram = next;
      viewport.hidden = !diagram;
      host.hidden = diagram;
      expand.hidden = !diagram;
      toggle.textContent = diagram ? 'Show the sandbox' : 'Show the diagram';
      words(diagram ? own : [entry.title, entry.description]);
    };
    toggle.addEventListener('click', () => keepPlace(figure, () => show(!diagram)));
    // Paper gets the diagram (see the print rules in sandbox.css), so it gets the diagram's words.
    for (const [type, paper] of [['beforeprint', true], ['afterprint', false]]) {
      addEventListener(type, () => { if (!diagram && !failed) words(paper ? own : [entry.title, entry.description]); });
    }
    // The full-size dialog holds the diagram only: a figure in it keeps the
    // diagram, and the toggle offers the sandbox once the dialog closes.
    const zoomed = !!figure.closest('dialog');
    keepPlace(figure, () => {
      show(zoomed);
      expand.before(toggle);
    });
    figure.dataset.sandboxState = 'ready';
    // The pressed "Load" button is gone, so give the keyboard the toggle.
    if (focus && document.activeElement === document.body) toggle.focus();
  } catch (error) {
    fail(error);
  }
}

function approach(figure) {
  if (!canDraw()) {
    figure.dataset.sandboxState = 'static';
  } else if (navigator.connection?.saveData === true) {
    figure.dataset.sandboxState = 'waiting';
    const note = element('div', 'sandbox-note', '');
    const button = element('button', 'sandbox-load', 'Load the 3D sandbox');
    button.type = 'button';
    button.addEventListener('click', () => { note.remove(); load(figure, { focus: true }); });
    note.append(button);
    figure.querySelector('figcaption').after(note);
  } else load(figure);
}

const near = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    near.unobserve(entry.target);
    approach(entry.target);
  }
}, { rootMargin: '300px' });
document.querySelectorAll('figure[data-sandbox]').forEach(figure => near.observe(figure));
