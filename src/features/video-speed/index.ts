import { defineFeature } from '../../core/feature.ts';

/** GIFs are plain MP4s from this path; real videos stream through MSE (a blob: src). */
const GIF_SRC = 'video.twimg.com/tweet_video/';

export default defineFeature({
  id: 'video-speed',
  name: 'Video speed',
  description: 'Every video starts at this speed. You can still change it per video.',
  default: false,
  keywords: ['playback', 'rate', 'faster', 'video', '1.25x', '1.5x', '2x'],
  options: {
    speed: {
      type: 'choice',
      default: '1.25',
      label: 'Default speed',
      choices: [
        { value: '0.75', label: '0.75×' },
        { value: '1.25', label: '1.25×' },
        { value: '1.5', label: '1.5×' },
        { value: '1.75', label: '1.75×' },
        { value: '2', label: '2×' },
      ],
    },
  },
  run(ctx) {
    const speed = Number(ctx.options.speed);
    // Set once per video, when it first plays: after X has attached its stream (which resets
    // the rate), and early enough that a speed picked in X's own menu afterwards sticks.
    const applied = new WeakSet<HTMLVideoElement>();
    document.addEventListener(
      'play',
      (event) => {
        const video = event.target;
        if (!(video instanceof HTMLVideoElement) || applied.has(video)) return;
        if (video.currentSrc.includes(GIF_SRC)) return;
        applied.add(video);
        video.playbackRate = speed;
      },
      // Media events don't bubble; capture still sees them.
      { capture: true, signal: ctx.signal },
    );
  },
});
