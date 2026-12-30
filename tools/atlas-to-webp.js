#!/usr/bin/env node
// Convert the built texture PNGs (the toys auto-atlas first of all) to lossless
// WebP.
//
// Cocos' own texture-compression presets only produce lossy WebP (cwebp -q N),
// which is what the packing panel offers next to PNG/JPG — and for pixel art
// that is either bigger than PNG (quality 100) or visibly artefacted (80).
// Lossless WebP is roughly half the size, so this post-build step does the
// conversion with sharp and patches the ImageAsset metadata so the runtime
// asks for the .webp file instead of the .png one.
//
// The format of an ImageAsset is stored in its import JSON as an index into the
// engine's extension list: ['.png', '.jpg', '.jpeg', '.bmp', '.webp', ...],
// so "0" becomes "4".
const fs = require('fs');
const path = require('path');

const PNG_FORMAT = '0';
const WEBP_FORMAT = '4';

// sharp ships with the Cocos/PinK CLI; reuse it instead of adding a dependency.
const SHARP_CANDIDATES = [
    process.env.COCOS_SHARP_PATH,
    'sharp',
    '/home/vlad/engines/cocos-cli-beta2/node_modules/sharp',
];

function loadSharp() {
    for (const candidate of SHARP_CANDIDATES) {
        if (!candidate) continue;
        try {
            return require(candidate);
        } catch (err) {
            // try the next one
        }
    }
    throw new Error('sharp not found (set COCOS_SHARP_PATH to its directory)');
}

function walk(dir, out = []) {
    if (!fs.existsSync(dir)) return out;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else out.push(full);
    }
    return out;
}

async function main() {
    const projectDir = process.argv[2] || path.resolve(__dirname, '..');
    const platform = process.env.PLATFORM || 'web-mobile';
    const assetsDir = path.join(projectDir, 'build', platform, 'assets');
    if (!fs.existsSync(assetsDir)) {
        console.log(`atlas-to-webp: no build at ${assetsDir}, skipping`);
        return;
    }
    const sharp = loadSharp();

    let converted = 0;
    let before = 0;
    let after = 0;

    for (const bundle of fs.readdirSync(assetsDir)) {
        const bundleDir = path.join(assetsDir, bundle);
        for (const png of walk(path.join(bundleDir, 'native'))) {
            if (!png.endsWith('.png')) continue;
            const uuid = path.basename(png, '.png');
            // Sub-assets of imported models (name@hash) keep their own metadata.
            if (uuid.includes('@')) continue;

            const importJson = path.join(bundleDir, 'import', uuid.slice(0, 2), `${uuid}.json`);
            if (!fs.existsSync(importJson)) continue;

            let record;
            try {
                record = JSON.parse(fs.readFileSync(importJson, 'utf8'));
            } catch (err) {
                continue;
            }
            const image = Array.isArray(record) && record[0] === 1 && Array.isArray(record[5])
                ? record[5][0]
                : null;
            if (!image || image.fmt !== PNG_FORMAT) continue;

            const pngSize = fs.statSync(png).size;
            const webp = await sharp(png).webp({ lossless: true, effort: 6 }).toBuffer();
            if (webp.length >= pngSize) continue;

            const webpPath = png.replace(/\.png$/, '.webp');
            fs.writeFileSync(webpPath, webp);
            fs.unlinkSync(png);
            image.fmt = WEBP_FORMAT;
            fs.writeFileSync(importJson, JSON.stringify(record));

            converted += 1;
            before += pngSize;
            after += webp.length;
            console.log(`  ${path.basename(png)}: ${(pngSize / 1024).toFixed(0)} KB -> ${(webp.length / 1024).toFixed(0)} KB (webp)`);
        }
    }

    if (converted) {
        const saved = (before - after) / 1024;
        console.log(`atlas-to-webp: ${converted} texture(s) converted, ${saved.toFixed(0)} KB saved`);
    } else {
        console.log('atlas-to-webp: nothing to convert');
    }
}

main().catch((err) => {
    console.error(`atlas-to-webp failed: ${err.message}`);
    process.exit(1);
});
