/**
 * VEFIVE — custom cursor
 *
 * Ported from the United Carriers implementation (spec §4.4), which lives in
 * their main.js. Vanilla — drops into Astro unchanged.
 *
 * Key mechanics, all measured from the reference:
 *   - position lerp 0.15   (0.10 feels sluggish, 0.25 twitchy)
 *   - mix-blend-mode on the wrapper, so ONE cursor inverts correctly over both
 *     the black hero and the white studio sections with no per-section logic
 *   - state machine driven by [data-cursor] attributes
 *   - the "gooey" look is blurred trailing discs, NOT an SVG goo filter.
 *     filter:url() and feColorMatrix appear ZERO times on the reference.
 *   - desktop only: > 991px
 */

const LERP = 0.15;
const TRAIL_SPAWN_DISTANCE = 26;   // px between trail dots  [REC]
const TRAIL_LIFETIME = 620;        // ms                     [REC]
const MAX_TRAIL = 18;

export function initCursor() {
  if (window.innerWidth <= 991) return null;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return null;

  const wrap = document.querySelector('.cursor-wrap');
  if (!wrap) return null;
  const main  = wrap.querySelector('.cursor-main');
  const txt   = wrap.querySelector('.cursor-txt');
  const trailHost = wrap.querySelector('.cursor-trail');

  const mouse  = { x: innerWidth / 2, y: innerHeight / 2 };
  const cached = { x: mouse.x, y: mouse.y };
  let lastSpawn = { x: mouse.x, y: mouse.y };
  let state = null;
  let raf = null;

  /* ---- pointer ------------------------------------------------------- */
  const onMove = (e) => { mouse.x = e.clientX; mouse.y = e.clientY; };
  window.addEventListener('mousemove', onMove, { passive: true });

  /* ---- state machine, driven by data-cursor -------------------------- */
  const setState = (next, el) => {
    if (state === next) return;
    state = next;
    main.classList.toggle('has-link',   next === 'link');
    wrap.classList.toggle('is-hidden',  next === 'hidden');
    if (next === 'link' && el) txt.textContent = el.dataset.cursorText || '';
    if (next !== 'link') txt.textContent = '';
  };

  const enter = (e) => {
    const el = e.target.closest('[data-cursor]');
    if (el) setState(el.dataset.cursor, el);
  };
  const leave = (e) => {
    const el = e.target.closest('[data-cursor]');
    if (el && !el.contains(e.relatedTarget)) setState(null);
  };
  document.addEventListener('mouseover', enter, { passive: true });
  document.addEventListener('mouseout',  leave, { passive: true });

  /* ---- trail --------------------------------------------------------- */
  const spawnTrail = (x, y) => {
    if (trailHost.childElementCount >= MAX_TRAIL) trailHost.firstElementChild?.remove();
    const d = document.createElement('i');
    d.className = 'cursor-trail-item';
    d.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    trailHost.appendChild(d);
    requestAnimationFrame(() => d.classList.add('is-out'));
    setTimeout(() => d.remove(), TRAIL_LIFETIME);
  };

  /* ---- tick ---------------------------------------------------------- */
  const tick = () => {
    cached.x += (mouse.x - cached.x) * LERP;
    cached.y += (mouse.y - cached.y) * LERP;
    main.style.transform = `translate3d(${cached.x}px, ${cached.y}px, 0) translate(-50%,-50%)`;

    if (state === 'link') {
      const dx = cached.x - lastSpawn.x, dy = cached.y - lastSpawn.y;
      if (Math.hypot(dx, dy) > TRAIL_SPAWN_DISTANCE) {
        spawnTrail(cached.x, cached.y);
        lastSpawn = { x: cached.x, y: cached.y };
      }
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  wrap.classList.add('is-active');

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseover', enter);
    document.removeEventListener('mouseout', leave);
    wrap.classList.remove('is-active');
  };
}
