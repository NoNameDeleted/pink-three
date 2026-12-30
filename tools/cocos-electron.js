// Wrapper to run the Cocos CLI under Electron-as-Node.
//
// The CLI's native image module (`gl`) is compiled for Electron's ABI (146),
// not for system Node. Running it with `ELECTRON_RUN_AS_NODE=1 <electron> ...`
// makes the ABI match. Commander also detects `process.versions.electron`
// and mis-parses argv unless `process.defaultApp` is set, so we set it here.
//
// Usage:
//   ELECTRON_RUN_AS_NODE=1 <pinK electron> tools/cocos-electron.js build --project . --platform web-mobile
process.defaultApp = true;

const fs = require('fs');
const path = require('path');

const CLI_DIR = '/home/vlad/engines/cocos-cli-beta2';
if (!process.env.COCOS_CLI_GL_NODE) {
  // The CLI's own webgl.node is built for a different Node ABI, and the gl
  // module loads libEGL.so from the binding's directory, so use the binding
  // that ships inside the PinK host (same Electron ABI, ANGLE libs alongside).
  const appDir = path.dirname(process.execPath);
  const candidates = [
    path.join(appDir, 'resources', 'app', 'node_modules', 'gl', 'build', 'Release', 'webgl.node'),
    path.join(appDir, '..', 'Resources', 'app', 'node_modules', 'gl', 'build', 'Release', 'webgl.node'),
  ];
  const binding = candidates.find((candidate) => fs.existsSync(candidate));
  if (binding) {
    process.env.COCOS_CLI_GL_NODE = binding;
  }
}

require(path.join(CLI_DIR, 'dist', 'cli.js'));
