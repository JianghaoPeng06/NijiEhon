// Spring and drag behavior from the JasperPeng Contact CTA orb.
const $ = (selector, scope = document) => scope.querySelector(selector);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

(function star() {
  var host = $('[data-star]');
  if (!host || reduce) return;
  var orb = $('.star', host), gloss = $('.star__gloss', host);
  if (!orb) return;
  var finePtr = matchMedia('(hover: hover) and (pointer: fine)').matches;
  orb.classList.add('is-slime');

  var x = 0, y = 0, vx = 0, vy = 0;
  var st = 0, sv = 0, ax = 0;
  var hx = 0, hy = 0;
  var drag = null, raf = 0, last = 0;
  var R = 200;
  function measure() { R = orb.offsetWidth / 2 || 200; }
  measure();
  addEventListener('resize', measure);
  function center() {
    var r = orb.getBoundingClientRect();
    return { x: r.left + r.width / 2 - x, y: r.top + r.height / 2 - y };
  }

  function frame(now) {
    var dt = Math.min(2.5, (now - (last || now)) / 16.667 || 1);
    last = now;
    var tx = hx, ty = hy, sTarget = 0;

    if (drag) {
      var dx = drag.px - drag.sx, dy = drag.py - drag.sy, dist = Math.hypot(dx, dy);
      if (dist > 0.5) {
        var reach = R * 0.42 * Math.tanh(dist / (R * 0.9));
        tx = dx / dist * reach; ty = dy / dist * reach;
        sTarget = Math.min(0.22, (dist - reach) / R * 0.32);
        ax = Math.atan2(dy, dx);
      }
    }
    var k = drag ? 0.22 : 0.08, damp = drag ? 0.62 : 0.86;
    vx = (vx + (tx - x) * k * dt) * Math.pow(damp, dt);
    vy = (vy + (ty - y) * k * dt) * Math.pow(damp, dt);
    x += vx * dt; y += vy * dt;

    var speed = Math.hypot(vx, vy);
    if (!drag && speed > 0.4) {
      sTarget = Math.min(0.14, speed * 0.014);
      ax = Math.atan2(vy, vx);
    }
    sv = (sv + (sTarget - st) * 0.2 * dt) * Math.pow(0.88, dt);
    st += sv * dt;
    st = Math.max(-0.2, Math.min(0.3, st));

    var deg = ax * 180 / Math.PI;
    orb.style.transform = 'translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,0) rotate(' + deg.toFixed(2) +
      'deg) scale(' + (1 + st).toFixed(4) + ',' + (1 - st * 0.75).toFixed(4) + ') rotate(' + (-deg).toFixed(2) + 'deg)';
    if (gloss) gloss.style.translate = (-vx * 1.6).toFixed(2) + 'px ' + (-vy * 1.6).toFixed(2) + 'px';

    var settled = !drag && Math.abs(x - hx) < 0.05 && Math.abs(y - hy) < 0.05 &&
                  Math.abs(vx) + Math.abs(vy) < 0.02 && Math.abs(st) < 0.001 && Math.abs(sv) < 0.001;
    if (settled) { raf = 0; last = 0; orb.classList.remove('is-active'); return; }
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }

  orb.addEventListener('pointerdown', function (e) {
    if (e.button > 0) return;
    e.preventDefault();
    try { e.target.setPointerCapture(e.pointerId); } catch (err) {}
    measure();
    var c = center();
    ax = Math.atan2(e.clientY - c.y, e.clientX - c.x);
    sv -= 0.05;
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, px: e.clientX, py: e.clientY, moved: 0 };
    orb.classList.add('is-grabbing', 'is-active');
    kick();
  });
  orb.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.px = e.clientX; drag.py = e.clientY;
    drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy));
    kick();
  });
  function release(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.moved < 6) sv += 0.08;
    drag = null;
    orb.classList.remove('is-grabbing');
    kick();
  }
  orb.addEventListener('pointerup', release);
  orb.addEventListener('pointercancel', release);
  orb.addEventListener('lostpointercapture', release);

  if (finePtr) {
    var hostRect = null;
    host.addEventListener('pointerenter', function () { hostRect = host.getBoundingClientRect(); });
    addEventListener('scroll', function () { hostRect = null; }, { passive: true });
    host.addEventListener('pointermove', function (e) {
      if (drag || e.pointerType !== 'mouse') return;
      var r = hostRect || (hostRect = host.getBoundingClientRect());
      hx = ((e.clientX - r.left) / r.width - .5) * 18;
      hy = ((e.clientY - r.top) / r.height - .5) * 18;
      kick();
    });
    host.addEventListener('pointerleave', function () { hx = 0; hy = 0; kick(); });
  }
})();

const host = $('[data-star]');
if ('IntersectionObserver' in window) {
  const star = $('.star', host);
  new IntersectionObserver(([entry]) => star.classList.toggle('is-paused', !entry.isIntersecting)).observe(host);
}
