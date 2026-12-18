/**
 * VEFIVE — minimal cursor
 *
 * Small hairline circle that tracks the pointer with a lerp, inverting over
 * any background via mix-blend-mode: difference — same trick as the United
 * Carriers reference (spec §4.4), just without the orange fill/disc state.
 * The text-scatter effect on headings now carries the "interactive" signal,
 * so the cursor itself stays simple.
 */

export function initMiniCursor({ size = 18, border = 1.5, lerp = 0.18 } = {}) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
  if (window.innerWidth <= 991) return null;

  const el = document.createElement('div');
  el.className = 'mini-cursor';
  Object.assign(el.style, {
    position: 'fixed',
    top: '0', left: '0',
    width: size + 'px', height: size + 'px',
    marginLeft: (-size / 2) + 'px', marginTop: (-size / 2) + 'px',
    borderRadius: '50%',
    border: border + 'px solid #FDFDFD',
    pointerEvents: 'none',
    zIndex: '100000',
    mixBlendMode: 'difference',
    willChange: 'transform',
    transition: 'width 0.25s ease, height 0.25s ease, margin 0.25s ease',
  });
  document.body.appendChild(el);
  document.documentElement.classList.add('mini-cursor-active');

  const mouse = { x: innerWidth / 2, y: innerHeight / 2 };
  const cur   = { x: mouse.x, y: mouse.y };

  const onMove = e => { mouse.x = e.clientX; mouse.y = e.clientY; };
  window.addEventListener('mousemove', onMove, { passive: true });

  // grow slightly over anything hoverable, so there is still SOME feedback
  // beyond the text-scatter effect
  // e.target can be a non-Element (e.g. a text node) for some synthetic/edge
  // events, and closest() doesn't exist there — guard it.
  const onOver = e => { if (e.target?.closest?.('a,button,[data-scatter]')) el.classList.add('is-hover'); };
  const onOut  = e => { if (e.target?.closest?.('a,button,[data-scatter]')) el.classList.remove('is-hover'); };
  document.addEventListener('mouseover', onOver, { passive: true });
  document.addEventListener('mouseout',  onOut,  { passive: true });

  let raf = requestAnimationFrame(function tick() {
    cur.x += (mouse.x - cur.x) * lerp;
    cur.y += (mouse.y - cur.y) * lerp;
    el.style.transform = `translate3d(${cur.x}px, ${cur.y}px, 0)`;
    raf = requestAnimationFrame(tick);
  });

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseover', onOver);
    document.removeEventListener('mouseout', onOut);
    document.documentElement.classList.remove('mini-cursor-active');
    el.remove();
  };
}
