/* ===================================================================
   Grandmaster Salon 3D — Pure-JS Software 3D Chess Diorama Engine
   Renders a true interactive 3D sculpted chessboard & Staunton pieces
   on EVERY page of Chess Coach (tailored composition, lighting & motion
   per page). Zero external libraries, 100% offline, drag-to-orbit camera.
   Mounts via MutationObserver so app.js needs zero edits.
   =================================================================== */
(function () {
  "use strict";

  const PAL = {
    bg: "#0e0b08",
    ivory: [236, 224, 198],
    obsidian: [44, 38, 34],
    gold: [216, 170, 82],
    goldBright: [248, 218, 146],
    bronze: [138, 102, 54],
    sqLight: [56, 45, 34],
    sqDark: [25, 20, 16],
    ghost: [132, 168, 214],
    ghostDark: [46, 62, 86],
    bridge: [242, 204, 118],
    emerald: [108, 184, 120],
    rose: [224, 108, 117],
  };

  // --- Vector math helpers ---
  function vSub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function vCross(a, b) {
    return [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
  }
  function vDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function vNorm(a) {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  }

  // Lighting vectors (normalized)
  const KEY_LIGHT = vNorm([0.55, 0.72, 0.42]);
  const RIM_LIGHT = vNorm([-0.68, 0.34, -0.65]);
  const VIEW_DIR = [0, 0, 1];
  const KEY_HALF = vNorm([KEY_LIGHT[0], KEY_LIGHT[1], KEY_LIGHT[2] + 1]);

  // --- Procedural 3D Mesh Builders ---
  // Lathe profile: array of [radius, y] pairs from bottom to top
  function buildLathe(profile, segs, rgb, spec, alpha) {
    const faces = [];
    for (let i = 0; i < profile.length - 1; i++) {
      const [r0, y0] = profile[i];
      const [r1, y1] = profile[i + 1];
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const p0 = [r0 * c0, y0, r0 * s0];
        const p1 = [r0 * c1, y0, r0 * s1];
        const p2 = [r1 * c1, y1, r1 * s1];
        const p3 = [r1 * c0, y1, r1 * s0];
        faces.push({ pts: [p0, p1, p2, p3], rgb, spec: spec || 0.45, alpha: alpha || 1 });
      }
    }
    return faces;
  }

  function buildBox(cx, cy, cz, w, h, d, rgb, spec, alpha) {
    const hx = w / 2, hy = h / 2, hz = d / 2;
    const v = [
      [cx - hx, cy - hy, cz + hz],
      [cx + hx, cy - hy, cz + hz],
      [cx + hx, cy + hy, cz + hz],
      [cx - hx, cy + hy, cz + hz],
      [cx - hx, cy - hy, cz - hz],
      [cx + hx, cy - hy, cz - hz],
      [cx + hx, cy + hy, cz - hz],
      [cx - hx, cy + hy, cz - hz],
    ];
    const quads = [
      [0, 1, 2, 3], // front
      [5, 4, 7, 6], // back
      [4, 0, 3, 7], // left
      [1, 5, 6, 2], // right
      [3, 2, 6, 7], // top
      [4, 5, 1, 0], // bottom
    ];
    return quads.map((q) => ({
      pts: [v[q[0]], v[q[1]], v[q[2]], v[q[3]]],
      rgb,
      spec: spec || 0.35,
      alpha: alpha || 1,
    }));
  }

  function transformMesh(faces, tx, ty, tz, scale, rotY) {
    const cs = Math.cos(rotY || 0), sn = Math.sin(rotY || 0);
    const sc = scale || 1;
    return faces.map((f) => ({
      pts: f.pts.map(([x, y, z]) => {
        const sx = x * sc, sy = y * sc, sz = z * sc;
        return [sx * cs - sz * sn + tx, sy + ty, sx * sn + sz * cs + tz];
      }),
      rgb: f.rgb,
      spec: f.spec,
      alpha: f.alpha,
    }));
  }

  // Staunton-inspired profiles
  const PROFILES = {
    pawn: [
      [0.36, 0], [0.38, 0.08], [0.28, 0.16], [0.16, 0.32],
      [0.12, 0.56], [0.22, 0.62], [0.13, 0.68], [0.20, 0.78],
      [0.19, 0.90], [0.09, 0.98], [0.01, 1.0],
    ],
    rook: [
      [0.38, 0], [0.40, 0.09], [0.30, 0.18], [0.22, 0.36],
      [0.20, 0.72], [0.31, 0.80], [0.31, 0.96], [0.24, 0.96],
      [0.24, 0.88], [0.01, 0.88],
    ],
    bishop: [
      [0.37, 0], [0.39, 0.08], [0.29, 0.17], [0.16, 0.38],
      [0.13, 0.68], [0.25, 0.74], [0.14, 0.80], [0.22, 0.94],
      [0.18, 1.12], [0.07, 1.24], [0.08, 1.30], [0.01, 1.33],
    ],
    queen: [
      [0.41, 0], [0.43, 0.10], [0.32, 0.20], [0.19, 0.44],
      [0.15, 0.78], [0.28, 0.86], [0.18, 0.94], [0.27, 1.12],
      [0.32, 1.28], [0.22, 1.32], [0.09, 1.38], [0.01, 1.44],
    ],
    king: [
      [0.43, 0], [0.45, 0.11], [0.33, 0.22], [0.20, 0.48],
      [0.16, 0.88], [0.30, 0.96], [0.19, 1.04], [0.28, 1.22],
      [0.30, 1.36], [0.16, 1.44], [0.01, 1.46],
    ],
  };

  function makePiece(type, rgb, tx, ty, tz, scale, rotY, alpha) {
    const out = [];
    const spec = rgb === PAL.gold || rgb === PAL.goldBright ? 0.75 : (rgb === PAL.obsidian ? 0.55 : 0.4);

    if (type === "knight") {
      // Sculpted pedestal base + faceted 3D horse head/neck/snout/ears
      out.push(...buildLathe([[0.38, 0], [0.40, 0.09], [0.30, 0.18], [0.22, 0.28], [0.01, 0.28]], 12, rgb, spec, alpha));
      out.push(...buildBox(0, 0.50, -0.04, 0.28, 0.48, 0.34, rgb, spec, alpha)); // lower neck
      out.push(...buildBox(0, 0.82, 0.02, 0.26, 0.36, 0.34, rgb, spec, alpha));  // upper neck
      out.push(...buildBox(0, 0.98, 0.20, 0.22, 0.20, 0.34, rgb, spec, alpha));  // snout
      out.push(...buildBox(-0.08, 1.15, -0.02, 0.07, 0.18, 0.10, rgb, spec, alpha)); // ear L
      out.push(...buildBox(0.08, 1.15, -0.02, 0.07, 0.18, 0.10, rgb, spec, alpha));  // ear R
      out.push(...buildBox(0, 0.82, -0.19, 0.09, 0.54, 0.10, PAL.bronze, 0.6, alpha)); // mane crest
      return transformMesh(out, tx, ty, tz, scale, rotY);
    }

    const prof = PROFILES[type] || PROFILES.pawn;
    const segs = 12;
    out.push(...buildLathe(prof, segs, rgb, spec, alpha));

    if (type === "rook") {
      // 4 crenellated battlements
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        out.push(...buildBox(Math.cos(a) * 0.23, 1.03, Math.sin(a) * 0.23, 0.14, 0.14, 0.14, rgb, spec, alpha));
      }
    } else if (type === "queen") {
      // 6 gilded coronet points
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        out.push(...buildBox(Math.cos(a) * 0.26, 1.36, Math.sin(a) * 0.26, 0.07, 0.12, 0.07, PAL.goldBright, 0.85, alpha));
      }
    } else if (type === "king") {
      // Maltese cross finial
      out.push(...buildBox(0, 1.62, 0, 0.08, 0.30, 0.08, PAL.goldBright, 0.85, alpha));
      out.push(...buildBox(0, 1.66, 0, 0.24, 0.08, 0.08, PAL.goldBright, 0.85, alpha));
    }

    return transformMesh(out, tx, ty, tz, scale, rotY);
  }

  function makeBoardPlinth(tiles, tileSize) {
    const out = [];
    const half = (tiles * tileSize) / 2;
    const frameW = tiles * tileSize + 0.36;
    // Outer brass trim + dark plinth slab
    out.push(...buildBox(0, -0.11, 0, frameW, 0.16, frameW, PAL.bronze, 0.65, 1));
    out.push(...buildBox(0, -0.22, 0, frameW + 0.16, 0.08, frameW + 0.16, PAL.obsidian, 0.35, 1));
    for (let r = 0; r < tiles; r++) {
      for (let c = 0; c < tiles; c++) {
        const x = (c + 0.5) * tileSize - half;
        const z = (r + 0.5) * tileSize - half;
        const isLight = (r + c) % 2 === 0;
        const col = isLight ? PAL.sqLight : PAL.sqDark;
        out.push(...buildBox(x, -0.015, z, tileSize * 0.99, 0.03, tileSize * 0.99, col, isLight ? 0.3 : 0.45, 1));
      }
    }
    return out;
  }

  // --- Per-page tailored 3D Scenes ---
  const SCENES = {
    overview: {
      title: "Grandmaster Salon",
      sub: "Drag to orbit • Sculpted 3D stage",
      speed: 0.26,
      pitch: 0.48,
      zoom: 5.4,
      rings: [{ r: 2.35, y: 0.02, col: "rgba(216,170,82,0.36)", tilt: 0 }],
      accent: "rgba(216,170,82,0.22)",
      build: () => [
        ...makeBoardPlinth(4, 0.85),
        ...makePiece("king", PAL.ivory, -0.45, 0, -0.42, 0.92, 0.2),
        ...makePiece("queen", PAL.gold, 0.45, 0, -0.42, 0.88, -0.3),
        ...makePiece("rook", PAL.obsidian, -0.52, 0, 0.52, 0.84, 0),
        ...makePiece("knight", PAL.ivory, 0.50, 0, 0.50, 0.88, -0.7),
      ],
    },
    rapid: {
      title: "Rapid Precision",
      sub: "Calm classical structure • 3D study",
      speed: 0.16,
      pitch: 0.44,
      zoom: 5.0,
      rings: [
        { r: 2.0, y: 0.06, col: "rgba(216,170,82,0.42)", tilt: 0 },
        { r: 1.55, y: 0.55, col: "rgba(248,218,146,0.22)", tilt: 0.18 },
      ],
      accent: "rgba(216,170,82,0.18)",
      build: () => [
        ...makeBoardPlinth(2, 1.15),
        ...makePiece("rook", PAL.ivory, -0.62, 0, 0, 1.05, 0.4),
        ...makePiece("bishop", PAL.gold, 0.62, 0, 0, 1.02, -0.4),
      ],
    },
    blitz: {
      title: "Blitz Tempo",
      sub: "Kinetic knight orbit • 3D stage",
      speed: 0.52,
      pitch: 0.40,
      zoom: 4.8,
      rings: [
        { r: 1.9, y: 0.04, col: "rgba(248,218,146,0.5)", tilt: 0.25 },
        { r: 1.6, y: 0.72, col: "rgba(224,108,117,0.38)", tilt: -0.35 },
      ],
      accent: "rgba(224,108,117,0.16)",
      build: () => [
        ...makeBoardPlinth(2, 1.05),
        ...makePiece("knight", PAL.goldBright, 0, 0.14, 0, 1.25, 0.4),
      ],
    },
    bullet: {
      title: "Bullet Velocity",
      sub: "High-speed tactical queen • 3D stage",
      speed: 0.78,
      pitch: 0.36,
      zoom: 4.9,
      rings: [
        { r: 2.1, y: 0.2, col: "rgba(248,218,146,0.55)", tilt: 0.45 },
        { r: 1.75, y: 0.85, col: "rgba(216,170,82,0.4)", tilt: -0.45 },
      ],
      accent: "rgba(248,218,146,0.20)",
      build: () => [
        ...makeBoardPlinth(2, 0.95),
        ...makePiece("queen", PAL.gold, 0, 0.08, 0, 1.18, 0.2),
      ],
    },
    endgames: {
      title: "Lucena Bridge 3D",
      sub: "4th-rank shielding geometry • Drag to orbit",
      speed: 0.22,
      pitch: 0.46,
      zoom: 5.5,
      rings: [{ r: 2.4, y: 0.03, col: "rgba(242,204,118,0.34)", tilt: 0 }],
      accent: "rgba(242,204,118,0.20)",
      build: () => [
        ...makeBoardPlinth(4, 0.82),
        ...makePiece("king", PAL.ivory, 0.38, 0, -0.58, 0.94, 0),
        ...makePiece("pawn", PAL.ivory, 0.38, 0, 0.18, 0.92, 0),
        ...makePiece("rook", PAL.gold, -0.78, 0, 0.22, 0.92, 0),
        // Glowing 4th-rank Lucena bridge beam
        ...buildBox(0, 0.06, 0.40, 3.1, 0.08, 0.18, PAL.bridge, 0.9, 0.72),
      ],
    },
    theater: {
      title: "Game Theater",
      sub: "Spotlight study stage • Drag to orbit",
      speed: 0.2,
      pitch: 0.38,
      zoom: 4.8,
      rings: [{ r: 1.95, y: 0.02, col: "rgba(248,218,146,0.45)", tilt: 0 }],
      accent: "rgba(248,218,146,0.26)",
      build: () => [
        ...makeBoardPlinth(2, 1.05),
        ...makePiece("king", PAL.goldBright, 0, 0, 0, 1.18, 0.35),
      ],
    },
    playbook: {
      title: "Coach's Playbook",
      sub: "Strategic compass • 3D stage",
      speed: 0.24,
      pitch: 0.45,
      zoom: 5.0,
      rings: [
        { r: 2.1, y: 0.05, col: "rgba(216,170,82,0.5)", tilt: 0 },
        { r: 1.7, y: 0.05, col: "rgba(236,224,198,0.22)", tilt: 0 },
      ],
      accent: "rgba(216,170,82,0.18)",
      build: () => [
        ...makeBoardPlinth(2, 1.0),
        ...makePiece("bishop", PAL.ivory, -0.46, 0, 0, 1.04, 0.2),
        ...makePiece("pawn", PAL.gold, 0.56, 0, 0.25, 0.96, 0),
      ],
    },
    openings: {
      title: "Opening Repertoire",
      sub: "Center control triad • 3D stage",
      speed: 0.25,
      pitch: 0.46,
      zoom: 5.3,
      rings: [{ r: 2.2, y: 0.02, col: "rgba(216,170,82,0.34)", tilt: 0 }],
      accent: "rgba(216,170,82,0.16)",
      build: () => [
        ...makeBoardPlinth(3, 0.92),
        ...makePiece("pawn", PAL.gold, 0, 0, 0.36, 0.96, 0),
        ...makePiece("knight", PAL.ivory, -0.68, 0, -0.36, 0.96, 0.4),
        ...makePiece("bishop", PAL.ivory, 0.68, 0, -0.36, 0.92, -0.4),
      ],
    },
    trainer: {
      title: "Tactics & Blunder Lab",
      sub: "Orbital pattern focus • 3D stage",
      speed: 0.32,
      pitch: 0.42,
      zoom: 5.0,
      rings: [
        { r: 1.85, y: 0.65, col: "rgba(248,218,146,0.46)", tilt: 0.48 },
        { r: 1.85, y: 0.65, col: "rgba(108,184,120,0.38)", tilt: -0.48 },
      ],
      accent: "rgba(108,184,120,0.16)",
      build: () => [
        ...makeBoardPlinth(2, 1.0),
        ...makePiece("queen", PAL.ivory, 0, 0, 0, 1.12, 0),
      ],
    },
    ghost: {
      title: "Play Your Ghost",
      sub: "Echo of your past self • 3D duality",
      speed: 0.24,
      pitch: 0.44,
      zoom: 5.2,
      rings: [{ r: 2.1, y: 0.04, col: "rgba(132,168,214,0.44)", tilt: 0.14 }],
      accent: "rgba(132,168,214,0.20)",
      build: () => [
        ...makeBoardPlinth(2, 1.1),
        ...makePiece("king", PAL.ivory, -0.58, 0, 0, 0.98, 0.3),
        ...makePiece("king", PAL.ghost, 0.58, 0.10, 0, 0.98, -0.3, 0.72),
      ],
    },
    brilliance: {
      title: "Find Brilliance",
      sub: "Golden sacrifice motif • 3D stage",
      speed: 0.30,
      pitch: 0.44,
      zoom: 5.2,
      rings: [
        { r: 2.0, y: 0.05, col: "rgba(248,218,146,0.52)", tilt: 0 },
        { r: 1.55, y: 0.95, col: "rgba(248,218,146,0.35)", tilt: 0.24 },
      ],
      accent: "rgba(248,218,146,0.24)",
      build: () => [
        ...makeBoardPlinth(2, 1.08),
        ...makePiece("queen", PAL.goldBright, -0.45, 0, 0, 1.0, 0.2),
        ...makePiece("knight", PAL.ivory, 0.55, 0, 0.25, 0.95, -0.8),
      ],
    },
    dna: {
      title: "Chess DNA",
      sub: "Twin helix signature • 3D stage",
      speed: 0.30,
      pitch: 0.40,
      zoom: 5.1,
      rings: [
        { r: 1.5, y: 0.35, col: "rgba(216,170,82,0.45)", tilt: 0.42 },
        { r: 1.5, y: 0.95, col: "rgba(132,168,214,0.38)", tilt: -0.42 },
      ],
      accent: "rgba(132,168,214,0.18)",
      build: () => [
        ...makeBoardPlinth(2, 0.95),
        ...makePiece("king", PAL.gold, 0, 0, 0, 1.06, 0),
        ...buildBox(-1.1, 0.55, 0, 0.14, 0.14, 0.14, PAL.ivory, 0.7),
        ...buildBox(1.1, 0.55, 0, 0.14, 0.14, 0.14, PAL.ghost, 0.7),
        ...buildBox(0, 1.05, -1.0, 0.14, 0.14, 0.14, PAL.goldBright, 0.8),
        ...buildBox(0, 1.05, 1.0, 0.14, 0.14, 0.14, PAL.emerald, 0.7),
      ],
    },
    rivals: {
      title: "Rivals Arena",
      sub: "Face-to-face duel • 3D stage",
      speed: 0.26,
      pitch: 0.43,
      zoom: 5.2,
      rings: [{ r: 2.05, y: 0.03, col: "rgba(224,108,117,0.4)", tilt: 0 }],
      accent: "rgba(224,108,117,0.18)",
      build: () => [
        ...makeBoardPlinth(2, 1.1),
        ...makePiece("knight", PAL.ivory, -0.58, 0, 0, 1.02, Math.PI / 2),
        ...makePiece("knight", PAL.obsidian, 0.58, 0, 0, 1.02, -Math.PI / 2),
      ],
    },
    wrapped: {
      title: "Career Wrapped",
      sub: "Championship crown • 3D tribute",
      speed: 0.28,
      pitch: 0.40,
      zoom: 5.0,
      rings: [
        { r: 2.1, y: 0.12, col: "rgba(248,218,146,0.55)", tilt: 0 },
        { r: 1.75, y: 0.72, col: "rgba(216,170,82,0.4)", tilt: 0.2 },
        { r: 1.3, y: 1.25, col: "rgba(248,218,146,0.3)", tilt: -0.2 },
      ],
      accent: "rgba(248,218,146,0.24)",
      build: () => [
        ...makeBoardPlinth(2, 1.0),
        ...makePiece("king", PAL.goldBright, 0, 0, 0, 1.15, 0),
      ],
    },
  };

  function getSceneForPage(page) {
    if (SCENES[page]) return SCENES[page];
    if (page === "arena") return SCENES.rivals;
    if (page === "play") return SCENES.openings;
    if (page === "coach") return SCENES.overview;
    return SCENES.overview;
  }

  function getActivePage() {
    const active = document.querySelector("#main-nav .nav-item.active");
    return active ? (active.getAttribute("data-page") || "overview") : "overview";
  }

  // --- Runtime state ---
  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const st = {
    page: getActivePage(),
    mesh: [],
    yaw: 0.55,
    pitch: 0.46,
    velYaw: 0,
    autoOrbit: !prefersReduced,
    expanded: false,
    collapsed: (() => { try { return (window.safeStore || localStorage).getItem("cc_salon3d_collapsed") === "1"; } catch (e) { return false; } })(),
    dragging: false,
    lastX: 0,
    lastY: 0,
    lastTs: 0,
    rafId: null,
    canvas: null,
    ctx: null,
    w: 960,
    h: 124,
    motes: Array.from({ length: 28 }, () => ({
      x: (Math.random() - 0.5) * 4.8,
      y: Math.random() * 2.4,
      z: (Math.random() - 0.5) * 4.8,
      r: 0.8 + Math.random() * 1.4,
      vy: 0.14 + Math.random() * 0.25,
      p: Math.random() * Math.PI * 2,
    })),
    t: 0,
  };

  function rebuildScene(page) {
    st.page = page;
    const sc = getSceneForPage(page);
    st.mesh = sc.build();
    st.pitch = sc.pitch;
    const titleEl = document.getElementById("s3d-title");
    const subEl = document.getElementById("s3d-sub");
    if (titleEl) titleEl.textContent = sc.title;
    if (subEl) subEl.textContent = sc.sub;
  }

  function projectPt(p, cy, sy, cp, sp, zoom, cx, cyScreen, fov) {
    // Rotate around Y (yaw)
    const x1 = p[0] * cy - p[2] * sy;
    const z1 = p[0] * sy + p[2] * cy;
    const y1 = p[1] - 0.48; // center vertical mass slightly above board
    // Rotate around X (pitch)
    const y2 = y1 * cp - z1 * sp;
    const z2 = y1 * sp + z1 * cp + zoom;
    if (z2 <= 0.3) return null;
    const inv = fov / z2;
    return [cx + x1 * inv, cyScreen - y2 * inv, z2];
  }

  function drawRing3D(ctx, ring, cy, sy, cp, sp, zoom, cx, cyScreen, fov, t) {
    const segs = 48;
    const tilt = ring.tilt || 0;
    const ct = Math.cos(tilt), stt = Math.sin(tilt);
    const spin = t * 0.22;
    ctx.save();
    ctx.strokeStyle = ring.col;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2 + spin;
      const rx = Math.cos(a) * ring.r;
      const rz = Math.sin(a) * ring.r;
      const ry = ring.y + rz * stt;
      const rz2 = rz * ct;
      const pr = projectPt([rx, ry, rz2], cy, sy, cp, sp, zoom, cx, cyScreen, fov);
      if (!pr) continue;
      if (!started) { ctx.moveTo(pr[0], pr[1]); started = true; }
      else ctx.lineTo(pr[0], pr[1]);
    }
    ctx.stroke();
    ctx.restore();
  }

  function renderFrame(dt) {
    if (!st.canvas || !st.ctx) return;
    const ctx = st.ctx;
    const w = st.w, h = st.h;
    const sc = getSceneForPage(st.page);

    st.t += dt;
    if (!st.dragging) {
      if (st.autoOrbit) st.yaw += sc.speed * dt;
      st.yaw += st.velYaw * dt;
      st.velYaw *= Math.pow(0.08, dt);
    }

    // Background + warm salon spotlight
    const bg = ctx.createRadialGradient(w * 0.68, h * 0.35, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.8);
    bg.addColorStop(0, "#241b12");
    bg.addColorStop(0.55, "#14100c");
    bg.addColorStop(1, "#090705");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle colored mood glow behind 3D stage
    const cx = st.expanded ? w * 0.5 : Math.max(w * 0.68, w - 260);
    const cyScreen = h * (st.expanded ? 0.54 : 0.56);
    const glow = ctx.createRadialGradient(cx, cyScreen, 8, cx, cyScreen, Math.min(w, h) * 0.95);
    glow.addColorStop(0, sc.accent);
    glow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw);
    const cp = Math.cos(st.pitch), sp = Math.sin(st.pitch);
    const fov = Math.min(w * 0.82, h * (st.expanded ? 2.15 : 2.35));
    const zoom = sc.zoom;

    // Back-layer orbital rings
    if (sc.rings) {
      for (const ring of sc.rings) drawRing3D(ctx, ring, cy, sy, cp, sp, zoom, cx, cyScreen, fov, st.t);
    }

    // Transform & shade faces
    const drawList = [];
    for (const f of st.mesh) {
      const p0 = f.pts[0], p1 = f.pts[1], p2 = f.pts[2], p3 = f.pts[3];
      const n = vNorm(vCross(vSub(p1, p0), vSub(p2, p0)));
      const q0 = projectPt(p0, cy, sy, cp, sp, zoom, cx, cyScreen, fov);
      const q1 = projectPt(p1, cy, sy, cp, sp, zoom, cx, cyScreen, fov);
      const q2 = projectPt(p2, cy, sy, cp, sp, zoom, cx, cyScreen, fov);
      const q3 = projectPt(p3, cy, sy, cp, sp, zoom, cx, cyScreen, fov);
      if (!q0 || !q1 || !q2 || !q3) continue;

      const avgZ = (q0[2] + q1[2] + q2[2] + q3[2]) * 0.25;
      // Rotate normal into view space lightly for consistent studio lighting
      const rn = [
        n[0] * cy - n[2] * sy,
        n[1] * cp - (n[0] * sy + n[2] * cy) * sp,
        n[1] * sp + (n[0] * sy + n[2] * cy) * cp,
      ];
      // Two-sided illumination so open lathe tops/edges never turn black
      const key = Math.max(0, Math.abs(vDot(rn, KEY_LIGHT)));
      const rim = Math.max(0, vDot(rn, RIM_LIGHT));
      const spec = Math.pow(Math.max(0, vDot(rn, KEY_HALF)), 18) * (f.spec || 0.4);
      const shade = 0.28 + key * 0.78;
      const r = Math.min(255, Math.round(f.rgb[0] * shade + 255 * spec * 0.7 + 130 * rim * 0.22));
      const g = Math.min(255, Math.round(f.rgb[1] * shade + 232 * spec * 0.65 + 168 * rim * 0.24));
      const b = Math.min(255, Math.round(f.rgb[2] * shade + 178 * spec * 0.55 + 224 * rim * 0.28));

      drawList.push({ q0, q1, q2, q3, avgZ, r, g, b, alpha: f.alpha || 1 });
    }

    drawList.sort((a, b) => b.avgZ - a.avgZ);

    for (const d of drawList) {
      ctx.fillStyle = d.alpha < 1
        ? `rgba(${d.r},${d.g},${d.b},${d.alpha.toFixed(2)})`
        : `rgb(${d.r},${d.g},${d.b})`;
      ctx.strokeStyle = d.alpha < 1
        ? `rgba(248,218,146,0.22)`
        : `rgba(${d.r},${d.g},${d.b},0.65)`;
      ctx.lineWidth = 0.45;
      ctx.beginPath();
      ctx.moveTo(d.q0[0], d.q0[1]);
      ctx.lineTo(d.q1[0], d.q1[1]);
      ctx.lineTo(d.q2[0], d.q2[1]);
      ctx.lineTo(d.q3[0], d.q3[1]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Floating 3D golden dust motes
    for (const m of st.motes) {
      m.y += m.vy * dt * 0.55;
      if (m.y > 2.4) m.y = 0;
      const pr = projectPt([m.x, m.y, m.z], cy, sy, cp, sp, zoom, cx, cyScreen, fov);
      if (!pr) continue;
      const pulse = 0.28 + 0.35 * Math.sin(st.t * 2.1 + m.p);
      ctx.fillStyle = `rgba(248,218,146,${pulse.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(pr[0], pr[1], m.r * (4.5 / pr[2]), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function tick(ts) {
    if (!st.canvas || !document.body.contains(st.canvas) || st.collapsed || document.hidden) {
      st.rafId = null;
      return;
    }
    const dt = st.lastTs ? Math.min(0.05, (ts - st.lastTs) / 1000) : 0.016;
    st.lastTs = ts;
    renderFrame(dt);
    st.rafId = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (st.rafId || st.collapsed || !st.canvas || document.hidden) return;
    st.lastTs = 0;
    st.rafId = requestAnimationFrame(tick);
  }

  function resize() {
    if (!st.canvas || !st.canvas.parentElement) return;
    const rect = st.canvas.parentElement.getBoundingClientRect();
    const w = Math.max(300, Math.round(rect.width || 900));
    const h = st.expanded ? 350 : 124;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    st.w = w;
    st.h = h;
    st.canvas.width = w * dpr;
    st.canvas.height = h * dpr;
    st.canvas.style.height = h + "px";
    st.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function mount() {
    const root = document.getElementById("page-root");
    if (!root) return;

    const currentPage = getActivePage();
    const existing = document.getElementById("salon-3d-stage");
    if (existing) {
      if (st.page !== currentPage) rebuildScene(currentPage);
      return;
    }

    const sc = getSceneForPage(currentPage);
    st.page = currentPage;
    st.mesh = sc.build();
    st.pitch = sc.pitch;

    const wrap = document.createElement("div");
    wrap.id = "salon-3d-stage";
    wrap.style.cssText = "margin-bottom:14px;border-radius:14px;overflow:hidden;border:1px solid rgba(212,168,83,0.30);background:#0f0c09;box-shadow:0 10px 28px rgba(0,0,0,0.38);position:relative;";

    if (st.collapsed) {
      wrap.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 14px;font-size:12px;color:var(--text-muted)">
        <span>🧊 <strong style="color:var(--amber)">3D Salon</strong> — <span id="s3d-title">${sc.title}</span></span>
        <button class="btn tiny" id="s3d-collapse">Show 3D</button>
      </div>`;
    } else {
      wrap.innerHTML = `<div style="position:relative;width:100%;user-select:none;touch-action:pan-y">
        <canvas id="s3d-canvas" style="display:block;width:100%;height:${st.expanded ? 350 : 124}px;cursor:grab"></canvas>
        <div style="position:absolute;left:18px;top:50%;transform:translateY(-50%);pointer-events:none;max-width:56%">
          <div style="font:700 10px/1 system-ui,-apple-system,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:rgba(216,170,82,0.88);margin-bottom:5px">Interactive 3D • Drag to Rotate</div>
          <div id="s3d-title" style="font:700 ${st.expanded ? 24 : 19}px/1.15 Georgia,'Times New Roman',serif;color:#efe4cf;text-shadow:0 2px 10px rgba(0,0,0,0.8)">${sc.title}</div>
          <div id="s3d-sub" style="font:400 12px/1.3 system-ui,-apple-system,sans-serif;color:rgba(239,228,207,0.68);margin-top:4px;text-shadow:0 1px 6px rgba(0,0,0,0.8)">${sc.sub}</div>
        </div>
        <div style="position:absolute;top:10px;right:12px;display:flex;gap:6px;z-index:2">
          <button class="btn tiny ${st.autoOrbit ? "amber" : ""}" id="s3d-orbit" title="Toggle Auto-Orbit">↻</button>
          <button class="btn tiny" id="s3d-expand" title="Expand / Shrink 3D Stage">${st.expanded ? "⤡" : "⤢"}</button>
          <button class="btn tiny" id="s3d-collapse" title="Hide 3D Stage">✕</button>
        </div>
      </div>`;
    }

    root.insertBefore(wrap, root.firstChild);

    const colBtn = document.getElementById("s3d-collapse");
    if (colBtn) colBtn.addEventListener("click", () => {
      st.collapsed = !st.collapsed;
      try { (window.safeStore || localStorage).setItem("cc_salon3d_collapsed", st.collapsed ? "1" : "0"); } catch (e) { /* ignore */ }
      if (st.rafId) { cancelAnimationFrame(st.rafId); st.rafId = null; }
      wrap.remove();
      mount();
    });

    if (st.collapsed) return;

    st.canvas = document.getElementById("s3d-canvas");
    st.ctx = st.canvas.getContext("2d");
    resize();
    renderFrame(0);
    startLoop();

    // Pointer drag orbit
    st.canvas.addEventListener("pointerdown", (e) => {
      st.dragging = true;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      st.velYaw = 0;
      st.canvas.style.cursor = "grabbing";
      st.canvas.setPointerCapture && st.canvas.setPointerCapture(e.pointerId);
    });
    st.canvas.addEventListener("pointermove", (e) => {
      if (!st.dragging) return;
      const dx = e.clientX - st.lastX;
      const dy = e.clientY - st.lastY;
      st.lastX = e.clientX;
      st.lastY = e.clientY;
      st.yaw += dx * 0.011;
      st.velYaw = dx * 0.14;
      st.pitch = Math.max(0.14, Math.min(1.05, st.pitch + dy * 0.008));
    });
    const endDrag = () => {
      st.dragging = false;
      if (st.canvas) st.canvas.style.cursor = "grab";
    };
    st.canvas.addEventListener("pointerup", endDrag);
    st.canvas.addEventListener("pointercancel", endDrag);

    const orbBtn = document.getElementById("s3d-orbit");
    if (orbBtn) orbBtn.addEventListener("click", () => {
      st.autoOrbit = !st.autoOrbit;
      orbBtn.classList.toggle("amber", st.autoOrbit);
    });

    const expBtn = document.getElementById("s3d-expand");
    if (expBtn) expBtn.addEventListener("click", () => {
      st.expanded = !st.expanded;
      expBtn.textContent = st.expanded ? "⤡" : "⤢";
      const tEl = document.getElementById("s3d-title");
      if (tEl) tEl.style.fontSize = (st.expanded ? 24 : 19) + "px";
      resize();
    });
  }

  window.addEventListener("resize", () => {
    if (st.canvas && document.body.contains(st.canvas)) resize();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden && st.rafId) {
      cancelAnimationFrame(st.rafId);
      st.rafId = null;
    } else if (!document.hidden && !st.collapsed && st.canvas) {
      startLoop();
    }
  });

  function boot() {
    const root = document.getElementById("page-root");
    const nav = document.getElementById("main-nav");
    if (!root) return;
    mount();

    const obs = new MutationObserver(() => {
      mount();
    });
    obs.observe(root, { childList: true });
    if (nav) obs.observe(nav, { subtree: true, attributes: true, attributeFilter: ["class"] });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
