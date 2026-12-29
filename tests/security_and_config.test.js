const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ROOT, getWasmBinaryPath, resolveVercelHeaders } = require('./helpers/load_game');
const { buildDist } = require('../scripts/build_dist');

test('legacy v2/v3 model files and script tags remain excluded from production runtime', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scriptSrcs = [...html.matchAll(/<script\s+src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(scriptSrcs, ['js/game.js', 'js/ui.js', 'js/ai.js', 'js/main.js', 'js/analytics_consent.js']);

  for (const legacy of ['model/pdf_tables_v4.bin', 'model/tuples_v3.bin', 'js/nn.js', 'js/tablebase.js', 'js/tuple.js']) {
    assert.equal(fs.existsSync(path.join(ROOT, legacy)), false, `legacy artifact exists: ${legacy}`);
  }

  let totalBytes = Buffer.byteLength(html, 'utf8');
  for (const rel of [...scriptSrcs, 'style.css', getWasmBinaryPath()]) {
    totalBytes += fs.statSync(path.join(ROOT, rel)).size;
  }
  assert.ok(totalBytes < 160 * 1024, `core source exceeds budget: ${totalBytes} bytes`);
});

test('404 page uses root-relative stylesheet and home navigation routes', () => {
  const html = fs.readFileSync(path.join(ROOT, '404.html'), 'utf8');
  assert.ok(html.includes('href="/style.css"'));
  assert.ok(html.includes('src="/js/analytics_consent.js"'));
  assert.ok(html.includes('data-consent-bar'));
  assert.ok(html.includes('href="/"'));
  assert.equal(/href="style\.css"/.test(html), false);
});

test('vercel.json enforces hashed asset immutability and strict CSP without unsafe directives', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const hashedPath = '/' + getWasmBinaryPath();

  assert.equal(resolveVercelHeaders(cfg, hashedPath)['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(resolveVercelHeaders(cfg, '/fonts/google-sans-latin.a1b2c3d4.woff2')['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(resolveVercelHeaders(cfg, '/style.a1b2c3d4.css')['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(resolveVercelHeaders(cfg, '/high-score-1.a1b2c3d4.webp')['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(resolveVercelHeaders(cfg, '/js/ai.a1b2c3d4.js')['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(resolveVercelHeaders(cfg, '/js/ai_worker.a1b2c3d4.js')['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(resolveVercelHeaders(cfg, '/js/analytics_consent.a1b2c3d4.js')['Cache-Control'], 'public, max-age=31536000, immutable');
  assert.equal(resolveVercelHeaders(cfg, '/favicon.ico')['Cache-Control'], 'public, max-age=86400, stale-while-revalidate=604800');
  assert.equal(resolveVercelHeaders(cfg, '/robots.txt')['Cache-Control'], 'public, max-age=3600');
  assert.equal(resolveVercelHeaders(cfg, '/style.css')['Cache-Control'], undefined);
  assert.equal(resolveVercelHeaders(cfg, '/js/ai.js')['Cache-Control'], undefined);
  assert.equal(resolveVercelHeaders(cfg, '/wasm/engine.wasm')['Cache-Control'], 'public, max-age=0, must-revalidate');
  assert.equal(resolveVercelHeaders(cfg, '/wasm/engine.c')['Cache-Control'], 'public, max-age=0, must-revalidate');

  const headers = resolveVercelHeaders(cfg, '/');
  const csp = headers['Content-Security-Policy'];
  assert.ok(csp && csp.includes("script-src 'self' 'wasm-unsafe-eval' https://*.clarity.ms"));
  assert.ok(csp.includes("worker-src 'self';"));
  assert.ok(csp.includes("style-src 'self';"));
  assert.ok(csp.includes("font-src 'self';"));
  assert.ok(csp.includes("img-src 'self' data: https://*.clarity.ms https://c.bing.com;"));
  assert.ok(csp.includes("connect-src 'self' https://*.clarity.ms;"));
  assert.equal(csp.includes('fonts.googleapis.com'), false);
  assert.equal(csp.includes('fonts.gstatic.com'), false);
  assert.ok(csp.includes("object-src 'none'"));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.equal(csp.includes("'unsafe-inline'"), false);
  assert.equal(/\s'unsafe-eval'(?:\s|;|$)/.test(csp), false);

  assert.equal(headers['Cross-Origin-Resource-Policy'], 'same-origin');
  assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin');
  assert.equal(headers['Access-Control-Allow-Origin'], undefined);
  assert.equal(headers['Vary'], undefined);

  for (const file of ['index.html', '404.html']) {
    const content = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(content), false);
    assert.equal(/\sstyle\s*=/i.test(content), false);
    assert.equal(/\son[a-z]+\s*=/i.test(content), false);
  }
});

test('accessibility markup, reduced motion, reflow overflow, and wcag aa contrast hold', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /id="modal-overlay"[^>]*role="dialog"[^>]*aria-modal="true"/);
  assert.match(html, /class="modal-tabs"[^>]*role="tablist"/);
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*aria-controls="tab-benchmark"/);
  assert.match(html, /id="tab-benchmark"[^>]*role="tabpanel"[^>]*aria-labelledby="tab-btn-benchmark"/);
  assert.match(html, /id="game-announcer"[^>]*aria-live="polite"/);

  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /html,\s*body\s*\{[^}]*overflow:\s*hidden/);
  assert.match(css, /html,\s*body\s*\{[^}]*height:\s*100dvh/);
  assert.match(css, /\.board-wrapper\s*\{[^}]*touch-action:\s*none/);
  assert.match(css, /\.board\s*\{[^}]*touch-action:\s*none/);

  const lum = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const cr = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const varMap = Object.fromEntries([...css.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)].map(m => [m[1], m[2]]));

  assert.ok(cr(varMap['--text'], varMap['--bg']) >= 4.5, '--text contrast on --bg < 4.5');
  assert.ok(cr(varMap['--text-light'], varMap['--bg']) >= 4.5, '--text-light contrast on --bg < 4.5');
  for (const v of [2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048]) {
    assert.ok(cr(varMap['--tile-text-dark'], varMap[`--tile-${v}`]) >= 4.5, `tile-${v} contrast < 4.5`);
  }
  assert.ok(cr('#ffffff', varMap['--accent']) >= 4.5, 'primary button contrast < 4.5');
  assert.ok(cr(varMap['--tile-text-dark'], varMap['--surface-elevated']) >= 4.5, 'score card contrast < 4.5');
  assert.ok(cr(varMap['--tile-text-dark'], varMap['--surface-muted']) >= 4.5, 'best card contrast < 4.5');
  assert.ok(cr(varMap['--tile-text-dark'], varMap['--surface-subtle']) >= 4.5, 'hud neutral card contrast < 4.5');
  assert.ok(cr(varMap['--accent-hover'], varMap['--accent-soft']) >= 4.5, 'hud best card contrast < 4.5');
  assert.ok(cr(varMap['--text-light'], varMap['--surface-muted']) >= 4.5, 'hud invalid card contrast < 4.5');
  assert.ok(cr('#b91c1c', '#fef2f2') >= 4.5, 'hud danger card contrast < 4.5');
  assert.ok(cr('#78350f', '#fffbeb') >= 4.5, 'turbo / notice contrast < 4.5');
  assert.ok(cr(varMap['--accent'], varMap['--bg']) >= 4.5, '404 hero number contrast < 4.5');
});

test('benchmark images use stripped WebP assets with intrinsic dimensions and eager modal visibility', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'High Score [1].jpg')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'High Score [2].jpg')), false);

  let totalBytes = 0;
  for (const imgName of ['high-score-1.webp', 'high-score-2.webp']) {
    const data = fs.readFileSync(path.join(ROOT, imgName));
    totalBytes += data.length;
    assert.equal(data.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(data.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.equal(data.includes(Buffer.from('EXIF')), false, `${imgName} contains EXIF`);
    assert.equal(data.includes(Buffer.from('XMP ')), false, `${imgName} contains XMP`);
    assert.equal(data.includes(Buffer.from('ICCP')), false, `${imgName} contains ICC profile`);
  }
  assert.ok(totalBytes < 100 * 1024, `webp assets exceed 100 KB budget: ${totalBytes} bytes`);

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /src="high-score-1\.webp"[^>]*width="1080"[^>]*height="2340"/);
  assert.match(html, /src="high-score-2\.webp"[^>]*width="1080"[^>]*height="2340"/);
  assert.equal(/loading="lazy"/.test(html), false, 'modal benchmark images must not defer loading with lazy');
});

test('dist build strictly includes runtime assets and excludes notebooks, c source, tests, and docs', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'notebooks')), false, 'obsolete notebooks/ should not exist on master');

  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  assert.equal(cfg.buildCommand, 'node scripts/build_dist.js');
  assert.equal(cfg.outputDirectory, 'dist');

  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), '2048-dist-test-'));
  try {
    buildDist(tmpOut, ROOT);
    const listRel = (dir, base = '') => {
      const files = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const rel = base ? `${base}/${entry.name}` : entry.name;
        if (entry.isDirectory()) files.push(...listRel(path.join(dir, entry.name), rel));
        else files.push(rel);
      }
      return files;
    };
    const actual = listRel(tmpOut).sort();
    const expectedPatterns = [
      /^404\.html$/,
      /^favicon\.ico$/,
      /^fonts\/google-sans-latin\.[0-9a-f]{8}\.woff2$/,
      /^high-score-1\.[0-9a-f]{8}\.webp$/,
      /^high-score-2\.[0-9a-f]{8}\.webp$/,
      /^index\.html$/,
      /^js\/ai\.[0-9a-f]{8}\.js$/,
      /^js\/ai_worker\.[0-9a-f]{8}\.js$/,
      /^js\/analytics_consent\.[0-9a-f]{8}\.js$/,
      /^js\/game\.[0-9a-f]{8}\.js$/,
      /^js\/main\.[0-9a-f]{8}\.js$/,
      /^js\/ui\.[0-9a-f]{8}\.js$/,
      /^robots\.txt$/,
      /^style\.[0-9a-f]{8}\.css$/,
      new RegExp('^' + getWasmBinaryPath().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')
    ];
    assert.equal(actual.length, expectedPatterns.length);
    for (const pat of expectedPatterns) {
      assert.ok(actual.some(f => pat.test(f)), `missing hashed runtime asset matching ${pat}`);
    }

    const builtHtml = fs.readFileSync(path.join(tmpOut, 'index.html'), 'utf8');
    const built404 = fs.readFileSync(path.join(tmpOut, '404.html'), 'utf8');
    const hashedFont = actual.find(f => /^fonts\/google-sans-latin\.[0-9a-f]{8}\.woff2$/.test(f));
    const hashedCss = actual.find(f => /^style\.[0-9a-f]{8}\.css$/.test(f));
    const hashedGame = actual.find(f => /^js\/game\.[0-9a-f]{8}\.js$/.test(f));
    const hashedAi = actual.find(f => /^js\/ai\.[0-9a-f]{8}\.js$/.test(f));
    const hashedWorker = actual.find(f => /^js\/ai_worker\.[0-9a-f]{8}\.js$/.test(f));
    const hashedConsent = actual.find(f => /^js\/analytics_consent\.[0-9a-f]{8}\.js$/.test(f));
    const hashedMain = actual.find(f => /^js\/main\.[0-9a-f]{8}\.js$/.test(f));
    assert.ok(builtHtml.includes(`href="${hashedCss}"`));
    assert.ok(builtHtml.includes(`src="${hashedAi}"`));
    assert.ok(builtHtml.includes(`src="${hashedConsent}"`));
    assert.ok(built404.includes(`href="/${hashedCss}"`));
    assert.ok(built404.includes(`src="/${hashedConsent}"`));
    assert.equal(/href="style\.css"/.test(builtHtml), false);
    assert.equal(/href="\/style\.css"/.test(built404), false);

    const builtWorkerCode = fs.readFileSync(path.join(tmpOut, hashedWorker), 'utf8');
    assert.ok(builtWorkerCode.includes(path.posix.basename(hashedGame)));
    assert.ok(builtWorkerCode.includes(path.posix.basename(hashedAi)));
    const builtMainCode = fs.readFileSync(path.join(tmpOut, hashedMain), 'utf8');
    assert.ok(builtMainCode.includes(`'${hashedWorker}'`));

    const builtCss = fs.readFileSync(path.join(tmpOut, hashedCss), 'utf8');
    assert.ok(builtCss.includes(`url('${hashedFont}')`));
    assert.equal(builtCss.includes("url('fonts/google-sans-latin.woff2')"), false);

    const builtAiCode = fs.readFileSync(path.join(tmpOut, hashedAi), 'utf8');
    assert.ok(builtAiCode.includes('const EMBEDDED_WASM_B64 = "";'));
    let distCoreBytes = Buffer.byteLength(builtHtml, 'utf8');
    for (const rel of [hashedCss, hashedAi, hashedWorker, hashedConsent, hashedMain, actual.find(f => /^js\/game\./.test(f)), actual.find(f => /^js\/ui\./.test(f)), getWasmBinaryPath()]) {
      distCoreBytes += fs.statSync(path.join(tmpOut, rel)).size;
    }
    assert.ok(distCoreBytes < 120 * 1024, `built dist core runtime exceeds 120 KB budget: ${distCoreBytes} bytes`);
    assert.equal(fs.existsSync(path.join(tmpOut, 'wasm', 'engine.c')), false);
    assert.equal(fs.existsSync(path.join(tmpOut, 'package.json')), false);
    assert.equal(fs.existsSync(path.join(tmpOut, 'tests')), false);
    assert.equal(fs.existsSync(path.join(tmpOut, 'README.md')), false);
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test('noscript fallback, global footer, corner symmetry notes, and repo documentation links align', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const html404 = fs.readFileSync(path.join(ROOT, '404.html'), 'utf8');
  assert.match(html, /<title>2048-ai \| Mahesh Kakde<\/title>/);
  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/2048\.maheshkakde\.com\/"/);
  assert.match(html, /<noscript>[\s\S]*class="noscript-banner"[\s\S]*<\/noscript>/);
  assert.match(html, /4-corner symmetry rotation/);
  assert.match(html404, /<title>404 not found \| 2048-ai<\/title>/);
  assert.match(html404, /<a href="\/" class="btn btn-primary" id="home-btn">home<\/a>/);
  assert.equal(/back to game/i.test(html404), false);
  assert.equal(/<a\b[^>]*class="error-logo"/.test(html404), false);
  const techModal = html.slice(html.indexOf('id="tab-technical"'), html.indexOf('id="tab-technical"') + 2000);
  assert.equal(/github\.com/.test(techModal), false);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const expectedTag = `v${pkg.version}`;
  for (const page of [html, html404]) {
    assert.ok(page.includes(`<span class="version-tag">${expectedTag}</span>`), `version tag mismatch (${expectedTag})`);
    assert.match(page, /Created by <a href="https:\/\/maheshkakde\.com"[^>]*>Mahesh Kakde<\/a>/);
    assert.match(page, /<a href="https:\/\/github\.com\/mahesh-kakde\/2048-ai"[^>]*>GitHub<\/a>/);
  }

  for (const rel of ['index.html', '404.html', 'style.css', 'vercel.json', 'js/game.js', 'js/ui.js', 'js/ai.js', 'js/ai_worker.js', 'js/main.js', 'js/analytics_consent.js']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/(?:127\.0\.0\.1|localhost|file:\/\/)/i.test(content), false, `local URL found in ${rel}`);
  }

  const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
  assert.match(css, /\.noscript-banner\s*\{/);

  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /https:\/\/github\.com\/mahesh-kakde\/2048-ai\.git/);
  assert.match(readme, /2048\.maheshkakde\.com/);
});