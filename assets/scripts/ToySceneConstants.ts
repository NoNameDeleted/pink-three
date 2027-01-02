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
// Paper-doll dance to its focus track: a quick vertical squash on each beat
// and a slight left-right turn over two beats.
export const DANCE_SQUASH_Y = 0.2;
export const DANCE_SQUASH_X = 0.1;
export const DANCE_YAW_DEG = 20;
export const DANCE_DEFAULT_BPM = 190;
export const DANCE_DEFAULT_BEAT_OFFSET = 0.25;
// Cosine threshold for switching the tree while a person is focused: hide it
// on the face side (where it would block the camera), show it from behind.
export const PERSON_FOCUS_TREE_FRONT_DOT = 0.12;
// Hysteresis for hiding people that block the focused subject: a person has to
// stay occluded this long before hiding, and stay clear this long before
// showing again, so borderline overlaps do not flicker frame to frame.
export const FOCUS_OCCLUSION_HIDE_DELAY = 0.08;
export const FOCUS_OCCLUSION_SHOW_DELAY = 0.16;

// Hanging 3D ornaments. Their prefabs live in the resources bundle and are
// instantiated after the first frame (see ToyScene.loadModels) instead of
// being prefab instances in the scene, so they do not delay the initial load.
export const MODEL_NAMES = ['Necoark', 'fonar', 'bells'] as const;
export const MODEL_RESOURCES: Record<string, string> = {
    Necoark: 'models/Nekoarc/Nekoarc',
    fonar: 'models/fonar/fonar',
    bells: 'models/bells/bells',
};
// Placement copied from the scene overrides that used to hold these prefab
// instances.
export const MODEL_PLACEMENT: Record<string, { position: [number, number, number]; scale: number }> = {
    Necoark: { position: [192, 21, -4], scale: 50 },
    fonar: { position: [3, -6, -181], scale: 70 },
    bells: { position: [-112.274, -33.052, 2], scale: 110 },
};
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
// When the camera is closer than the overview distance, dragging rotates
// proportionally slower, down to this factor, so close-ups stay controllable.
export const ORBIT_MIN_DISTANCE_SPEED_FACTOR = 0.25;

// White target circles on the front of the wooden-target paper doll. Positions
// are in raw pixels of the 32x64 front texture, origin top-left; radii include
// a few pixels of slack so the small circles are easy to tap.
export interface TargetCircle {
    x: number;
    y: number;
    r: number;
}

export const HIT_TARGETS: Record<string, TargetCircle[]> = {
    'garland/tf/tf_front': [
        { x: 17, y: 9, r: 4.2 },   // head
        { x: 17, y: 24, r: 5.2 },  // torso
    ],
};
// "HIT!" sticker rising straight up from a target circle and receding slightly
// away from the camera, shifting from yellow to red over its lifetime.
export const HIT_POP_DURATION = 2.4;
export const HIT_POP_MIN_HEIGHT = 56;
export const HIT_POP_MAX_HEIGHT = 220;
export const HIT_POP_HEIGHT_RATIO = 0.42; // of the person's on-screen height
export const HIT_POP_TRAVEL_RATIO = 1.1;  // of the person's on-screen height
export const HIT_POP_MIN_TRAVEL = 120;
export const HIT_POP_END_SCALE = 0.72;    // recedes slightly into the distance
export const HIT_POP_COLOR_START = [255, 216, 61];   // yellow
export const HIT_POP_COLOR_END = [232, 52, 42];      // red
export const HIT_POP_FADE_START = 0.78;

// Wooden doll destruction and restoration after a target hit.
export const HIT_BREAK_RESTORE_TIME = 3.5;
export const HIT_SPLINTER_COUNT = 28;
export const HIT_SPLINTER_COLORS: Array<[number, number, number]> = [
    [190, 163, 130],
    [148, 116, 84],
    [112, 84, 60],
    [214, 190, 155],
];
// Forward/back wobble when the doll is tapped outside the circles.
// HIT_SWAY_AMPLITUDE is the starting tilt in degrees — change this to make
// the wobble stronger or weaker (e.g. 5 for subtle, 15 for exaggerated).
export const HIT_SWAY_AMPLITUDE = 10;
export const HIT_SWAY_DECAY = 2.2;
export const HIT_SWAY_OMEGA = 12;
export const HIT_SWAY_DURATION = 1.3;

// "?" help button next to the sound toggle and the short tutorial window it
// opens. The window's top-left corner sits exactly on the button, so the
// button looks like part of it, and the window unfolds out of that corner.
export const TUTOR_BUTTON_SIZE = 88;       // same as the sound toggle
export const TUTOR_BUTTON_GAP = 12;        // gap to the sound toggle
export const TUTOR_ICON_Y_SHIFT = 0.23;   // of the icon font size, lifts the glyph to the centre
export const TUTOR_PANEL_MAX_WIDTH = 820; // the panel widens up to the right buttons
export const TUTOR_PANEL_PADDING_Y = 44;
export const TUTOR_PANEL_PADDING_RIGHT = 50;
export const TUTOR_PANEL_TEXT_GAP = 16;    // gap between the button and the text
// The window's type is sized from the visible screen height: on portrait
// screens the window spans the whole width (and covers the button bars),
// on landscape screens it sits beside the buttons and stays compact.
export const TUTOR_PANEL_COVER_FONT_RATIO = 0.03;  // of the visible screen height
export const TUTOR_PANEL_SIDE_FONT_RATIO = 0.05;  // landscape
export const TUTOR_PANEL_LINE_HEIGHT_RATIO = 1.0; // line height vs font size
export const TUTOR_PANEL_TEXT_GAP_RATIO = 0.45;    // gap after the "?" button
export const TUTOR_PANEL_PADDING_Y_RATIO = 0.75;   // top/bottom padding
export const TUTOR_PANEL_PADDING_RIGHT_RATIO = 1.0; // right padding
export const TUTOR_PANEL_FONT_SIZE = 48;
export const TUTOR_PANEL_LINE_HEIGHT = 42;
export const TUTOR_PANEL_SCREEN_MARGIN = 20;
export const TUTOR_PANEL_MAX_HEIGHT_RATIO = 0.62; // of the visible screen height
export const TUTOR_PANEL_OPEN_TIME = 0.26; // seconds, grows out of the button
export const TUTOR_PANEL_CLOSE_TIME = 0.16; // seconds, collapses back into it
export const TUTOR_PANEL_SLICE_SCALE = 4; // pixel frame stays crisp
export const TUTOR_PANEL_FRAME_PX = 4;    // border of panels/dialogue_box_96x36 in texture px
export const TUTOR_PANEL_FRAME_RATIO = 0.0083; // frame thickness of the visible screen height
export const TUTOR_TEXT = [
    '• Колесо мыши или щипок — приближение',
    '• ПКМ или двойное касание — сдвиг камеры',
    '• Клик по спрайту — просмотр и автор',
    '• Кнопки справа — видимость ёлки и хоровода',
    '• Кнопка звука — включить или выключить музыку',
    '• Кнопка «?» — открыть или закрыть эту подсказку',
].join('\n');
