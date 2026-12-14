// Two-tone palettes (ink = dark, paper = light), in the spirit of 1-bit engravings.
// The whole UI and every ship scene is drawn with exactly these two colours per mood.
export const PALETTES = {
  morning: { ink: '#1f2a2a', paper: '#e4e8d6' }, // harbour / lobby
  day:     { ink: '#2a2118', paper: '#ecdfc0' }, // discussion
  dusk:    { ink: '#2b1512', paper: '#e9a978' }, // voting
  night:   { ink: '#0b1322', paper: '#93b4c6' }, // night
  blood:   { ink: '#170505', paper: '#c8333a' }, // vampires won
  dawn:    { ink: '#22261a', paper: '#f1e6b8' }, // crew won
  jester:  { ink: '#1d1430', paper: '#d7b8e8' }, // jester won
};

// Mood for a phase (+ winner when the game is over).
export function moodFor(phase, winner) {
  switch (phase) {
    case 'NIGHT': return 'night';
    case 'DAY_DISCUSS': return 'day';
    case 'DAY_VOTE': return 'dusk';
    case 'GAME_OVER':
      if (winner === 'EVIL') return 'blood';
      if (winner === 'JESTER') return 'jester';
      if (winner === 'GOOD') return 'dawn';
      return 'day';
    default: return 'morning';
  }
}
