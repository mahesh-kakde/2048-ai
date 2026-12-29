const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function getHashedWasmPath(rootDir = ROOT) {
  const aiCode = fs.readFileSync(path.join(rootDir, 'js', 'ai.js'), 'utf8');
  const match = aiCode.match(/const WASM_BINARY_PATH = '([^']+)';/);
  if (!match) {
    throw new Error('WASM_BINARY_PATH constant missing in js/ai.js');
  }
  return match[1];
}

function hashBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
}

function toHashedRelPath(relPath, buf) {
  const parsed = path.posix.parse(relPath);
  const hashedName = `${parsed.name}.${hashBuffer(buf)}${parsed.ext}`;
  return parsed.dir ? `${parsed.dir}/${hashedName}` : hashedName;
}

function stripEmbeddedWasm(aiSource) {
  const updated = aiSource.replace(
    /const EMBEDDED_WASM_B64 = "[^"]*";/,
    'const EMBEDDED_WASM_B64 = "";'
  );
  if (updated === aiSource) {
    throw new Error('EMBEDDED_WASM_B64 constant missing in js/ai.js');
  }
  return updated;
}

function writeOutFile(outDir, relPath, content) {
  const dest = path.join(outDir, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
}

function rewriteHtmlAssetRefs(html, assetMap) {
  let out = html;
  for (const [origRel, hashedRel] of Object.entries(assetMap)) {
    const escaped = origRel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`((?:href|src)="\\/?)${escaped}(")`, 'g');
    out = out.replace(pattern, `$1${hashedRel}$2`);
  }
  return out;
}

// build clean static dist directory containing strictly runtime assets with content-hashed filenames
function buildDist(outDir = path.join(ROOT, 'dist'), rootDir = ROOT) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const wasmRel = getHashedWasmPath(rootDir);
  const wasmSrc = path.join(rootDir, wasmRel);
  if (!fs.existsSync(wasmSrc)) {
    throw new Error(`missing required runtime file: ${wasmRel}`);
  }
  writeOutFile(outDir, wasmRel, fs.readFileSync(wasmSrc));

  const hashableAssets = [
    'fonts/google-sans-latin.woff2',
    'style.css',
    'high-score-1.webp',
    'high-score-2.webp',
    'js/game.js',
    'js/ui.js',
    'js/ai.js',
    'js/ai_worker.js',
    'js/main.js',
    'js/analytics_consent.js'
  ];

  const assetMap = {};
  const copiedFiles = [wasmRel];

  for (const rel of hashableAssets) {
    const src = path.join(rootDir, rel);
    if (!fs.existsSync(src)) {
      throw new Error(`missing required runtime file: ${rel}`);
    }
    let content = fs.readFileSync(src);
    if (rel === 'style.css') {
      const fontOrig = 'fonts/google-sans-latin.woff2';
      const cssText = content.toString('utf8');
      if (!cssText.includes(fontOrig)) {
        throw new Error(`font asset reference missing in ${rel}`);
      }
      content = Buffer.from(cssText.split(fontOrig).join(assetMap[fontOrig]), 'utf8');
    } else if (rel === 'js/ai.js') {
      // production serves wasm via fetch(); keep embedded base64 only in source for local file:// use
      content = Buffer.from(stripEmbeddedWasm(content.toString('utf8')), 'utf8');
    } else if (rel === 'js/ai_worker.js') {
      const gameHashed = path.posix.basename(assetMap['js/game.js']);
      const aiHashed = path.posix.basename(assetMap['js/ai.js']);
      const origWorker = content.toString('utf8');
      const text = origWorker.replace("'game.js'", `'${gameHashed}'`).replace("'ai.js'", `'${aiHashed}'`);
      if (!text.includes(`'${gameHashed}'`) || !text.includes(`'${aiHashed}'`)) {
        throw new Error(`script reference missing in ${rel}`);
      }
      content = Buffer.from(text, 'utf8');
    } else if (rel === 'js/main.js') {
      const origMain = content.toString('utf8');
      const text = origMain.replace("'js/ai_worker.js'", `'${assetMap['js/ai_worker.js']}'`);
      if (text === origMain) {
        throw new Error(`worker reference missing in ${rel}`);
      }
      content = Buffer.from(text, 'utf8');
    }
    const hashedRel = toHashedRelPath(rel, content);
    assetMap[rel] = hashedRel;
    writeOutFile(outDir, hashedRel, content);
    copiedFiles.push(hashedRel);
  }

  for (const staticRel of ['favicon.ico', 'robots.txt']) {
    const src = path.join(rootDir, staticRel);
    if (!fs.existsSync(src)) {
      throw new Error(`missing required runtime file: ${staticRel}`);
    }
    writeOutFile(outDir, staticRel, fs.readFileSync(src));
    copiedFiles.push(staticRel);
  }

  for (const htmlRel of ['index.html', '404.html']) {
    const src = path.join(rootDir, htmlRel);
    if (!fs.existsSync(src)) {
      throw new Error(`missing required runtime file: ${htmlRel}`);
    }
    const rewritten = rewriteHtmlAssetRefs(fs.readFileSync(src, 'utf8'), assetMap);
    writeOutFile(outDir, htmlRel, rewritten);
    copiedFiles.push(htmlRel);
  }

  return copiedFiles;
}

if (require.main === module) {
  const copied = buildDist();
  console.log(`built dist/ with ${copied.length} runtime files`);
}

module.exports = { buildDist, getHashedWasmPath, stripEmbeddedWasm };