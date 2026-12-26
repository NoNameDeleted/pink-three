import { Material } from 'cc';

export function createSpriteRendererMaterial(): Material {
    const material = new Material();
    material.initialize({ effectName: 'for2d/builtin-sprite-renderer' });
    return material;
}
