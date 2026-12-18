// Parse a .glb and print the min/max of all POSITION accessors (node-local).
const fs = require('fs');

function parseGlb(file) {
    const buf = fs.readFileSync(file);
    if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not glb');
    let off = 12;
    let json = null;
    let bin = null;
    while (off < buf.length) {
        const len = buf.readUInt32LE(off);
        const type = buf.readUInt32LE(off + 4);
        const data = buf.subarray(off + 8, off + 8 + len);
        if (type === 0x4e4f534a) json = JSON.parse(data.toString('utf8'));
        else if (type === 0x004e4942) bin = data;
        off += 8 + len;
    }
    return { json, bin };
}

for (const f of process.argv.slice(2)) {
    const { json } = parseGlb(f);
    let min = [Infinity, Infinity, Infinity];
    let max = [-Infinity, -Infinity, -Infinity];
    let count = 0;
    for (const mesh of json.meshes || []) {
        for (const prim of mesh.primitives || []) {
            const ai = prim.attributes && prim.attributes.POSITION;
            if (ai == null) continue;
            const acc = json.accessors[ai];
            if (acc.min && acc.max) {
                count++;
                for (let i = 0; i < 3; i++) {
                    min[i] = Math.min(min[i], acc.min[i]);
                    max[i] = Math.max(max[i], acc.max[i]);
                }
            }
        }
    }
    const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    console.log(f.split('/').pop(), 'prims', count, 'min', min.map((v) => v.toFixed(2)), 'max', max.map((v) => v.toFixed(2)), 'size', size.map((v) => v.toFixed(2)));
}
