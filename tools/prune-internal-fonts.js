#!/usr/bin/env node
// Remove unused built-in OpenSans fonts from the built internal bundle.
//
// The CLI unconditionally appends "debug-renderer" to includeModules, which
// pulls four OpenSans TTFs (~0.8 MB) into the internal bundle even though the
// game uses its own pixel font. This post-build step removes those font assets
// from the internal bundle config and pack, deletes their native files, and
// drops them from settings.engine.builtinAssets.
const fs = require('fs');
const path = require('path');

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const FONT_PATH_RE = /\/default_fonts\/builtin-freetype\/OpenSans-/;

function compressUuid(uuid) {
    const hex = uuid.replace(/-/g, '');
    if (hex.length !== 32) {
        return uuid;
    }
    let out = hex.slice(0, 2);
    for (let i = 2; i < 32; i += 3) {
        const h1 = parseInt(hex[i], 16);
        const h2 = parseInt(hex[i + 1], 16);
        const h3 = parseInt(hex[i + 2], 16);
        out += BASE64[(h1 << 2) | (h2 >> 2)];
        out += BASE64[((h2 & 3) << 4) | h3];
    }
    return out;
}

function walk(dir, fn) {
    if (!fs.existsSync(dir)) {
        return;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, fn);
        } else {
            fn(full, entry.name);
        }
    }
}

function removeEmptyDirs(dir, root) {
    if (!fs.existsSync(dir)) {
        return;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            removeEmptyDirs(path.join(dir, entry.name), root);
        }
    }
    if (dir !== root && fs.readdirSync(dir).length === 0) {
        fs.rmdirSync(dir);
    }
}

const buildDir = process.argv[2] || path.join(__dirname, '..', 'build', 'web-mobile');
const internalDir = path.join(buildDir, 'assets', 'internal');
const configPath = path.join(internalDir, 'config.json');

if (!fs.existsSync(configPath)) {
    console.error(`prune-internal-fonts: internal bundle not found at ${configPath}`);
    process.exit(1);
}

const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const removedIndices = new Set();
const removedCompressed = new Set();
const removedFiles = new Set();

for (const [key, value] of Object.entries(config.paths || {})) {
    const assetPath = Array.isArray(value) ? value[0] : value;
    if (typeof assetPath === 'string' && FONT_PATH_RE.test(assetPath)) {
        const index = Number(key);
        removedIndices.add(index);
        removedCompressed.add(config.uuids[index]);
        removedFiles.add(path.basename(assetPath));
    }
}

if (removedIndices.size === 0) {
    console.log('prune-internal-fonts: no builtin OpenSans fonts found');
    process.exit(0);
}

// Load and prune each packed asset file.
for (const [packName, packIndices] of Object.entries(config.packs || {})) {
    const packPath = path.join(internalDir, config.importBase || 'import', packName.slice(0, 2), `${packName}.json`);
    if (!fs.existsSync(packPath)) {
        continue;
    }
    const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
    const entries = pack[5];
    if (!Array.isArray(entries) || entries.length !== packIndices.length) {
        console.warn(`prune-internal-fonts: unexpected pack layout in ${packPath}, skipping pack rewrite`);
        continue;
    }
    const keep = [];
    for (let pos = 0; pos < entries.length; pos++) {
        if (removedIndices.has(packIndices[pos])) {
            const entry = entries[pos];
            const fileName = entry && entry[0] && entry[0][0] && entry[0][0][2];
            if (typeof fileName === 'string') {
                removedFiles.add(fileName);
            }
            continue;
        }
        keep.push(entries[pos]);
    }
    pack[5] = keep;
    fs.writeFileSync(packPath, JSON.stringify(pack));
}

// Reindex the internal bundle config: drop font uuids/paths and remap pack lists.
const oldToNew = new Map();
const newUuids = [];
config.uuids.forEach((uuid, oldIndex) => {
    if (removedIndices.has(oldIndex)) {
        return;
    }
    oldToNew.set(oldIndex, newUuids.length);
    newUuids.push(uuid);
});

const newPaths = {};
for (const [key, value] of Object.entries(config.paths || {})) {
    const oldIndex = Number(key);
    if (removedIndices.has(oldIndex)) {
        continue;
    }
    newPaths[String(oldToNew.get(oldIndex))] = value;
}

const newPacks = {};
for (const [packName, packIndices] of Object.entries(config.packs || {})) {
    newPacks[packName] = packIndices
        .filter((oldIndex) => !removedIndices.has(oldIndex))
        .map((oldIndex) => oldToNew.get(oldIndex));
}

config.uuids = newUuids;
config.paths = newPaths;
config.packs = newPacks;
fs.writeFileSync(configPath, JSON.stringify(config));

// Delete the native TTF files (and any now-empty directories).
const nativeDir = path.join(internalDir, config.nativeBase || 'native');
walk(nativeDir, (full, name) => {
    if (removedFiles.has(name)) {
        fs.unlinkSync(full);
    }
});
removeEmptyDirs(nativeDir, nativeDir);

// Drop the removed font uuids from settings.engine.builtinAssets.
const settingsPath = path.join(buildDir, 'src', 'settings.json');
if (fs.existsSync(settingsPath)) {
    const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    const engine = settings.engine;
    if (engine && Array.isArray(engine.builtinAssets)) {
        engine.builtinAssets = engine.builtinAssets.filter((uuid) => !removedCompressed.has(compressUuid(uuid)));
    }
    fs.writeFileSync(settingsPath, JSON.stringify(settings));
}

console.log(`prune-internal-fonts: removed ${removedIndices.size} builtin font(s)`);
