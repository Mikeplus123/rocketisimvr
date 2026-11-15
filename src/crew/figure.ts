/**
 * Crew furniture and crew: padded seat with harness and headrest, and a simple
 * suited astronaut (helmet, visor) with small idle motions. Three draw calls per figure.
 */
import * as THREE from 'three';
import { litMaterial, VBatch } from './vbatch';

export const SEAT = { eyeY: 1.12, eyeZ: -0.02 };
const PAD = 0x2f353e;
const SHELL = 0xe9ecef;
const STRAP = 0xff7a1a;

/** Reclined padded seat. Origin = floor under the seat, the sitter faces -z. */
export function addSeat(b: VBatch): void {
  // shell + pedestal
  b.box(0.5, 0.06, 0.52, SHELL, 0, 0.36, 0.02);
  b.box(0.22, 0.34, 0.3, 0x8d96a0, 0, 0.17, 0.08);
  b.box(0.56, 0.9, 0.07, SHELL, 0, 0.84, 0.31, 0.16);
  // cushions
  b.box(0.44, 0.09, 0.44, PAD, 0, 0.43, 0);
  b.box(0.44, 0.62, 0.09, PAD, 0, 0.8, 0.25, 0.16);
  b.pill(0.045, 0.5, PAD, -0.25, 0.8, 0.23, 0.16);
  b.pill(0.045, 0.5, PAD, 0.25, 0.8, 0.23, 0.16);
  // headrest with side wings
  b.box(0.3, 0.2, 0.1, PAD, 0, 1.24, 0.31, 0.16);
  b.box(0.06, 0.2, 0.16, PAD, -0.17, 1.24, 0.26, 0.16);
  b.box(0.06, 0.2, 0.16, PAD, 0.17, 1.24, 0.26, 0.16);
  // armrests
  b.box(0.07, 0.05, 0.36, SHELL, -0.3, 0.6, 0.02);
  b.box(0.07, 0.05, 0.36, SHELL, 0.3, 0.6, 0.02);
  // five-point harness
  b.box(0.045, 0.56, 0.012, STRAP, -0.1, 0.84, 0.19, 0.16, 0, 0.1);
  b.box(0.045, 0.56, 0.012, STRAP, 0.1, 0.84, 0.19, 0.16, 0, -0.1);
  b.box(0.36, 0.045, 0.012, STRAP, 0, 0.52, 0.06, 1.2);
  b.cyl(0.035, 0.02, 0xc9ced4, 0, 0.56, 0.1, 1.2);
}

export interface Figure {
  group: THREE.Group;
  /** @param brace 0..1: head back in the headrest, arms in (engine start, high g). */
  update(time: number, brace?: number): void;
}

/** A seated astronaut. Origin = the seat's origin (floor under the seat), facing -z. */
export function makeAstronaut(seed = 0, mat: THREE.Material = litMaterial()): Figure {
  const suit = 0xf4f5f7;
  const trim = [0x2a6fdb, 0xe4572e, 0x2e9e4f, 0xe0a100][seed % 4];
  const group = new THREE.Group();
  const body = new VBatch();
  // torso (leaning back with the seat), hips, legs, boots
  body.pill(0.17, 0.3, suit, 0, 0.78, 0.14, 0.16);
  body.box(0.3, 0.06, 0.02, trim, 0, 0.9, -0.02, 0.16);
  body.box(0.16, 0.14, 0.03, 0xc9ced4, 0, 0.74, -0.04, 0.16);
  body.pill(0.085, 0.3, suit, -0.11, 0.5, -0.12, Math.PI / 2 - 0.1);
  body.pill(0.085, 0.3, suit, 0.11, 0.5, -0.12, Math.PI / 2 - 0.1);
  body.pill(0.075, 0.28, suit, -0.11, 0.3, -0.34, 0.15);
  body.pill(0.075, 0.28, suit, 0.11, 0.3, -0.34, 0.15);
  body.box(0.12, 0.08, 0.24, 0x3a4048, -0.11, 0.1, -0.42);
  body.box(0.12, 0.08, 0.24, 0x3a4048, 0.11, 0.1, -0.42);
  // left arm resting on the armrest, backpack hose
  body.pill(0.06, 0.24, suit, -0.26, 0.84, 0.08, 0.3);
  body.pill(0.055, 0.24, suit, -0.29, 0.66, -0.1, Math.PI / 2 - 0.2);
  body.sph(0.06, 0x3a4048, -0.29, 0.64, -0.26);
  group.add(body.mesh(mat));

  // head: helmet + dark gold visor + neck ring
  const hb = new VBatch();
  hb.sph(0.16, suit, 0, 0, 0);
  hb.sph(0.135, 0x1a1f29, 0, 0.005, -0.06, 1, 0.82, 0.9);
  hb.sph(0.05, 0xd9a441, 0.05, 0.04, -0.165, 1, 0.5, 0.3);
  hb.cyl(0.12, 0.05, 0xb7bec6, 0, -0.14, 0.01);
  const head = hb.mesh(mat);
  head.position.set(0, 1.16, 0.2);
  group.add(head);

  // right arm: pivots at the shoulder, reaches for the panel now and then
  const ab = new VBatch();
  ab.pill(0.06, 0.24, suit, 0, -0.14, 0);
  ab.pill(0.055, 0.26, suit, 0, -0.3, -0.14, Math.PI / 2 - 0.5);
  ab.sph(0.06, 0x3a4048, 0, -0.36, -0.3);
  const arm = ab.mesh(mat);
  arm.position.set(0.25, 0.98, 0.14);
  group.add(arm);

  const phase = seed * 2.4;
  return {
    group,
    update(time: number, brace = 0): void {
      const t = time + phase;
      const free = 1 - brace;
      head.rotation.y = (Math.sin(t * 0.37) * 0.45 + Math.sin(t * 0.11) * 0.2) * free;
      head.rotation.x = Math.sin(t * 0.23) * 0.08 * free + brace * 0.12 + brace * Math.sin(t * 31) * 0.01;
      // reach out for ~2 s every ~11 s (never while braced)
      const k = Math.max(0, Math.sin(t * 0.57)) ** 6 * free;
      arm.rotation.x = -0.25 - k * 0.75 + Math.sin(t * 1.7) * 0.015 + brace * 0.3;
      arm.rotation.z = -k * 0.15 + brace * 0.18;
    },
  };
}

/** A space suit hanging on the airlock rack (same body, standing). */
export function addSuit(b: VBatch): void {
  const suit = 0xf4f5f7;
  b.pill(0.19, 0.36, suit, 0, 1.15, 0);
  b.box(0.3, 0.4, 0.14, 0xd5dae0, 0, 1.18, 0.16);
  b.pill(0.075, 0.5, suit, -0.27, 1.08, 0, 0, 0, 0.12);
  b.pill(0.075, 0.5, suit, 0.27, 1.08, 0, 0, 0, -0.12);
  b.pill(0.095, 0.56, suit, -0.11, 0.48, 0);
  b.pill(0.095, 0.56, suit, 0.11, 0.48, 0);
  b.box(0.14, 0.1, 0.26, 0x3a4048, -0.11, 0.08, -0.04);
  b.box(0.14, 0.1, 0.26, 0x3a4048, 0.11, 0.08, -0.04);
  b.sph(0.17, suit, 0, 1.62, 0);
  b.sph(0.14, 0x1a1f29, 0, 1.625, -0.06, 1, 0.82, 0.9);
  b.box(0.3, 0.05, 0.02, 0xe4572e, 0, 1.32, -0.185);
}
