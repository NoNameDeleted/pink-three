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
require('/home/vlad/engines/cocos-cli-beta2/dist/cli.js');
