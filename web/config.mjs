// Display and import settings. Samples are deterministic simulations.
export const limits = {bytes: 5 * 1024 * 1024, rows: 50000, jumpMs: 100};
export const presets = [
  {name: 'Bench clock · 7 days', hours: 168, ppm: 0.62, step: null},
  {name: 'Clock correction · 3 days', hours: 72, ppm: -1.85, step: 42}
];
