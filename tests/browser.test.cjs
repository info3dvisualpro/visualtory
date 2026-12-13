const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { join } = require('node:path');

// Serve the real UI without Google. Replace only the network and persistence boundaries.
async function exerciseReview() {
  const check = (condition, label) => {
    if (!condition) throw Error(label);
    checks.push(label);
  };
  const checks = [];
  const cards = () => [...document.querySelectorAll('#results details.review-card')];
  const bytes = new Uint8Array(await (await fetch('/fixture.jpg')).arrayBuffer());
  const photo = 'data:image/jpeg;base64,' + btoa(String.fromCharCode(...bytes));
  $('setupPanel').hidden = true;
  $('appContent').hidden = false;
  const store = [];
  let photoRequests = 0, submitted = 0;
  ready = true;
  syncError = '';
  sessionId = uuid();
  localKey = uuid();
  rev = 1;
  $('property').value = 'Test property';
  $('room').value = 'Living Room';
  $('agentName').value = 'Test agent';
  const make = (count) => Array.from({length: count}, (_, index) => {
    const id = uuid();
    return {
      id, sourcePhotoId:id, description:'Chair ' + index, quantity:1, unit:'unit', category:'Furniture',
      area:index < 25 ? 'Living Room' : 'Bedroom 1', state:'ready', saved:false, cropVersion:uuid(),
      original:photo, photo, originalRef:id+'-original.jpg', reason:''
    };
  });
  rpc = async (name) => { store.push(name); throw Error('Unexpected RPC: ' + name); };
  for (const [count, visible, pages] of [[0,0,1],[20,20,1],[21,20,2],[41,20,3]]) {
    items = make(count);
    render();
    check(cards().length === visible && $('pageLabel').textContent === '1 / ' + pages
      && $('pageControls').hidden === (pages === 1) && $('pageControlsBottom').hidden === (pages === 1),
    count + ' entries render the expected first page');
  }
  check(cards().every(d => !d.open && !d.querySelector('.item img').hasAttribute('src'))
    && getComputedStyle(cards()[0].querySelector('.review-thumbnail')).width === '40px',
  'collapsed cards have compact thumbnails and deferred detail images');
  $('expandReview').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  check(cards().every(d => d.open && d.querySelector('.item img').hasAttribute('src')), 'Expand All opens the current page');
  $('collapseReview').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  check(cards().every(d => !d.open && !d.querySelector('.item img').hasAttribute('src')), 'Collapse All closes image details');
  $('nextPage').click();
  $('nextPageBottom').click();
  check(cards().length === 1 && $('pageLabel').textContent === '3 / 3' && $('pageLabelBottom').textContent === '3 / 3',
    'top and bottom pagination share state');
  $('prevPageBottom').click();
  $('prevPage').click();
  check($('pageLabel').textContent === '1 / 3', 'both previous buttons return to the first page');
  $('areaFilter').value = 'Bedroom 1';
  $('areaFilter').dispatchEvent(new Event('change'));
  check(cards().length === 16 && $('pageControls').hidden, 'area filter repaginates matching entries');
  $('search').value = 'Chair 40';
  $('search').dispatchEvent(new Event('input'));
  check(cards().length === 1, 'search combines with the area filter');
  const item = items[40];
  item.review = true;
  reviewOpen.delete(item.id);
  item.original = item.photo = '';
  item.lazyCloud = true;
  ensureItemPhoto = async entry => { photoRequests++; entry.original = entry.photo = photo; };
  render();
  check(cards()[0].open && photoRequests === 0 && store.length === 0, 'flagged card opens without downloading cloud photos');
  cards()[0].querySelector('[data-issue-load]').click();
  await new Promise(resolve => setTimeout(resolve, 0));
  check(photoRequests === 1 && cards()[0].querySelector('.item img').getAttribute('src') === photo, 'cloud image loads on request');
  $('closePreview').click();
  item.review = false;
  submitBackgroundReport = async kind => { if (kind === 'finalize') submitted = items.length; };
  await finalizeInventory();
  check(submitted === 41, 'finalization includes entries outside the active filter and page');
  check(!!($('results').compareDocumentPosition($('report')) & Node.DOCUMENT_POSITION_FOLLOWING)
    && !!($('report').compareDocumentPosition($('liveExport')) & Node.DOCUMENT_POSITION_FOLLOWING)
    && !!($('liveExport').compareDocumentPosition($('documentPanel')) & Node.DOCUMENT_POSITION_FOLLOWING)
    && $('documentPanel').contains($('areaExportPanel')), 'finalize, progress and document results follow the review');
  check(!safeDocumentUrl('https://example.test/report.pdf', 'pdf'), 'document URLs are restricted to Google');
  return checks;
}

(async () => {
  const source = readFileSync(join(__dirname,'../src/Index.html'),'utf8');
  const backend = readFileSync(join(__dirname,'../src/Code.gs'),'utf8');
  const fixture = Buffer.from(backend.match(/base64Decode\('(\/9j\/[^']+)'\)/)[1], 'base64');
  const test = `<script>
    window.addEventListener('error', e => { document.body.dataset.failure = e.message; });
    (async () => {
      try {
        const deadline = Date.now() + 5000;
        while ($('setupForm').hidden && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
        if ($('setupForm').hidden) throw Error('Setup form failed to open.');
        const checks = await (${exerciseReview.toString()})();
        document.body.dataset.result = JSON.stringify(checks);
      } catch (e) { document.body.dataset.failure = e.message; }
    })();
  </script>`;
  const mock = '<script>window.google = {script:{run:{withSuccessHandler(fn){this.success=fn;return this},withFailureHandler(){return this},getWorkspaceStatus(){queueMicrotask(()=>this.success({version:"2.0.0-alpha.3",configured:false}))}}}};</script>';
  const html = source.replace('<script>', mock + '<script>').replace('</body>', test + '</body>');
  const server = createServer((req, res) => {
    if (req.url === '/fixture.jpg') {
      res.writeHead(200, {'Content-Type':'image/jpeg'});
      res.end(fixture);
    } else {
      res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
      res.end(html);
    }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    const chromium = spawn(process.env.VISUALTORY_CHROMIUM || 'chromium', [
      '--headless', '--no-sandbox', '--disable-gpu', '--use-gl=disabled', '--disable-dev-shm-usage',
      '--disable-background-networking', '--incognito', '--remote-debugging-port=0', 'about:blank'
    ], {stdio:['ignore','ignore','pipe']});
    const timeout = setTimeout(() => chromium.kill(), 15000);
    let socket, checks;
    try {
      const port = await new Promise((resolve, reject) => {
        let errors = '';
        chromium.stderr.on('data', buffer => {
          errors += buffer;
          const match = errors.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/);
          if (match) resolve(match[1]);
        });
        chromium.once('error', reject);
        chromium.once('close', (code, signal) => reject(Error(
          `Chromium exited (${code ?? signal}): ${errors.slice(-1200)}`
        )));
      });
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, {once:true});
        socket.addEventListener('error', reject, {once:true});
      });
      let requestId = 0;
      const send = (method, params) => new Promise((resolve, reject) => {
        const id = ++requestId;
        const receive = event => {
          const response = JSON.parse(event.data);
          if (response.id !== id) return;
          socket.removeEventListener('message', receive);
          if (response.error) reject(Error(response.error.message));
          else resolve(response.result);
        };
        socket.addEventListener('message', receive);
        socket.addEventListener('close', () => reject(Error('Browser connection closed.')), {once:true});
        socket.send(JSON.stringify({id, method, params}));
      });
      await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await send('Page.navigate',{url});
      const deadline = Date.now()+8000;
      while (Date.now() < deadline) {
        const state = await send('Runtime.evaluate',{
          expression:'document.body?.dataset.failure || document.body?.dataset.result || ""',
          returnByValue:true
        });
        const value = state.result.value;
        if (value) {
          assert.ok(value.startsWith('['), value);
          checks = JSON.parse(value);
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.ok(checks, 'Browser did not finish the review checks.');
    } finally {
      clearTimeout(timeout);
      if (socket) socket.close();
      chromium.kill();
    }
    for (const label of checks) console.log('PASS ' + label);
    console.log(`${checks.length} browser checks passed at a 390px viewport with mocked Apps Script.`);
  } finally {
    server.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
