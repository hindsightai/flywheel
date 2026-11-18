// Palette and small shared helpers for the mantis shrimp Short.
'use strict';
const PAL = {
  // World: water from the lit surface down to the deep, sand, reef
  waterTop: '#8ee8e1', waterMid: '#2bb3c4', waterDeep: '#136f93', waterFar: '#1c8fae',
  sand: '#f4d7a1', sandDark: '#e2b97c', sandLine: '#b7864e',
  rock: '#7d6fb0', rockLine: '#3d3468',
  coralPink: '#ff7fa8', coralOrange: '#ff9f43', coralPurple: '#9b6bd6', coralYellow: '#ffd34a', coralTeal: '#3ad6b3',
  kelp: '#2f9e6a', kelpLine: '#145c3d',
  // Mantis shrimp (peacock): green body, orange-red legs, pink-red raptorial arms, orange antennal scales, blue tail
  body: '#58c46b', bodyLine: '#1e5a37', bodyTop: '#a7e36b',
  leg: '#ff5a3c', legLine: '#8a1f12',
  arm: '#ff4f7b', armLine: '#7d1233', club: '#ff7a5c', clubFace: '#ffe3c7',
  scale: '#ffa11c', scaleEdge: '#e8344e',
  stalk: '#3fbf8f', sclera: '#f2fff8', iris: '#17ad9f', pupil: '#13202a',
  tail: '#3a7bff', tailTip: '#ffb21d', spot: '#2a2350',
  // Snail
  shell: '#f7b267', shellStripe: '#d0703a', shellLine: '#7a3a14', snail: '#a8d4e6', snailLine: '#2f5f78',
  // Blueprint
  bp: '#123d6e', bpDeep: '#0c2c52', bpLine: '#e9f6ff', bpCyan: '#7ff3ff', bpFaint: '#4a7fb0', bpOrange: '#ff9f1c',
  // Room (aquarium gag)
  wall: '#ffe3c2', wallStripe: '#ffd2a6', floor: '#c98f58', glass: '#bff3ff',
  ink: '#2a1f2d',
};

// Convenience: progress of an event (Motion.ev with the film clock).
const ev = (t, t0, d, e) => Motion.ev(t, t0, d, e);
