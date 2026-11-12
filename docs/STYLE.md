# LAST LIGHT – art style guide

**Look:** grounded industrial realism, slightly cinematic. Clean, believable shapes.

1. **No plain boxes.** Every hard edge has a small bevel (`bevelBox` / `box()` in
   `src/parts/geo.ts` bevels automatically; chamfered extrusions for profiles).
2. **Every surface has detail:** panel seams, bolts, vents, stencils, edge wear. Use the
   shared trim sheet (`trimBox(..., strip)` in `src/kit/kit.ts`) instead of new textures.
3. **One palette** (`PALETTE` in `src/world/materials.ts`): off-white enamel, light gray,
   graphite, brushed steel, safety orange, safety yellow / black hazard stripes,
   emergency red, small blueprint-blue accents for powered screens only.
   No other colours except decals. Natural ground (grass, gravel, wood poles) stays muted.
4. **One material library** (`LIB()` in `src/world/materials.ts`). Shared instances only:
   never `new MeshStandardMaterial` in a model, never clone per mesh. Old keys
   (`worldMaterial`, part `materials()`) are aliases into the library.
5. **Real-world scale, metres:** door 2.1 x 1.0, railing 1.1, desk 0.75, chair seat 0.45,
   locker 1.9, barrel 0.88 x 0.58, car 4.5 x 1.8 x 1.45, utility pole 9.5, fence 2.4.
   Rocket parts keep their catalog sizes.
6. **Markings:** generic launch-facility stencils, part codes (`PN 0417-A`), warning signs.
   Facility name **MERIDIAN LAUNCH COMPLEX**, pad **LC-1**, emblem = ring + rising chevron
   + star. **Never** the NASA logo / insignia or any real agency or company mark.
7. **Light:** emissive only for screens (blueprint blue), LED strips (soft white),
   lamps (warm) and warning lights (orange / red). Bloom does the rest.
8. **Hero = the rocket.** Parts get the best materials (panelled enamel, brushed steel,
   heat-tinted nozzles); everything around it is quieter and darker.
9. **Downloaded .glb models** go through `conformModel()` (materials replaced by the
   closest library material, scale + pivot normalised) so they match procedural models.
10. **Check:** open `/?gallery` – every kit model on one page under neutral light.
