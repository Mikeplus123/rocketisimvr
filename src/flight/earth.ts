/**
 * Earth, sky and atmosphere in one shader.
 *
 * The planet is not a mesh: every pixel intersects its view ray with a
 * real-size sphere analytically (in a form that stays exact from 2 m above
 * the ground to orbit), so there is no tessellation and no jitter. The same
 * ray is marched through the air to get the blue sky at the pad, the sky
 * fading to black with altitude and the thin blue rim seen from space.
 *
 * The surface (continents in a Blue Marble style) and the clouds are
 * generated once on the GPU into cube maps; the shader adds finer detail.
 */
import * as THREE from 'three';
import { CONFIG } from '../config';
import { GROUND_DROP, type LocalFrame } from './frame';

const NOISE = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float vnoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 6; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 4.1);
      a *= 0.5;
    }
    return s;
  }
`;

const BAKE_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Surface bake. Earth-fixed frame: x points at the launch pad (on the
 * equator), y is east at the pad, z is north. rgb = land colour (also under
 * the sea), a = height where 0.5 is the coast line.
 */
const BAKE_SURFACE = /* glsl */ `
  varying vec3 vDir;
  ${NOISE}
  void main() {
    vec3 d = normalize(vDir);
    float warp = fbm(d * 2.6 + 11.0);
    float h = fbm(d * 1.55 + vec3(3.1, 7.3, 1.7) + warp * 0.9);
    h = 0.5 + (h - 0.49) * 1.25 + (fbm(d * 7.0 + 4.0) - 0.5) * 0.16;
    // launch site: land to the west, open sea to the east (like Cape Canaveral)
    float distPad = acos(clamp(d.x, -1.0, 1.0));
    float w = exp(-pow(distPad / 0.11, 2.0));
    float eastKm = d.y * 6371.0;
    float coast = eastKm - 3.2 - (vnoise(vec3(d.z * 55.0, 3.0, 5.0)) - 0.5) * 60.0 * smoothstep(0.004, 0.03, abs(d.z));
    float site = 0.5 - clamp(coast / 500.0, -0.2, 0.2);
    h = mix(h, site, w);

    float lat = asin(clamp(d.z, -1.0, 1.0));
    float alat = abs(lat) * 57.2958;
    float moist = fbm(d * 3.3 + 20.0);
    float rough = fbm(d * 9.0 + 40.0);
    vec3 forest = vec3(0.07, 0.17, 0.06);
    vec3 jungle = vec3(0.05, 0.19, 0.05);
    vec3 grass = vec3(0.17, 0.24, 0.08);
    vec3 desert = vec3(0.50, 0.39, 0.23);
    vec3 rock = vec3(0.30, 0.26, 0.21);
    vec3 tundra = vec3(0.32, 0.33, 0.25);
    vec3 ice = vec3(0.74, 0.77, 0.80);
    // dry belts around 25 degrees, wet tropics and temperate zones
    float dry = smoothstep(0.52, 0.36, moist + 0.22 * abs(sin(lat * 3.4)) - 0.11 + smoothstep(8.0, 30.0, alat) * 0.0);
    dry *= smoothstep(8.0, 20.0, alat) * (1.0 - smoothstep(34.0, 46.0, alat));
    vec3 col = mix(jungle, forest, smoothstep(12.0, 36.0, alat));
    col = mix(col, grass, smoothstep(0.42, 0.6, rough) * 0.75);
    col = mix(col, desert, dry);
    col = mix(col, tundra, smoothstep(50.0, 64.0, alat + (moist - 0.5) * 14.0));
    float high = smoothstep(0.60, 0.70, h);
    col = mix(col, rock, high * 0.8);
    col = mix(col, ice, smoothstep(0.70, 0.76, h) * smoothstep(20.0, 50.0, alat + 20.0));
    col = mix(col, ice, smoothstep(66.0, 74.0, alat + (rough - 0.5) * 16.0));
    // coastal plain around the launch site: scrub and sand
    col = mix(col, vec3(0.13, 0.18, 0.07), w * 0.8);
    gl_FragColor = vec4(col, clamp(h, 0.0, 1.0));
  }
`;

/**
 * Flight frame -> geographic direction. The launch pad is put at Kennedy Space Center (28.57 N, 80.65 W):
 * a launch due east from there flies in a plane tilted 28.5 degrees to the equator, which is the plane the
 * 2-D simulation flies in. (Simplification: the Earth turns about the normal of that plane, not its real pole.)
 */
const GEO = /* glsl */ `
  vec2 geoUv(vec3 d) {
    float cl = cos(0.4987), sl = sin(0.4987), co = cos(-1.4076), so = sin(-1.4076);
    vec3 g = d.x * vec3(cl * co, cl * so, sl) + d.y * vec3(-so, co, 0.0) + d.z * vec3(-sl * co, -sl * so, cl);
    return vec2(atan(g.y, g.x) / 6.2831853 + 0.5, asin(clamp(g.z, -1.0, 1.0)) / 3.14159265 + 0.5);
  }
`;

/**
 * Surface from NASA Blue Marble Next Generation (topography + bathymetry, December 2004; NASA Earth
 * Observatory / Reto Stockli), public/nasa/earth_day_2k.jpg. rgb = the picture, a = coast height derived
 * from its colour (water is blue-dominant).
 */
const BAKE_SURFACE_NASA = /* glsl */ `
  varying vec3 vDir;
  uniform sampler2D uDay;
  ${GEO}
  void main() {
    vec3 t = texture2D(uDay, geoUv(normalize(vDir))).rgb;
    float water = smoothstep(0.0, 0.06, t.b - max(t.r, t.g) - 0.01);
    gl_FragColor = vec4(pow(t, vec3(1.6)) * 0.8, 0.5 + (0.5 - water) * 0.24);
  }
`;

const BAKE_CLOUDS = /* glsl */ `
  varying vec3 vDir;
  ${NOISE}
  void main() {
    vec3 d = normalize(vDir);
    float lat = asin(clamp(d.z, -1.0, 1.0));
    // swirl: warp the lookup twice
    vec3 q = d * 2.4 + vec3(5.2, 1.3, 8.1);
    vec3 w1 = vec3(fbm(q), fbm(q + 5.2), fbm(q + 9.1)) - 0.5;
    vec3 w2 = vec3(fbm(q * 2.0 + w1 * 2.2 + 2.0), fbm(q * 2.0 + w1 * 2.2 + 7.0), fbm(q * 2.0 + w1 * 2.2 + 13.0)) - 0.5;
    float c = fbm(d * 3.6 + w1 * 1.7 + w2 * 0.9);
    // storm tracks at mid latitudes, a broken band at the equator, clear deserts
    float belt = 0.10 * exp(-pow(lat / 0.14, 2.0)) + 0.13 * exp(-pow((abs(lat) - 0.85) / 0.3, 2.0)) - 0.07 * exp(-pow((abs(lat) - 0.42) / 0.14, 2.0));
    c = smoothstep(0.47, 0.74, c + belt);
    // fair weather over the launch site
    float site = exp(-pow(acos(clamp(d.x, -1.0, 1.0)) / 0.085, 2.0));
    c *= 1.0 - 0.8 * site;
    gl_FragColor = vec4(c, c, c, 1.0);
  }
`;

/**
 * Same clouds (procedural, NOT NASA data) in r / b; g = city lights from NASA Black Marble 2016
 * (Suomi NPP VIIRS; NASA Earth Observatory), public/nasa/earth_night_2k.jpg.
 */
const BAKE_CLOUDS_NASA = BAKE_CLOUDS.replace('varying vec3 vDir;', `varying vec3 vDir;\n  uniform sampler2D uNight;\n${GEO}`).replace(
  'gl_FragColor = vec4(c, c, c, 1.0);',
  'float nl = smoothstep(0.14, 0.7, dot(texture2D(uNight, geoUv(d)).rgb, vec3(0.5, 0.4, 0.1)));\n    gl_FragColor = vec4(c, nl, c, 1.0);',
);

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * viewMatrix * vec4(position * 10.0 + cameraPosition, 1.0);
    gl_Position = p;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uCamUp;
  uniform float uCamR;
  uniform float uCamAlt;
  uniform float uC;
  uniform float uCAtm;
  uniform float uCCloud;
  uniform float uCloudAlt;
  uniform vec3 uSun;
  uniform mat3 uToEarth;
  uniform mat3 uToInertial;
  uniform vec3 uPadPos;
  uniform vec3 uPadEast;
  uniform vec3 uPadSouth;
  uniform vec3 uCamFwd;
  uniform float uLogFC;
  uniform float uPixel;
  uniform float uTime;
  uniform float uCity;
  uniform float uCitySweep;
  uniform float uStorm;
  uniform float uNasa;
  uniform samplerCube uSurface;
  uniform samplerCube uClouds;
  varying vec3 vDir;
  ${NOISE}

  const vec3 BETA_R = vec3(5.8e-6, 13.5e-6, 33.1e-6);
  const float BETA_M = 5.0e-6;
  const float H_R = 8000.0;
  const float H_M = 1200.0;
  const float SUN_I = 9.0;
  // sun-lit surfaces: radiance = albedo * SURF
  const float SURF = 1.9;

  // relative air mass towards the sun for a zenith cosine
  float airMass(float mu) {
    float m = max(mu, 0.0);
    return 1.0 / (m + 0.025 * exp(-11.0 * m));
  }

  float cloudAt(vec3 earthDir, float footprint) {
    float c = textureCube(uClouds, earthDir).r;
    vec3 p = earthDir * 6371.0;
    float w1 = smoothstep(2.0, 6.0, 40.0 / footprint);
    float w2 = smoothstep(2.0, 6.0, 9.0 / footprint);
    float n = (vnoise(p / 40.0 + 3.0) - 0.5) * w1 + (vnoise(p / 9.0 + 9.0) - 0.5) * 0.6 * w2;
    return smoothstep(0.18, 0.62, c + n * 0.45 * (0.35 + c));
  }

  void main() {
    vec3 dir = normalize(vDir);
    float mu = dot(dir, uCamUp);
    float b = uCamR * mu;

    // ---- ground: t = c / (-b + sqrt(b^2 - c)) keeps full precision near the surface
    float disc = b * b - uC;
    bool ground = mu < 0.0 && disc >= 0.0;
    float tGround = ground ? uC / (-b + sqrt(disc)) : 1.0e12;

    // ---- the slice of air this ray passes through (shell top at 100 km)
    float discA = b * b - uCAtm;
    float t0 = 0.0;
    float t1 = 0.0;
    if (uCAtm < 0.0) {
      t1 = -b + sqrt(max(discA, 0.0));
    } else if (discA > 0.0 && b < 0.0) {
      float sq = sqrt(discA);
      t0 = -b - sq;
      t1 = -b + sq;
    }
    if (ground) t1 = min(t1, tGround);

    vec3 sumR = vec3(0.0);
    vec3 sumM = vec3(0.0);
    float odR = 0.0;
    float odM = 0.0;
    if (t1 > t0) {
      const int N = SKY_SAMPLES;
      float span = t1 - t0;
      // inside the air most of the light comes from close by: sample densely near the camera
      float inside = uCAtm < 0.0 ? 1.0 : 0.0;
      for (int i = 0; i < N; i++) {
        float u0 = float(i) / float(N);
        float u1 = float(i + 1) / float(N);
        float a0 = mix(u0, u0 * u0, inside);
        float a1 = mix(u1, u1 * u1, inside);
        float ds = (a1 - a0) * span;
        float s = t0 + 0.5 * (a0 + a1) * span;
        float rr = sqrt(uCamR * uCamR + s * s + 2.0 * uCamR * s * mu);
        float alt = max(0.0, uCamAlt + s * (s + 2.0 * uCamR * mu) / (rr + uCamR));
        float eR = exp(-alt / H_R);
        float eM = exp(-alt / H_M);
        float dR = eR * ds;
        float dM = eM * ds;
        odR += dR;
        odM += dM;
        vec3 up = (uCamUp * uCamR + dir * s) / rr;
        float muS = dot(up, uSun);
        // the higher the sample, the further the sun can dip below its horizon
        float dip = sqrt(2.0 * alt / 6371000.0);
        float lit = smoothstep(-dip - 0.06, -dip + 0.04, muS);
        float am = airMass(muS + dip);
        // light scattered more than once fills the blue back in: soften the sun's own dimming
        vec3 T = exp(-BETA_R * (odR + 0.4 * H_R * eR * am) - BETA_M * 1.1 * (odM + 0.6 * H_M * eM * am));
        sumR += dR * T * lit;
        sumM += dM * T * lit;
      }
    }
    float cosT = dot(dir, uSun);
    float phaseR = 0.0596831 * (1.0 + cosT * cosT);
    float g = 0.78;
    float phaseM = 0.1193662 * ((1.0 - g * g) * (1.0 + cosT * cosT)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * cosT, 1.5));
    vec3 inscatter = SUN_I * (sumR * BETA_R * phaseR + sumM * BETA_M * phaseM);
    vec3 Tv = exp(-BETA_R * odR - BETA_M * 1.1 * odM);

    vec3 col = vec3(0.0);
    float depth = 1.0;

    // ---- cloud deck (a thin shell): where does the ray cross it?
    float discC = b * b - uCCloud;
    float tCloud = -1.0;
    if (discC > 0.0) {
      float sq = sqrt(discC);
      tCloud = uCCloud > 0.0 ? -b - sq : -b + sq;
    }

    if (ground) {
      vec3 n = normalize(uCamUp * uCamR + dir * tGround);
      vec3 ed = uToEarth * n;
      vec4 base = textureCube(uSurface, ed);
      float fp = max(0.002, tGround * uPixel / 1000.0); // pixel footprint in km
      vec3 pk = ed * 6371.0;
      float w1 = smoothstep(2.0, 6.0, 60.0 / fp);
      float w2 = smoothstep(2.0, 6.0, 14.0 / fp);
      float w3 = smoothstep(2.0, 6.0, 3.0 / fp);
      float w4 = smoothstep(2.0, 6.0, 0.6 / fp);
      float n1 = vnoise(pk / 60.0);
      float n2 = vnoise(pk / 14.0 + 7.0);
      float n3 = vnoise(pk / 3.0 + 13.0);
      float n4 = vnoise(pk / 0.6 + 21.0);
      float h = base.a + (n1 - 0.5) * 0.05 * w1 + (n2 - 0.5) * 0.022 * w2 + (n3 - 0.5) * 0.008 * w3;

      // launch site: exact local coordinates (metres east / south of the pad)
      vec3 rel = dir * tGround - uPadPos;
      float e = dot(rel, uPadEast);
      float s = dot(rel, uPadSouth);
      float dPad = length(vec2(e, s));
      float siteW = 1.0 - smoothstep(25000.0, 80000.0, dPad);
      float coastE = 2600.0 + 520.0 * sin(s / 2300.0) + 240.0 * sin(s / 640.0 + 1.3) + (n3 - 0.5) * 300.0;
      float hLocal = 0.5 - clamp((e - coastE) / 60000.0, -0.2, 0.2);
      h = mix(h, hLocal, siteW);

      float aa = clamp(fp * 0.0006, 0.0006, 0.02);
      float land = smoothstep(0.5 - aa, 0.5 + aa, h);

      // land: baked biome colour, broken up by detail
      vec3 landCol = base.rgb * (0.72 + 0.30 * n2 * w2 + 0.22 * n3 * w3 + 0.2 * n4 * w4 + 0.14 * (1.0 - w2));
      float near = 1.0 - smoothstep(4000.0, 30000.0, tGround);
      if (near > 0.0) {
        vec2 gp = vec2(e, s);
        float g1 = vnoise(vec3(gp / 220.0, 1.0));
        float g2 = vnoise(vec3(gp / 31.0, 5.0));
        float g3 = vnoise(vec3(gp / 4.0, 9.0)) * (1.0 - smoothstep(60.0, 400.0, tGround));
        vec3 scrub = mix(vec3(0.09, 0.15, 0.05), vec3(0.24, 0.23, 0.12), smoothstep(0.35, 0.7, g1 + g2 * 0.4));
        scrub *= 0.82 + 0.3 * g2 + 0.25 * g3;
        landCol = mix(landCol, scrub, near * siteW);
      }
      // beaches
      landCol = mix(landCol, vec3(0.56, 0.51, 0.37), (1.0 - smoothstep(0.0, 0.0022 + aa, h - 0.5)) * 0.85);

      // sea: darker with depth, a bright glint under the sun
      float deep = clamp((0.5 - h) * 9.0, 0.0, 1.0);
      vec3 seaCol = mix(vec3(0.02, 0.15, 0.20), vec3(0.006, 0.028, 0.09), pow(deep, 0.6));
      seaCol = mix(seaCol, base.rgb * 1.3 + vec3(0.002, 0.008, 0.02), uNasa * (1.0 - siteW));
      vec3 hv = normalize(uSun - dir);
      float rough = 0.012 + 0.03 * n4 * w4;
      float spec = pow(max(dot(n, hv), 0.0), 1.0 / rough) * 1.6;
      float fres = pow(1.0 - max(dot(n, -dir), 0.0), 5.0);

      float ndl = max(dot(n, uSun), 0.0);
      float day = smoothstep(-0.08, 0.12, dot(n, uSun));
      vec3 sunT = exp(-(BETA_R * H_R + BETA_M * H_M) * airMass(ndl));
      vec3 albedo = mix(seaCol, landCol, land);
      vec3 lit = albedo * (ndl * sunT * SURF + vec3(0.14, 0.2, 0.3) * day);
      lit += (1.0 - land) * (spec * sunT * 2.2 + fres * vec3(0.2, 0.32, 0.5) * day * 0.3);
      // city lights on the night side
      float lonE = atan(ed.y, ed.x) + 3.14159265;
      if (day < 0.98 && uNasa > 0.5) {
        // real city lights: NASA Black Marble, baked into the green channel of the cloud cube
        float nl = textureCube(uClouds, ed).g;
        lit += (1.0 - day) * nl * vec3(1.0, 0.8, 0.5) * 1.5 * uCity * (1.0 - siteW);
      }
      if (day < 0.98 && land > 0.01) {
        float city = step(0.83, vnoise(pk / 26.0 + 50.0)) * smoothstep(0.55, 0.9, vnoise(pk / 5.0 + 60.0)) * w2 * (1.0 - uNasa);
        // the restart signal: the grid comes back region by region (a sweep in longitude)
        float on = uCity * smoothstep(uCitySweep - 0.06, uCitySweep - 0.12, lonE);
        lit += land * (1.0 - day) * city * vec3(1.0, 0.72, 0.36) * 0.5 * on;
        // from far away cities blur into glowing regions
        float region = smoothstep(0.5, 0.8, vnoise(pk / 220.0 + 50.0)) * smoothstep(0.35, 0.7, vnoise(pk / 60.0 + 4.0)) * (1.0 - uNasa);
        lit += land * (1.0 - day) * region * (1.0 - w2) * vec3(1.0, 0.7, 0.32) * 0.35 * on;
        // the storm: scattered fires instead of cities
        if (uStorm > 0.0) {
          float fire = step(0.78, vnoise(pk / 45.0 + 7.0)) * smoothstep(0.5, 0.85, vnoise(pk / 6.0 + 3.0)) * w1;
          fire += step(0.93, vnoise(pk / 18.0 + 21.0)) * 0.5 * w1;
          fire *= 0.65 + 0.35 * sin(uTime * 2.7 + pk.x * 0.01);
          lit += land * (1.0 - day) * fire * vec3(1.0, 0.3, 0.05) * 2.2 * uStorm * (1.0 - on);
        }
      }
      if (uStorm > 0.0) {
        // muted, hazy day side (smoke) and aurora ovals around the poles at night
        float grey = dot(lit, vec3(0.3, 0.55, 0.15));
        lit = mix(lit, vec3(grey) * vec3(1.0, 0.96, 0.9) * 0.85, 0.62 * uStorm);
        float smoke = smoothstep(0.55, 0.85, vnoise(pk / 300.0 + 11.0)) * land;
        lit = mix(lit, vec3(0.32, 0.3, 0.28) * day * 0.6, smoke * 0.35 * uStorm);
        float alatE = abs(asin(clamp(ed.z, -1.0, 1.0))) * 57.2958;
        // this storm pushed the auroral ovals far toward the equator
        float oval = exp(-pow((alatE - 62.0) / 9.0, 2.0)) + 0.6 * exp(-pow((alatE - 38.0) / 10.0, 2.0));
        oval *= 0.5 + 0.5 * vnoise(vec3(lonE * 9.0, alatE * 0.4, uTime * 0.15));
        lit += (1.0 - day) * oval * vec3(0.12, 1.0, 0.42) * 0.55 * uStorm;
      }

      // clouds seen from above
      if (uCCloud > 0.0 && tCloud > 0.0) {
        vec3 nc = normalize(uCamUp * uCamR + dir * tCloud);
        float ca = cloudAt(uToEarth * nc, fp);
        float cl = max(dot(nc, uSun), 0.0);
        vec3 cloudCol = vec3(0.62, 0.64, 0.67) * (cl * sunT * SURF + vec3(0.2, 0.26, 0.34) * day);
        lit = mix(lit * (1.0 - 0.35 * ca), cloudCol, ca * 0.9);
      }
      // at the limb the ground is seen through a very long path of air: without this the
      // surviving light is pure red and draws a pink line along the horizon
      vec3 Tg = mix(Tv, vec3(dot(Tv, vec3(0.3333))), 0.65);
      col = lit * Tg + inscatter;
      float w = tGround * dot(dir, uCamFwd);
      depth = clamp(log2(max(1.0e-6, 1.0 + w)) * uLogFC * 0.5, 0.0, 0.9999999);
    } else {
      // ---- space: stars, sun
      vec3 sd = uToInertial * dir;
      vec3 gcell = sd * 190.0;
      vec3 id = floor(gcell);
      float hh = hash3(id);
      float star = step(0.9935, hh) * smoothstep(0.38, 0.0, length(fract(gcell) - 0.5)) * (0.35 + 0.65 * fract(hh * 173.3));
      float skyLum = dot(inscatter, vec3(0.3, 0.5, 0.2));
      // by day the eye (and camera) only picks out stars well above the air
      float sunUp = smoothstep(-0.1, 0.1, dot(uCamUp, uSun));
      float starVis = (1.0 - smoothstep(0.0, 0.05, skyLum)) * mix(1.0, smoothstep(45000.0, 120000.0, uCamAlt), sunUp);
      col = vec3(star) * mix(vec3(1.0, 0.9, 0.8), vec3(0.8, 0.9, 1.0), fract(hh * 51.7)) * 1.6 * starVis;
      float sdot = max(cosT, 0.0);
      col += (smoothstep(0.99996, 0.99999, sdot) * 60.0 + pow(sdot, 2500.0) * 6.0 + pow(sdot, 90.0) * 0.12) * vec3(1.0, 0.95, 0.86);
      col = col * Tv + inscatter;
      // clouds seen from below
      if (uCCloud < 0.0 && tCloud > 0.0) {
        vec3 nc = normalize(uCamUp * uCamR + dir * tCloud);
        float fpc = max(0.002, tCloud * uPixel / 1000.0);
        float ca = cloudAt(uToEarth * nc, fpc) * (1.0 - smoothstep(60000.0, 220000.0, tCloud));
        float cl = max(dot(nc, uSun), 0.0);
        vec3 cloudCol = vec3(0.9, 0.92, 0.95) * (0.42 + 0.6 * cl);
        float haze = exp(-tCloud / 90000.0);
        col = mix(col, mix(inscatter + vec3(0.4, 0.44, 0.5) * (0.3 + cl), cloudCol, haze), ca * 0.85);
      }
    }
    gl_FragColor = vec4(col, 1.0);
    gl_FragDepth = depth;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const POLAR_FRAG = /* glsl */ `
  uniform samplerCube uSurface;
  uniform samplerCube uClouds;
  varying vec2 vUv;
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) {
      gl_FragColor = vec4(0.0);
      return;
    }
    // looking at the southern half from below the south pole (east runs clockwise on the map)
    vec3 d = vec3(p.x, p.y, -sqrt(1.0 - r2));
    vec4 base = textureCube(uSurface, d);
    float land = smoothstep(0.495, 0.505, base.a);
    float deep = clamp((0.5 - base.a) * 9.0, 0.0, 1.0);
    vec3 sea = mix(vec3(0.05, 0.26, 0.36), vec3(0.02, 0.07, 0.2), pow(deep, 0.6));
    vec3 col = mix(sea, base.rgb * 1.9, land);
    float c = smoothstep(0.2, 0.7, textureCube(uClouds, d).r);
    col = mix(col, vec3(0.92), c * 0.3);
    // soft shading towards the limb
    col *= 0.55 + 0.45 * sqrt(1.0 - r2);
    gl_FragColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
  }
`;

const POLAR_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

function bakeCube(renderer: THREE.WebGLRenderer, fragmentShader: string, size: number, uniforms: Record<string, THREE.IUniform> = {}, into?: THREE.WebGLCubeRenderTarget): THREE.WebGLCubeRenderTarget {
  const target = into ?? new THREE.WebGLCubeRenderTarget(size, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.UnsignedByteType,
    colorSpace: THREE.NoColorSpace,
  });
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(2, 2, 2),
    new THREE.ShaderMaterial({ uniforms, vertexShader: BAKE_VERT, fragmentShader, side: THREE.BackSide, depthTest: false, depthWrite: false, toneMapped: false }),
  );
  scene.add(mesh);
  const cam = new THREE.CubeCamera(0.1, 10, target);
  const prevTone = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  cam.update(renderer, scene);
  renderer.toneMapping = prevTone;
  mesh.geometry.dispose();
  (mesh.material as THREE.Material).dispose();
  return target;
}

export class EarthSky {
  readonly mesh: THREE.Mesh;
  readonly surface: THREE.WebGLCubeRenderTarget;
  readonly clouds: THREE.WebGLCubeRenderTarget;
  private uniforms: Record<string, THREE.IUniform>;
  /** Ending shot: light the Earth from this direction instead of the real sun (local frame). */
  sunOverride: THREE.Vector3 | null = null;

  /** Story look: 0 = normal Earth, 1 = the storm (muted, dark night side, fires, polar aurora). */
  setStorm(k: number): void {
    this.uniforms.uStorm.value = k;
  }

  /** City lights: k = overall 0..1, sweep = longitude (0..2 pi) up to which the grid is back. */
  setCity(k: number, sweep = 10): void {
    this.uniforms.uCity.value = k;
    this.uniforms.uCitySweep.value = sweep;
  }

  /** True once the NASA Blue Marble / Black Marble pictures are on the planet. */
  nasa = false;
  private polar: HTMLCanvasElement | null = null;

  /** Brightness of the sky around the camera, 0 (space / night) .. 1 (day at the ground). */
  skyBrightness = 1;

  constructor(renderer: THREE.WebGLRenderer) {
    this.surface = bakeCube(renderer, BAKE_SURFACE, 1024);
    this.clouds = bakeCube(renderer, BAKE_CLOUDS, 512);
    this.uniforms = {
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamR: { value: CONFIG.flight.earth.radius },
      uCamAlt: { value: 10 },
      uC: { value: 1 },
      uCAtm: { value: -1 },
      uCCloud: { value: -1 },
      uCloudAlt: { value: 5500 },
      uSun: { value: new THREE.Vector3(0, 1, 0) },
      uToEarth: { value: new THREE.Matrix3() },
      uToInertial: { value: new THREE.Matrix3() },
      uPadPos: { value: new THREE.Vector3() },
      uPadEast: { value: new THREE.Vector3(1, 0, 0) },
      uPadSouth: { value: new THREE.Vector3(0, 0, 1) },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uLogFC: { value: 1 },
      uPixel: { value: 0.001 },
      uTime: { value: 0 },
      uCity: { value: 1 },
      uCitySweep: { value: 10 },
      uStorm: { value: 0 },
      uSurface: { value: this.surface.texture },
      uClouds: { value: this.clouds.texture },
      uNasa: { value: 0 },
    };
    // NASA Blue Marble (day) + Black Marble (night), 2K: re-bake the cubes when they arrive.
    // Until then (or offline) the procedural planet above is shown.
    const loader = new THREE.TextureLoader();
    Promise.all([loader.loadAsync('./nasa/earth_day_2k.jpg'), loader.loadAsync('./nasa/earth_night_2k.jpg')])
      .then(([day, night]) => {
        for (const t of [day, night]) {
          t.colorSpace = THREE.NoColorSpace;
          t.wrapS = THREE.RepeatWrapping;
          t.generateMipmaps = false;
          t.minFilter = THREE.LinearFilter;
        }
        bakeCube(renderer, BAKE_SURFACE_NASA, 1024, { uDay: { value: day } }, this.surface);
        bakeCube(renderer, BAKE_CLOUDS_NASA, 512, { uNight: { value: night } }, this.clouds);
        day.dispose();
        night.dispose();
        this.uniforms.uNasa.value = 1;
        this.nasa = true;
        if (this.polar) this.drawPolar(renderer, this.polar);
      })
      .catch((err) => console.warn('NASA Earth pictures not loaded: showing the procedural Earth', err));
    this.mesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 2),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        defines: { SKY_SAMPLES: 6 },
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        side: THREE.BackSide,
        // always drawn, and it writes the ground's depth itself (gl_FragDepth)
        depthTest: true,
        depthFunc: THREE.AlwaysDepth,
        depthWrite: true,
        fog: false,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
    this.mesh.name = 'earth-sky';
  }

  /** Air samples per pixel: the main cost of the sky on weak GPUs. */
  setQuality(q: 'low' | 'medium' | 'high'): void {
    const mat = this.mesh.material as THREE.ShaderMaterial;
    const n = q === 'low' ? 5 : q === 'medium' ? 6 : 10;
    if (mat.defines!.SKY_SAMPLES !== n) {
      mat.defines!.SKY_SAMPLES = n;
      mat.needsUpdate = true;
    }
  }

  /**
   * @param cam flight camera (its position is relative to the rocket)
   * @param frame local frame of this frame
   */
  update(cam: THREE.PerspectiveCamera, frame: LocalFrame, time: number, viewportHeight: number): void {
    const u = this.uniforms;
    const Rv = CONFIG.flight.earth.radius - GROUND_DROP;
    // camera relative to Earth's centre, in doubles
    const cx = cam.position.x;
    const cy = frame.r + cam.position.y;
    const cz = cam.position.z;
    const camR = Math.hypot(cx, cy, cz);
    const alt = Math.max(0.3, camR - Rv);
    const r = Rv + alt;
    (u.uCamUp.value as THREE.Vector3).set(cx / camR, cy / camR, cz / camR);
    u.uCamR.value = r;
    u.uCamAlt.value = alt;
    u.uC.value = alt * (2 * Rv + alt);
    const top = 100_000;
    u.uCAtm.value = (alt - top) * (r + Rv + top);
    const cloud = u.uCloudAlt.value as number;
    u.uCCloud.value = (alt - cloud) * (r + Rv + cloud);
    (u.uSun.value as THREE.Vector3).copy(this.sunOverride ?? frame.sun);
    (u.uToEarth.value as THREE.Matrix3).copy(frame.toEarth);
    (u.uToInertial.value as THREE.Matrix3).copy(frame.toInertial);
    // the visible ground under the pad: straight below the deck
    const pa = frame.padAngle;
    (u.uPadPos.value as THREE.Vector3).set(
      frame.padPos.x - cam.position.x - Math.sin(pa) * GROUND_DROP,
      frame.padPos.y - cam.position.y - Math.cos(pa) * GROUND_DROP,
      frame.padPos.z - cam.position.z,
    );
    (u.uPadEast.value as THREE.Vector3).set(Math.cos(pa), -Math.sin(pa), 0);
    cam.getWorldDirection(u.uCamFwd.value as THREE.Vector3);
    u.uLogFC.value = 2.0 / (Math.log(cam.far + 1.0) / Math.LN2);
    u.uPixel.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / Math.max(1, viewportHeight);
    u.uTime.value = time;

    // how bright is the sky here? (drives lights, stars-in-HUD, sound)
    const density = Math.exp(-alt / 9000);
    const sunUp = THREE.MathUtils.smoothstep(frame.sun.y, -0.12, 0.2);
    this.skyBrightness = density * sunUp;
  }

  /**
   * A flat picture of the Earth for the map view: the planet seen from far
   * below the south pole, so that east (the launch direction) runs clockwise.
   * Picture axes: right = towards the launch pad, up = east at the pad.
   */
  polarImage(renderer: THREE.WebGLRenderer, size = 768): HTMLCanvasElement {
    const canvas = (this.polar = document.createElement('canvas'));
    canvas.width = canvas.height = size;
    this.drawPolar(renderer, canvas);
    return canvas;
  }

  private drawPolar(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement): void {
    const size = canvas.width;
    const target = new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, colorSpace: THREE.NoColorSpace, depthBuffer: false });
    const scene = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({
      uniforms: { uSurface: { value: this.surface.texture }, uClouds: { value: this.clouds.texture } },
      vertexShader: POLAR_VERT, fragmentShader: POLAR_FRAG, depthTest: false, depthWrite: false, toneMapped: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    scene.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget();
    const prevTone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(target);
    renderer.render(scene, cam);
    const px = new Uint8Array(size * size * 4);
    renderer.readRenderTargetPixels(target, 0, 0, size, size, px);
    renderer.setRenderTarget(prev);
    renderer.toneMapping = prevTone;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    // WebGL rows run bottom-up
    for (let y = 0; y < size; y++) img.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    ctx.putImageData(img, 0, 0);
    target.dispose();
    quad.geometry.dispose();
    mat.dispose();
  }

  dispose(): void {
    this.surface.dispose();
    this.clouds.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
