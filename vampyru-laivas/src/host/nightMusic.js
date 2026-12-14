import { useEffect, useRef } from 'react';

// Clips cut from the soundtrack (13:17–14:18, 14:18–15:18, 20:20–21:24).
const CLIPS = ['/audio/night-1.mp3', '/audio/night-2.mp3', '/audio/night-3.mp3'];
const VOLUME = 0.8;
const FADE_MS = 1500;

function fade(audio, to, ms, done) {
  clearInterval(audio._fade);
  const from = audio.volume;
  const start = performance.now();
  audio._fade = setInterval(() => {
    const t = Math.min(1, (performance.now() - start) / ms);
    audio.volume = from + (to - from) * t;
    if (t === 1) { clearInterval(audio._fade); if (done) done(); }
  }, 30);
}

function play(audio) {
  audio.play().catch(() => {
    // Autoplay blocked until the page is clicked: try again on the next click/tap.
    const retry = () => { if (audio._wanted) audio.play().catch(() => {}); };
    window.addEventListener('pointerdown', retry, { once: true });
  });
}

/**
 * Host screen music (used only by the host's Fleet view, never on players' phones): while it is night a random clip plays (looping if the night is long),
 * pauses with the game and fades out when night ends. Each night picks a different clip.
 */
export function useNightMusic(night, paused, muted) {
  const audioRef = useRef(null);
  const lastRef = useRef(-1);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    if (!night) return undefined;
    let i = Math.floor(Math.random() * CLIPS.length);
    if (i === lastRef.current) i = (i + 1) % CLIPS.length;
    lastRef.current = i;
    const audio = new Audio(CLIPS[i]);
    audio.loop = true;
    audio.volume = 0;
    audio.muted = mutedRef.current;
    audioRef.current = audio;
    return () => {
      audio._wanted = false;
      audioRef.current = null;
      fade(audio, 0, FADE_MS, () => { audio.pause(); audio.src = ''; });
    };
  }, [night]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (paused) {
      audio._wanted = false;
      fade(audio, 0, 400, () => audio.pause());
    } else {
      audio._wanted = true;
      play(audio);
      fade(audio, VOLUME, FADE_MS);
    }
  }, [night, paused]);
}
