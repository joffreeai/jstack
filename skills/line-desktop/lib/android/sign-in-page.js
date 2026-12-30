import { randomBytes } from 'node:crypto';
import http from 'node:http';

// The page the user opens on this computer to sign the tablet in. It works the tablet only while the page
// is open and visible: nothing runs, and no code is asked for, until somebody looks at it.

export const TIMES = {
  looking: 6000, // the page asks every second; quiet for this long means nobody is looking
  peek: 5000, // after that, only a look every so often whether LINE is signed in by now
  stopTablet: 5 * 60_000,
  giveUp: 120_000, // the tablet has not answered, or has had no internet, for this long
  linger: 15_000,
  firstTick: 200,
  tick: 700,
};

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Sign LINE in on the tablet</title>
<style>
  :root { color-scheme: light dark; --ink: #1d1a16; --soft: #6b6459; --paper: #faf7f2; --card: #fff; --line: #e4dccf }
  @media (prefers-color-scheme: dark) { :root { --ink: #f1ebe1; --soft: #a99f90; --paper: #191613; --card: #24201b; --line: #3a342c } }
  * { box-sizing: border-box }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--paper); color: var(--ink); font: 17px/1.5 -apple-system, system-ui, sans-serif }
  main { width: min(880px, 92vw); display: grid; grid-template-columns: 1fr 380px; gap: 48px; align-items: center; padding: 32px 0 }
  h1 { font-size: 30px; line-height: 1.2; margin: 0 0 20px }
  ol { padding-left: 22px; margin: 0 0 20px } li { margin: 0 0 10px }
  p { margin: 0 0 12px } .soft { color: var(--soft); font-size: 15px }
  figure { margin: 0; background: var(--card); border: 1px solid var(--line); border-radius: 18px; min-height: 380px; display: grid; place-items: center; padding: 24px; text-align: center }
  .code { position: relative; overflow: hidden; width: 330px; max-width: 100%; aspect-ratio: 1; background: #fff; border-radius: 6px }
  .code img { position: absolute; image-rendering: pixelated }
  main.wide { grid-template-columns: 1fr; gap: 0 } main.wide ol, main.wide .soft { display: none } main:not(.wide) .look { display: none }
  main.wide figure { min-height: 0; padding: 12px } main.wide img { max-width: 100%; max-height: calc(100vh - 260px); border-radius: 6px }
  #left { margin-top: 12px; color: var(--soft); font-variant-numeric: tabular-nums }
  button { font: inherit; padding: 10px 18px; border-radius: 10px; border: 1px solid var(--line); background: var(--card); color: var(--ink); cursor: pointer }
  @media (max-width: 760px) { main { grid-template-columns: 1fr; gap: 24px } }
</style></head><body><main id="main">
<section id="words"><h1>Sign LINE in on the tablet</h1>
<p class="look">This is what LINE shows on the tablet now. If your iPhone asks for a number, type the one below.</p>
<ol><li>On your iPhone, open LINE and tap the scan icon in the search box.</li>
<li>Scan the code on this page, then tap <b>Log in</b>.</li>
<li>If your iPhone asks for a number, type the one that appears here.</li></ol>
<p class="soft">Your iPhone stays the main device, and LINE on your computer stays signed in. Your iPhone may call the tablet “Android SDK built for arm64” or “sdk_gphone64_x86_64”.</p>
<p class="soft">If LINE refuses: on the iPhone, turn on Settings &gt; Account &gt; Allow login.</p></section>
<figure id="box"></figure>
</main><script>
const box = document.getElementById('box'), main = document.getElementById('main'), words = document.getElementById('words');
const STARTING = 'Starting the tablet. This takes about half a minute, or a few minutes when the computer is busy.';
let shown = '', over = false;
const say = (html) => { if (shown !== html) { box.innerHTML = '<div id="say">' + html + '</div>'; shown = html } };
async function look() {
  if (over || document.hidden) return;
  let s;
  try { s = await (await fetch('state', { cache: 'no-store' })).json() } catch { return say('The tablet’s page has stopped. You can close it.') }
  const wide = s.step === 'look';
  main.classList.toggle('wide', wide); box.classList.toggle('wide', wide);
  if (s.step === 'code' || s.step === 'look') {
    if (!shown.startsWith(s.step)) box.innerHTML = wide ? '<img alt="What LINE shows on the tablet">' : '<div><div class="code"><img alt="The code to scan"></div><div id="left"></div></div>';
    const img = box.querySelector('img');
    if (shown !== s.step + s.n) { img.src = 'picture?n=' + s.n; shown = s.step + s.n }
    if (wide) return;
    // The picture is the tablet's whole screen: show only the square with the code.
    const part = (n) => 100 * n / s.area.side + '%';
    Object.assign(img.style, { width: part(s.area.width), left: part(-s.area.left), top: part(-s.area.top) });
    document.getElementById('left').textContent = 'New code in ' + s.secondsLeft + ' s';
  } else if (s.step === 'signed-in') { over = true; words.innerHTML = '<h1>LINE is signed in on the tablet</h1><p>That was your only step. You can close this page.</p>'; say('Done') }
  else if (s.step === 'paused') { say('Still there?<br><br><button id="more">Show a new code</button>'); document.getElementById('more').onclick = () => fetch('more', { method: 'POST' }) }
  else if (s.step === 'problem') say('The tablet has a problem. The agent is told; you can close this page.')
  else say(s.step === 'new-code' ? 'Getting a new code' : STARTING);
}
async function poll() { try { await look() } finally { if (!over) setTimeout(poll, 1000) } }
say(STARTING); poll();
</script></body></html>`;

// Serves the page on this computer only. Resolves with the last view once LINE is signed in. Tests pass
// their own times, and a signal that closes the page.
export function serveSignIn(
  signIn,
  { port = 0, path = randomBytes(9).toString('base64url'), onUrl = () => {}, now = Date.now, times = {}, signal } = {},
) {
  const t = { ...TIMES, ...times };
  const base = `/${path}/`;
  let lastLook = -Infinity;
  let nextPeek = -Infinity;
  let failingSince = null;
  let resting = true; // the tablet stays off until somebody looks
  let last = null; // the picture that /state counts as number `pictures`
  let pictures = 0;
  let timer;
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const { port: mine } = server.address();
      // Only pages opened from this address: another website cannot reach it through a made-up name.
      if (req.headers.host !== `127.0.0.1:${mine}` || !req.url.startsWith(base)) return res.writeHead(404).end();
      const what = req.url.slice(base.length).split('?')[0];
      if (what === '') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE);
      if (what === 'more' && req.method === 'POST') {
        signIn.resume();
        return res.writeHead(204).end();
      }
      if (what === 'state') {
        lastLook = now();
        const { picture, texts, ...view } = signIn.view;
        return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...view, n: pictures }));
      }
      if (what === 'picture' && last) {
        return res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(last);
      }
      return res.writeHead(404).end();
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => {
      onUrl(`http://127.0.0.1:${server.address().port}${base}`);
      timer = setTimeout(tick, t.firstTick);
    });
    signal?.addEventListener('abort', () => close(() => resolve(signIn.view)), { once: true });

    function close(settle) {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      settle();
    }

    function tick() {
      const quiet = now() - lastLook;
      const looking = quiet < t.looking;
      try {
        let view = null;
        if (looking) {
          resting = false;
          view = signIn.step();
          if (view.picture && !last?.equals(view.picture)) {
            last = view.picture;
            pictures += 1;
          }
        } else if (!resting && now() >= nextPeek) {
          nextPeek = now() + t.peek;
          try {
            view = signIn.peek();
          } catch {
            // it is asked again; a tablet that never answers must still be turned off
          }
          if (!view && quiet > t.stopTablet) {
            signIn.rest();
            resting = true;
          }
        }
        failingSince = null;
        if (view?.step === 'signed-in') return linger(() => resolve(view));
      } catch (e) {
        failingSince = looking ? (failingSince ?? now()) : null;
        if (looking && now() - failingSince > t.giveUp) {
          signIn.show('problem');
          return linger(() => reject(e));
        }
      }
      timer = setTimeout(tick, t.tick);
    }

    // The page stays up long enough to say how it ended.
    function linger(settle) {
      timer = setTimeout(() => close(settle), t.linger);
    }
  });
}
