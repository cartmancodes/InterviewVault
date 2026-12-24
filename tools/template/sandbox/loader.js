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

async function load(figure) {
  const viewport = figure.querySelector('.figure-viewport');
  const expand = figure.querySelector('.figure-expand');
  const caption = figure.querySelector('figcaption');
  let host = null, toggle = null, mounted = null, kit = null, failed = false;
  // The kit also reaches a stage that a scene made before it threw.
  const dispose = () => {
    try { mounted?.dispose(); } catch { /* The diagram comes back either way. */ }
    try { kit?.dispose(); } catch { /* As above. */ }
    mounted = null;
  };
  const fail = () => {
    if (failed) return;
    failed = true;
    dispose();
    host?.remove();
    toggle?.remove();
    viewport.hidden = false;
    expand.hidden = false;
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
    host.addEventListener('sandbox:lost', fail);
    viewport.after(host);
    mounted = await scene.mount(host, { kit, THREE, preset: entry.preset, reducedMotion: motion.matches });
    if (failed) return dispose();   // the context was lost while the scene was mounting
    await nextFrame();
    await nextFrame();
    if (failed) return;
    toggle = element('button', 'sandbox-toggle', 'Show the diagram');
    toggle.type = 'button';
    const show = diagram => {
      viewport.hidden = !diagram;
      host.hidden = diagram;
      expand.hidden = !diagram;
      toggle.textContent = diagram ? 'Show the sandbox' : 'Show the diagram';
      toggle.setAttribute('aria-pressed', String(diagram));
    };
    toggle.addEventListener('click', () => keepPlace(figure, () => show(toggle.getAttribute('aria-pressed') !== 'true')));
    keepPlace(figure, () => {
      show(false);
      expand.before(toggle);
    });
    figure.dataset.sandboxState = 'ready';
  } catch {
    fail();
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
    button.addEventListener('click', () => { note.remove(); load(figure); });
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
