export const DEG = Math.PI / 180;
export const SWING = 'Swing';
export const SPRITE = 'Sprite';

// The card is authored for the 1080x1920 portrait design. The project uses a
// fixed-width screen policy, so on a wide screen the visible height in UI
// units shrinks and the card takes a huge share of it. Keep its height at most
// this fraction of the screen; portrait screens are left untouched.
export const CARD_MAX_HEIGHT_RATIO = 0.15;
// Gap between the card and the bottom edge in the authored scene. It is scaled
// by the same factor as the card, otherwise it stays huge on wide screens.
export const CARD_BOTTOM_MARGIN = 40;
// Nickname pop when the author card switches to a new subject.
export const AUTHOR_PULSE_DURATION = 0.4;
export const AUTHOR_PULSE_AMPLITUDE = 0.2;
export const CONFETTI_COLORS: Array<[number, number, number]> = [
    [255, 214, 92],
    [255, 120, 150],
    [104, 220, 198],
    [255, 152, 76],
    [134, 196, 255],
    [255, 244, 210],
];
// Attention pop on the sound button when a sound-producing object is tapped
// while sound is muted.
export const SOUND_PULSE_DURATION = 0.4;
export const SOUND_PULSE_AMPLITUDE = 0.35;
// Expanding rings that radiate from the sound button on the same tap.
export const SOUND_WAVE_COUNT = 2;
export const SOUND_WAVE_DELAY = 0.14;
export const SOUND_WAVE_DURATION = 0.65;
export const SOUND_WAVE_END_SCALE = 3.0;
// Sound-imitating word flying out of the muted sound button.
export const SOUND_WORD_DURATION = 2.0;
export const SOUND_WORD_FONT_SIZE = 72;
export const SOUND_WORD_WAVES = 2.5;
export const SOUND_WORD_AMPLITUDE = 0.035;
// Toggle bar height as a fraction of the visible screen height. With the
// fixed-width policy a constant UI size looks huge in landscape and tiny in
// portrait; tying it to height keeps it consistent on both.
export const TOGGLE_BAR_HEIGHT_RATIO = 0.07;
export const TOGGLE_BAR_MARGIN = 24;
// Cosine threshold for switching the tree while a person is focused: hide it
// on the face side (where it would block the camera), show it from behind.
export const PERSON_FOCUS_TREE_FRONT_DOT = 0.12;

// Hanging 3D ornaments that live as prefab instances inside `tree_group`.
export const MODEL_NAMES = ['Necoark', 'fonar', 'bells'] as const;
// Front-facing camera azimuth per model (degrees), copied from the three.js
// port where it was checked visually.
export const MODEL_FRONT_ANGLE: Record<string, number> = {
    Necoark: 180,
    Neokark: 180,
    fonar: 90,
    bells: 0,
};
// Author credits shown in the card when a 3D ornament is tapped.
export const MODEL_AUTHOR: Record<string, { autor: string; link: string }> = {
    Necoark: { autor: 'VantaMare art', link: 'https://t.me/VantaMare/11' },
    Neokark: { autor: 'VantaMare art', link: 'https://t.me/VantaMare/11' },
    fonar: { autor: 'ueut', link: 'https://t.me/ueutkm/44' },
    bells: { autor: 'ueut', link: 'https://t.me/ueutkm/44' },
};

// While focused, the user can orbit around the subject within this range before
// the focus is released.
export const FOCUS_ORBIT_EXIT_ANGLE = 65 * DEG;

// Adaptive quality: phones start in the lightweight mode, other devices drop
// into it when the average frame rate stays below this threshold.
export const LOW_QUALITY_FPS_THRESHOLD = 30;
export const LOW_QUALITY_FPS_WINDOW = 1.0;
export const LOW_QUALITY_FPS_WINDOWS = 2;
export const LOW_QUALITY_FPS_WARMUP = 2.0;
