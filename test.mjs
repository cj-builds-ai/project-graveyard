// Drives headless Chrome over CDP with a mocked GitHub API. Run: node test.mjs
import {spawn} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync} from 'node:fs';
import assert from 'node:assert';

const dir = new URL('.', import.meta.url).pathname;
const out = dir + 'test-output';
rmSync(out, {recursive: true, force: true}); mkdirSync(out);
const profile = mkdtempSync('/tmp/graveyard-');
const chrome = spawn('google-chrome', ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], {stdio: 'ignore', env: {...process.env, TMPDIR: '/tmp'}});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pass = msg => console.log('PASS  ' + msg);
try {
  for (let i = 0; i < 300 && !existsSync(profile + '/DevToolsActivePort'); i++) await sleep(100);
  await sleep(300);
  const port = readFileSync(profile + '/DevToolsActivePort', 'utf8').split('\n')[0];
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0, api = () => ({body: []});
  const pending = new Map(), errors = [], requests = [];
  const send = (method, params = {}) => new Promise((res, rej) => {
    pending.set(++id, m => m.error ? rej(new Error(m.error.message)) : res(m.result));
    ws.send(JSON.stringify({id, method, params}));
  });
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) pending.get(m.id)(m);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
    if (m.method === 'Network.requestWillBeSent') requests.push(m.params.request.url);
    if (m.method === 'Fetch.requestPaused') {           // no request ever leaves the machine
      const {requestId, request} = m.params;
      const r = api(new URL(request.url));
      if (r.fail) return send('Fetch.failRequest', {requestId, errorReason: 'InternetDisconnected'});
      const headers = {'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
        'Access-Control-Expose-Headers': 'x-ratelimit-reset, retry-after', ...r.headers};
      setTimeout(() => send('Fetch.fulfillRequest', {requestId, responseCode: r.status || 200,
        responseHeaders: Object.entries(headers).map(([name, value]) => ({name, value})),
        body: Buffer.from(JSON.stringify(r.body ?? {})).toString('base64')}).catch(() => {}), r.delay || 0);
    }
  };
  const js = async expression => {
    const r = await send('Runtime.evaluate', {expression, returnByValue: true});
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const until = async expression => {
    for (let i = 0; i < 100; i++) { if (await js(expression)) return; await sleep(50); }
    throw new Error('timed out: ' + expression + ' | status: ' + await js(`document.getElementById('status').textContent`));
  };
  const shot = async name => writeFileSync(`${out}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', {captureBeyondViewport: true})).data, 'base64'));
  const canvasPng = async () => Buffer.from((await js(`document.getElementById('c').toDataURL()`)).split(',')[1], 'base64');
  const register = () => js(`[...document.querySelectorAll('#register li')].map(li => li.textContent)`);
  const status = () => js(`document.getElementById('status').textContent`);
  const label = () => js(`document.getElementById('c').getAttribute('aria-label')`);
  const noOverflow = () => js(`document.documentElement.scrollWidth <= innerWidth`);
  const dig = async user => {
    await js(`document.getElementById('user').value=${JSON.stringify(user)}; document.getElementById('dig').click()`);
    await until(`!document.getElementById('dig').disabled && document.getElementById('status').textContent !== 'Digging…'`);
  };

  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Fetch.enable', {patterns: [{urlPattern: 'https://*'}, {urlPattern: 'http://*'}]});
  await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 2, mobile: true});
  await send('Browser.setDownloadBehavior', {behavior: 'allow', downloadPath: out});

  // Offline: demo cemetery and download.
  await send('Network.emulateNetworkConditions', {offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1});
  await send('Page.navigate', {url: 'file://' + dir + 'index.html'});
  await sleep(800);
  await js(`document.getElementById('demo').click()`);
  assert.strictEqual((await register()).length, 8);
  assert(await noOverflow(), 'no horizontal scroll at 390px');
  assert(requests.every(u => /^(file|data|blob):/.test(u)), 'demo makes no network requests');
  await shot('mobile-demo');
  await js(`document.getElementById('dl').click()`);
  const file = out + '/project-graveyard.png';
  for (let i = 0; i < 50 && !existsSync(file); i++) await sleep(100);
  const png = readFileSync(file);
  assert.strictEqual(png.subarray(1, 4).toString(), 'PNG');
  assert.strictEqual(png.readUInt32BE(16), 1080);
  assert.strictEqual(png.readUInt32BE(20), await js(`document.getElementById('c').height`));
  assert(png.equals(await canvasPng()), 'download matches preview');
  pass(`offline demo, 8 graves, PNG ${png.readUInt32BE(16)}x${png.readUInt32BE(20)} (${png.length} bytes)`);
  await send('Network.emulateNetworkConditions', {offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1});

  const old = '2019-03-01T00:00:00Z', now = new Date().toISOString();
  const repo = (name, extra = {}) => ({name, created_at: '2018-01-01T00:00:00Z', pushed_at: old, size: 10, stargazers_count: 0, open_issues_count: 0, language: 'Python', ...extra});

  // Forks and live repos are excluded; hostile text stays text.
  const evil = '<img src=x onerror="window.pwned=1">';
  api = () => ({body: [repo('old-one'), repo(evil, {language: '<script>window.pwned=1</script>'}), repo('a-fork', {fork: true}), repo('alive', {pushed_at: now}), repo('empty', {size: 0, pushed_at: null})]});
  await dig('@someone');
  const names = (await register()).map(t => t.slice(0, t.indexOf(': ')));
  assert.deepStrictEqual(names.sort(), [evil, 'empty', 'old-one'].sort());
  assert(await js(`!window.pwned && !document.querySelector('#register img')`), 'repo text is not parsed as HTML');
  assert.match(await label(), /@someone\. 3 graves/);
  assert(requests.some(u => u.startsWith('https://api.github.com/users/someone/repos?') && u.includes('direction=asc')));
  const first = await register();
  await dig('someone');
  assert.deepStrictEqual(await register(), first, 'causes of death are stable');
  pass('forks and active repos ignored, hostile text inert, stable causes');

  // Stress: many repos, long unbroken names, pagination cap.
  let pages = 0;
  api = () => { pages++; return {body: Array.from({length: 100}, (_, i) => repo('W'.repeat(90) + pages + '-' + i, {stargazers_count: 99999, language: 'L'.repeat(60)}))}; };
  await dig('hoarder');
  assert.strictEqual(pages, 3);
  assert.match(await status(), /only the 300/);
  assert.strictEqual((await register()).length, 300);
  assert.strictEqual(await js(`document.getElementById('c').height`), 300 + 6 * 500 + 130, 'at most 12 headstones');
  assert(await noOverflow(), 'long names do not overflow');
  writeFileSync(`${out}/stress.png`, await canvasPng());
  pass('300 repos, 3-page cap, 12 headstones, long names');

  // Empty results.
  for (const [body, expected] of [[[], /No public repos/], [[repo('f', {fork: true})], /Only forks/], [[repo('x', {pushed_at: now})], /still breathing/]]) {
    api = () => ({body});
    await dig('quiet');
    assert.match(await label(), expected);
  }
  writeFileSync(`${out}/vacant.png`, await canvasPng());
  pass('no repos / only forks / nothing abandoned');

  // Errors.
  const reset = String(Math.floor(Date.now() / 1000) + 600);
  for (const [response, expected] of [
    [{status: 404}, /No GitHub user called "nobody"/],
    [{status: 403, headers: {'x-ratelimit-reset': reset}}, /rate limit.*in about (9|10|11) min/],
    [{status: 429, headers: {'retry-after': '120'}}, /rate limit.*in about 2 min/],
    [{status: 500}, /error 500/],
    [{body: {message: 'odd'}}, /unreadable/],
    [{fail: true}, /Could not reach GitHub/]
  ]) {
    api = () => response;
    await dig('nobody');
    assert.match(await status(), expected);
    assert.strictEqual(await js(`document.getElementById('dl').disabled`), false);
  }
  const before = requests.length;
  await dig('../bad name');
  assert.match(await status(), /Enter a GitHub username/);
  assert.strictEqual(requests.length, before, 'invalid names are not requested');
  await shot('mobile-error');
  pass('404, rate limits, 500, bad JSON, network failure, invalid name');

  // A slow lookup must not overwrite the demo chosen afterwards.
  api = () => ({body: [repo('late')], delay: 500});
  await js(`document.getElementById('user').value='slow'; document.getElementById('dig').click(); document.getElementById('demo').click()`);
  await sleep(900);
  assert.strictEqual((await register()).length, 8);
  assert.strictEqual(await status(), '');
  pass('stale response ignored');

  // Age threshold.
  await js(`const a=document.getElementById('age'); a.value='48'; a.dispatchEvent(new Event('change'))`);
  assert((await register()).length < 8);
  pass('age threshold re-filters');

  await js(`document.getElementById('user').value=''; document.getElementById('age').value='12'; document.getElementById('demo').click()`);
  await send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 900, deviceScaleFactor: 1, mobile: false});
  await sleep(300);
  assert(await noOverflow());
  await shot('desktop-demo');
  assert.deepStrictEqual(errors, []);
  pass('desktop layout, no page errors');
  console.log('ALL PASSED. Screenshots in ' + out);
  ws.close();
} finally {
  chrome.kill();
  await sleep(500);
  rmSync(profile, {recursive: true, force: true});
}
