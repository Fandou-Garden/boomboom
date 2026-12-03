/** Player-only character skins. Opponents keep their own sheet regardless. */
export const SKINS = {
  default: {
    id: 'default',
    label: '默认',
    sheet: 'assets/character-player-sheet.png',
    portrait: 'assets/portrait-player.png',
    room: 'assets/ui/room-character.png',
  },
  '22': {
    id: '22',
    label: '22',
    sheet: 'assets/skins/character-22-sheet.png?v=5',
    portrait: 'assets/skins/portrait-22.png?v=5',
    room: 'assets/skins/room-character-22.png?v=5',
  },
  '33': {
    id: '33',
    label: '33',
    sheet: 'assets/skins/character-33-sheet.png?v=5',
    portrait: 'assets/skins/portrait-33.png?v=5',
    room: 'assets/skins/room-character-33.png?v=5',
  },
};

export const DEFAULT_SKIN_ID = 'default';

/** Unknown or stale ids fall back to the default skin. */
export function normalizeSkinId(id) {
  return typeof id === 'string' && Object.hasOwn(SKINS, id) ? id : DEFAULT_SKIN_ID;
}

export function skinAssets(id) {
  return SKINS[normalizeSkinId(id)];
}
