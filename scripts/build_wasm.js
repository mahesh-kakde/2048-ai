const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function buildWasm(rootDir = ROOT) {
  const tmpWasm = path.join(os.tmpdir(), `engine.${process.pid}.wasm`);
  const cPath = path.join(rootDir, 'wasm', 'engine.c');
  try {
    execFileSync('zig', [
      'cc',
      '-target', 'wasm32-freestanding',
      '-O3',
      '-Wl,--no-entry',
      '-Wl,--strip-all',
      '-Wl,-z,stack-size=1048576',
      '-o', tmpWasm,
      cPath
    ], { stdio: 'inherit' });

    const buf = fs.readFileSync(tmpWasm);
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
    const rel = `wasm/engine.${hash}.wasm`;
    const wasmDir = path.join(rootDir, 'wasm');

    for (const name of fs.readdirSync(wasmDir)) {
      if (/^engine\.[0-9a-f]+\.wasm$/.test(name)) {
        fs.rmSync(path.join(wasmDir, name), { force: true });
      }
    }

    fs.writeFileSync(path.join(rootDir, rel), buf);

    const aiPath = path.join(rootDir, 'js', 'ai.js');
    let ai = fs.readFileSync(aiPath, 'utf8');
    ai = ai.replace(
      /const EMBEDDED_WASM_B64 = "[^"]*";/,
      `const EMBEDDED_WASM_B64 = "${buf.toString('base64')}";`
    );
    ai = ai.replace(
      /const WASM_BINARY_PATH = '[^']+';/,
      `const WASM_BINARY_PATH = '${rel}';`
    );
    fs.writeFileSync(aiPath, ai);
    return { rel, bytes: buf.length };
  } finally {
    fs.rmSync(tmpWasm, { force: true });
  }
}

if (require.main === module) {
  const res = buildWasm();
  console.log(`built ${res.rel} (${res.bytes} bytes)`);
}

module.exports = { buildWasm };