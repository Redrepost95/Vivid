// The pictures that stamp brushes repeat. Each is drawn in a 100 × 100 square, as a
// silhouette: the brush gives it its colour, and cut-outs let the paper through.
type Context = CanvasRenderingContext2D;
type Draw = (c: Context) => void;
type Point = [number, number];

const TURN = Math.PI * 2;

/** The same "random" numbers every time, so a stamp always looks alike. */
function dice(seed: number) {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

function disc(c: Context, x: number, y: number, r: number) {
  c.beginPath();
  c.arc(x, y, r, 0, TURN);
  c.fill();
}

function ring(c: Context, x: number, y: number, r: number, width: number) {
  c.lineWidth = width;
  c.beginPath();
  c.arc(x, y, r, 0, TURN);
  c.stroke();
}

function oval(c: Context, x: number, y: number, rx: number, ry: number, angle = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, angle, 0, TURN);
  c.fill();
}

function path(c: Context, points: Point[], close = true) {
  c.beginPath();
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  if (close) c.closePath();
}

function shape(c: Context, points: Point[]) {
  path(c, points);
  c.fill();
}

function line(c: Context, points: Point[], width: number) {
  c.lineWidth = width;
  path(c, points, false);
  c.stroke();
}

/** Points evenly round a centre, taking turns between the radii given. */
function around(count: number, radii: number[], x = 50, y = 50, turn = -Math.PI / 2): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const angle = turn + (i / count) * TURN;
    const r = radii[i % radii.length];
    return [x + Math.cos(angle) * r, y + Math.sin(angle) * r];
  });
}

/** Draws something that takes away from what is already there. */
function cut(c: Context, draw: () => void) {
  c.save();
  c.globalCompositeOperation = "destination-out";
  draw();
  c.restore();
}

/** Repeats a drawing round the middle. */
function spin(c: Context, count: number, draw: () => void, x = 50, y = 50) {
  for (let i = 0; i < count; i++) {
    c.save();
    c.translate(x, y);
    c.rotate((i / count) * TURN);
    draw();
    c.restore();
  }
}

/** A petal pointing up from the origin. */
function petalPath(c: Context, length: number, width: number, notch = 0) {
  c.beginPath();
  c.moveTo(0, 0);
  c.bezierCurveTo(-width, -length * 0.35, -width * 0.8, -length, -width * 0.25, -length);
  c.lineTo(0, -length + notch);
  c.lineTo(width * 0.25, -length);
  c.bezierCurveTo(width * 0.8, -length, width, -length * 0.35, 0, 0);
  c.fill();
}

function leafPath(c: Context, x: number, y: number, length: number, width: number, angle: number) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  c.beginPath();
  c.moveTo(-length / 2, 0);
  c.quadraticCurveTo(0, -width, length / 2, 0);
  c.quadraticCurveTo(0, width, -length / 2, 0);
  c.fill();
  c.restore();
}

function heartPath(c: Context, x: number, y: number, s: number) {
  c.beginPath();
  c.moveTo(x, y + s * 0.42);
  c.bezierCurveTo(x - s * 0.8, y - s * 0.12, x - s * 0.33, y - s * 0.65, x, y - s * 0.2);
  c.bezierCurveTo(x + s * 0.33, y - s * 0.65, x + s * 0.8, y - s * 0.12, x, y + s * 0.42);
}

/** Spikes of light that fade towards their tips. */
function glint(c: Context, points: number, width: number, core: number) {
  spin(c, points, () => {
    const fade = c.createLinearGradient(0, 0, 0, -49);
    fade.addColorStop(0, "rgb(0 0 0 / 100%)");
    fade.addColorStop(1, "rgb(0 0 0 / 0%)");
    c.fillStyle = fade;
    shape(c, [
      [-width, 0],
      [0, -49],
      [width, 0],
    ]);
  });
  const glow = c.createRadialGradient(50, 50, 0, 50, 50, core);
  glow.addColorStop(0, "rgb(0 0 0 / 100%)");
  glow.addColorStop(1, "rgb(0 0 0 / 0%)");
  c.fillStyle = glow;
  disc(c, 50, 50, core);
}

/** An edge that fades inwards (`from` less than `to`) or outwards. */
function haze(c: Context, sides: number, inward: boolean) {
  for (let i = 0; i <= 10; i++) {
    const r = inward ? 44 - i * 1.7 : 32 + i * 1.7;
    c.globalAlpha = (1 - i / 11) * 0.45;
    c.lineWidth = 3;
    if (sides) path(c, around(sides, [r]));
    else {
      c.beginPath();
      c.arc(50, 50, r, 0, TURN);
    }
    c.stroke();
  }
}

/** Blades of grass growing from along the bottom. */
function blades(c: Context, seed: number, count: number, bend: number, width: number) {
  const random = dice(seed);
  for (let i = 0; i < count; i++) {
    const x = 12 + random() * 76;
    const height = 40 + random() * 52;
    const lean = (random() - 0.5) * bend;
    c.beginPath();
    c.moveTo(x - width, 96);
    c.quadraticCurveTo(x + lean * 0.2, 96 - height * 0.7, x + lean, 96 - height);
    c.quadraticCurveTo(x + lean * 0.2 + width, 96 - height * 0.6, x + width, 96);
    c.fill();
  }
}

/** Stalks with something at the top of each. */
function stalks(c: Context, seed: number, count: number, head: (x: number, y: number) => void) {
  const random = dice(seed);
  for (let i = 0; i < count; i++) {
    const x = 15 + random() * 70;
    const y = 10 + random() * 42;
    const root = 40 + random() * 20;
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(root, 96);
    c.quadraticCurveTo(root, y + 20, x, y);
    c.stroke();
    head(x, y);
  }
}

function branch(c: Context, x: number, y: number, angle: number, length: number, depth: number) {
  const ex = x + Math.cos(angle) * length;
  const ey = y + Math.sin(angle) * length;
  line(
    c,
    [
      [x, y],
      [ex, ey],
    ],
    depth * 1.3,
  );
  if (depth <= 1) return;
  branch(c, ex, ey, angle - 0.55, length * 0.74, depth - 1);
  branch(c, ex, ey, angle + 0.5, length * 0.72, depth - 1);
}

function gear(c: Context, teeth: number, outer: number, inner: number) {
  const points: Point[] = [];
  for (let i = 0; i < teeth; i++) {
    for (const [at, r] of [
      [0, inner],
      [0.18, outer],
      [0.52, outer],
      [0.7, inner],
    ]) {
      const angle = ((i + at) / teeth) * TURN;
      points.push([50 + Math.cos(angle) * r, 50 + Math.sin(angle) * r]);
    }
  }
  shape(c, points);
}

function star(c: Context, points: number, outer: number, inner: number) {
  shape(c, around(points * 2, [outer, inner]));
}

/** A chain link seen face on. */
function link(c: Context, rx: number, ry: number, width: number, shine: boolean) {
  c.lineWidth = width;
  c.beginPath();
  c.ellipse(50, 50, rx, ry, 0, 0, TURN);
  c.stroke();
  if (!shine) return;
  cut(c, () => {
    c.lineWidth = width * 0.24;
    c.beginPath();
    c.ellipse(50, 50, rx, ry, 0, Math.PI * 1.1, Math.PI * 1.9);
    c.stroke();
  });
}

export const STAMPS: Record<string, Draw> = {
  // ---- Plain marks ----
  round: (c) => disc(c, 50, 50, 48),
  square: (c) => c.fillRect(5, 5, 90, 90),
  dash: (c) => c.fillRect(2, 34, 96, 32),
  bar: (c) => oval(c, 50, 50, 15, 48),
  ring: (c) => ring(c, 50, 50, 38, 20),
  boxed: (c) => {
    c.globalAlpha = 0.55;
    c.fillRect(8, 8, 84, 84);
    c.globalAlpha = 1;
    c.lineWidth = 12;
    c.strokeRect(8, 8, 84, 84);
  },
  needle: (c) =>
    shape(c, [
      [50, 0],
      [54, 50],
      [50, 100],
      [46, 50],
    ]),
  wedge: (c) =>
    shape(c, [
      [50, 0],
      [57, 100],
      [43, 100],
    ]),
  slant: (c) =>
    shape(c, [
      [78, 0],
      [55, 50],
      [22, 100],
      [47, 50],
    ]),
  burst: (c) => {
    const random = dice(31);
    spin(c, 14, () =>
      line(
        c,
        [
          [0, 0],
          [0, -(22 + random() * 27)],
        ],
        2.5,
      ),
    );
    disc(c, 50, 50, 6);
  },
  "burst-ring": (c) => {
    const random = dice(5);
    spin(c, 46, () =>
      line(
        c,
        [
          [0, -(20 + random() * 8)],
          [0, -(36 + random() * 13)],
        ],
        1.2,
      ),
    );
  },

  // ---- Shapes ----
  heart: (c) => {
    heartPath(c, 50, 52, 92);
    c.fill();
  },
  star: (c) => star(c, 5, 49, 20),
  "star-round": (c) => {
    c.lineJoin = "round";
    c.lineWidth = 12;
    path(c, around(10, [42, 20]));
    c.fill();
    c.stroke();
  },
  triangle: (c) => shape(c, around(3, [48], 50, 58)),
  shard: (c) =>
    shape(c, [
      [40, 3],
      [72, 96],
      [48, 82],
    ]),
  pentagon: (c) => shape(c, around(5, [48])),
  hexagon: (c) => shape(c, around(6, [48])),
  diamond: (c) => shape(c, around(4, [48])),
  splash: (c) => {
    const random = dice(17);
    disc(c, 50, 50, 28);
    for (let i = 0; i < 13; i++) {
      const angle = random() * TURN;
      const reach = 32 + random() * 14;
      const x = 50 + Math.cos(angle) * reach;
      const y = 50 + Math.sin(angle) * reach;
      line(
        c,
        [
          [50, 50],
          [x, y],
        ],
        3 + random() * 4,
      );
      disc(c, x, y, 2 + random() * 3);
    }
  },
  "circle-edge": (c) => {
    c.globalAlpha = 0.2;
    disc(c, 50, 50, 44);
    c.globalAlpha = 1;
    ring(c, 50, 50, 44, 4);
  },
  flare: (c) => {
    const glow = c.createRadialGradient(50, 50, 10, 50, 50, 49);
    glow.addColorStop(0, "rgb(0 0 0 / 0%)");
    glow.addColorStop(0.8, "rgb(0 0 0 / 55%)");
    glow.addColorStop(0.93, "rgb(0 0 0 / 90%)");
    glow.addColorStop(1, "rgb(0 0 0 / 0%)");
    c.fillStyle = glow;
    disc(c, 50, 50, 49);
  },
  "light-4": (c) => glint(c, 4, 6, 16),
  "light-6": (c) => glint(c, 6, 6, 18),
  "light-8": (c) => glint(c, 8, 5, 18),
  "blur-circle-in": (c) => haze(c, 0, true),
  "blur-circle-out": (c) => haze(c, 0, false),
  "blur-pentagon-in": (c) => haze(c, 5, true),
  "blur-pentagon-out": (c) => haze(c, 5, false),

  // ---- Sparkles ----
  "sparkle-1": (c) => glint(c, 4, 4, 10),
  "sparkle-2": (c) => {
    glint(c, 8, 3, 14);
    disc(c, 50, 50, 8);
  },
  "sparkle-3": (c) => {
    glint(c, 8, 4, 20);
    ring(c, 50, 50, 16, 2);
  },
  "sparkle-4": (c) => {
    glint(c, 4, 3, 24);
    c.rotate(0);
  },
  "sparkle-5": (c) => {
    glint(c, 6, 3.5, 12);
    spin(c, 6, () => disc(c, 0, -26, 2.5));
  },
  "sparkle-6": (c) => {
    glint(c, 12, 2.5, 14);
  },
  "soft-dot": (c) => {
    const glow = c.createRadialGradient(50, 50, 0, 50, 50, 48);
    glow.addColorStop(0, "rgb(0 0 0 / 90%)");
    glow.addColorStop(0.45, "rgb(0 0 0 / 50%)");
    glow.addColorStop(0.6, "rgb(0 0 0 / 70%)");
    glow.addColorStop(1, "rgb(0 0 0 / 0%)");
    c.fillStyle = glow;
    disc(c, 50, 50, 48);
  },
  "glow-heart": (c) => {
    for (const [width, alpha] of [
      [18, 0.15],
      [11, 0.3],
      [5, 1],
    ]) {
      c.globalAlpha = alpha;
      c.lineWidth = width;
      heartPath(c, 50, 52, 72);
      c.stroke();
    }
  },

  // ---- Textures stamped over and over ----
  "net-1": (c) => {
    for (let x = 8; x <= 92; x += 12) {
      line(
        c,
        [
          [x, 6],
          [x, 94],
        ],
        2.4,
      );
    }
  },
  "net-2": (c) => {
    for (let at = 10; at <= 90; at += 16) {
      line(
        c,
        [
          [at, 8],
          [at, 92],
        ],
        2.4,
      );
      line(
        c,
        [
          [8, at],
          [92, at],
        ],
        2.4,
      );
    }
  },
  "net-3": (c) => {
    STAMPS["net-2"](c);
    for (let at = -72; at <= 72; at += 24) {
      line(
        c,
        [
          [10 + Math.max(0, at), 10 + Math.max(0, -at)],
          [90 + Math.min(0, at), 90 - Math.max(0, at)],
        ],
        1.8,
      );
    }
  },
  "net-4": (c) => {
    STAMPS["net-3"](c);
    for (let x = 18; x <= 82; x += 16) {
      for (let y = 18; y <= 82; y += 16) ring(c, x, y, 6, 2);
    }
  },
  "moire-1": (c) => {
    for (let r = 4; r <= 48; r += 4) ring(c, 50, 50, r, 1.8);
  },
  "moire-2": (c) => {
    spin(c, 60, () =>
      line(
        c,
        [
          [0, -6],
          [0, -48],
        ],
        1.4,
      ),
    );
  },
  fur: (c) => {
    const random = dice(41);
    for (let i = 0; i < 70; i++) {
      const angle = random() * TURN;
      const reach = 18 + random() * 30;
      shape(c, [
        [50 + Math.cos(angle + 1.6) * 3, 50 + Math.sin(angle + 1.6) * 3],
        [50 + Math.cos(angle) * reach, 50 + Math.sin(angle) * reach],
        [50 + Math.cos(angle - 1.6) * 3, 50 + Math.sin(angle - 1.6) * 3],
      ]);
    }
  },

  // ---- Chains, knits and braids (along the stroke is left to right) ----
  "link-1": (c) => link(c, 40, 30, 14, true),
  "link-2": (c) => link(c, 42, 22, 13, true),
  "link-3": (c) => {
    c.lineJoin = "round";
    c.lineWidth = 12;
    c.strokeRect(8, 33, 84, 34);
    cut(c, () => c.fillRect(20, 31, 55, 3));
  },
  "link-4": (c) => link(c, 34, 30, 22, true),
  "link-5": (c) => {
    c.lineJoin = "miter";
    c.lineWidth = 18;
    path(c, [
      [12, 50],
      [40, 20],
      [90, 38],
      [62, 78],
    ]);
    c.stroke();
    cut(c, () =>
      line(
        c,
        [
          [14, 48],
          [40, 22],
          [84, 36],
        ],
        3,
      ),
    );
  },
  "link-6": (c) => {
    c.save();
    c.translate(50, 50);
    c.rotate(-0.8);
    c.translate(-50, -50);
    link(c, 46, 16, 14, true);
    c.restore();
  },
  "link-7": (c) => link(c, 36, 36, 20, true),
  "link-8": (c) => link(c, 42, 42, 9, true),
  "link-side": (c) => {
    c.lineCap = "round";
    line(
      c,
      [
        [18, 50],
        [82, 50],
      ],
      16,
    );
  },
  knit: (c) => {
    oval(c, 50, 30, 30, 13, 0.6);
    oval(c, 50, 70, 30, 13, -0.6);
    cut(c, () => {
      line(
        c,
        [
          [30, 18],
          [72, 42],
        ],
        4,
      );
      line(
        c,
        [
          [30, 82],
          [72, 58],
        ],
        4,
      );
    });
  },
  braid: (c) => {
    for (let x = -10; x <= 90; x += 24) {
      line(
        c,
        [
          [x, 6],
          [x + 22, 50],
          [x, 94],
        ],
        11,
      );
    }
  },
  strand: (c) => {
    oval(c, 50, 32, 44, 19, 0.55);
    oval(c, 50, 68, 44, 19, -0.55);
    cut(c, () => {
      line(
        c,
        [
          [20, 18],
          [78, 54],
        ],
        4,
      );
      line(
        c,
        [
          [20, 82],
          [78, 46],
        ],
        4,
      );
    });
  },
  lace: (c) => {
    for (let r = 44; r >= 12; r -= 9) {
      c.lineWidth = 2.5;
      c.beginPath();
      c.arc(50, 68, r, Math.PI, TURN);
      c.stroke();
    }
    for (let i = 0; i <= 12; i++) {
      const angle = Math.PI + (i / 12) * Math.PI;
      line(
        c,
        [
          [50, 68],
          [50 + Math.cos(angle) * 44, 68 + Math.sin(angle) * 44],
        ],
        1.4,
      );
      disc(c, 50 + Math.cos(angle) * 46, 68 + Math.sin(angle) * 46, 4);
    }
    c.fillRect(0, 68, 100, 8);
  },

  // ---- Notes, snow and flowers ----
  "double-note": (c) => {
    oval(c, 24, 78, 14, 10, -0.4);
    oval(c, 72, 70, 14, 10, -0.4);
    c.fillRect(33, 18, 5, 60);
    c.fillRect(81, 10, 5, 60);
    shape(c, [
      [33, 18],
      [86, 8],
      [86, 20],
      [33, 30],
    ]);
  },
  "snow-1": (c) =>
    spin(c, 6, () => {
      c.fillRect(-3, -48, 6, 48);
      for (const y of [-20, -34]) {
        line(
          c,
          [
            [-11, y - 9],
            [0, y],
            [11, y - 9],
          ],
          5,
        );
      }
    }),
  "snow-2": (c) =>
    spin(c, 6, () => {
      c.fillRect(-4, -47, 8, 47);
      line(
        c,
        [
          [-9, -42],
          [0, -33],
          [9, -42],
        ],
        6,
      );
      line(
        c,
        [
          [-13, -25],
          [0, -14],
          [13, -25],
        ],
        6,
      );
    }),
  petal: (c) => {
    c.translate(22, 66);
    c.rotate(0.9);
    petalPath(c, 70, 34, 12);
  },
  cherry: (c) =>
    spin(c, 5, () => {
      petalPath(c, 48, 25, 11);
      cut(c, () =>
        line(
          c,
          [
            [0, 0],
            [0, -20],
          ],
          1.6,
        ),
      );
    }),
  chrysanthemum: (c) => {
    spin(c, 16, () => oval(c, 0, -29, 8.5, 20));
    disc(c, 50, 50, 14);
    cut(c, () => ring(c, 50, 50, 13, 2.5));
  },
  ume: (c) => {
    spin(c, 5, () => disc(c, 0, -25, 22));
    disc(c, 50, 50, 24);
    cut(c, () => {
      disc(c, 50, 50, 5);
      spin(c, 8, () => {
        line(
          c,
          [
            [0, -6],
            [0, -18],
          ],
          1.8,
        );
        disc(c, 0, -20, 3);
      });
    });
  },
  "balloon-flower": (c) => {
    spin(c, 5, () =>
      shape(c, [
        [0, 0],
        [-27, -30],
        [0, -49],
        [27, -30],
      ]),
    );
    cut(c, () => spin(c, 5, () => oval(c, 0, -21, 4, 9)));
  },
  "morning-glory": (c) => {
    spin(c, 14, () => disc(c, 0, -38, 10));
    disc(c, 50, 50, 39);
    cut(c, () => {
      spin(c, 5, () =>
        shape(c, [
          [-1, 0],
          [0, -44],
          [3, 0],
        ]),
      );
      disc(c, 50, 50, 5);
    });
  },
  peony: (c) => {
    const random = dice(23);
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * TURN;
      disc(c, 50 + Math.cos(angle) * 34, 50 + Math.sin(angle) * 34, 11 + random() * 4);
    }
    disc(c, 50, 50, 38);
    cut(c, () => {
      c.lineWidth = 3;
      for (let i = 0; i < 18; i++) {
        const r = 8 + random() * 30;
        const from = random() * TURN;
        c.beginPath();
        c.arc(50 + (random() - 0.5) * 8, 50 + (random() - 0.5) * 8, r, from, from + 1.3);
        c.stroke();
      }
    });
  },
  rose: (c) => {
    spin(c, 5, () => disc(c, 0, -24, 23));
    disc(c, 50, 50, 30);
    cut(c, () => {
      c.lineWidth = 4;
      [34, 25, 17, 9].forEach((r, i) => {
        for (let k = 0; k < 3; k++) {
          const from = i * 0.9 + (k * TURN) / 3;
          c.beginPath();
          c.arc(50, 50, r, from, from + 1.6);
          c.stroke();
        }
      });
    });
  },

  // ---- Leaves and small things ----
  leaf: (c) => {
    leafPath(c, 52, 50, 80, 36, -0.35);
    line(
      c,
      [
        [6, 68],
        [20, 62],
      ],
      4,
    );
    cut(c, () =>
      line(
        c,
        [
          [20, 62],
          [82, 39],
        ],
        2,
      ),
    );
  },
  "leaf-bunch": (c) => {
    leafPath(c, 32, 40, 54, 24, 0.6);
    leafPath(c, 66, 38, 54, 24, -0.8);
    leafPath(c, 52, 70, 54, 24, 1.7);
  },
  ginkgo: (c) => {
    c.beginPath();
    c.moveTo(50, 62);
    c.bezierCurveTo(30, 60, 4, 44, 6, 30);
    c.quadraticCurveTo(24, 6, 46, 14);
    c.lineTo(50, 32);
    c.lineTo(54, 14);
    c.quadraticCurveTo(76, 6, 94, 30);
    c.bezierCurveTo(96, 44, 70, 60, 50, 62);
    c.fill();
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(50, 58);
    c.quadraticCurveTo(46, 82, 62, 96);
    c.stroke();
  },
  maple: (c) => {
    const tips: [number, number][] = [
      [-Math.PI / 2, 47],
      [-Math.PI / 2 + 0.95, 43],
      [-Math.PI / 2 + 1.95, 34],
      [-Math.PI / 2 - 1.95, 34],
      [-Math.PI / 2 - 0.95, 43],
    ];
    for (const [angle, reach] of tips) {
      leafPath(
        c,
        50 + (Math.cos(angle) * reach) / 2,
        46 + (Math.sin(angle) * reach) / 2,
        reach,
        15,
        angle,
      );
    }
    disc(c, 50, 46, 10);
    line(
      c,
      [
        [50, 46],
        [56, 94],
      ],
      3.5,
    );
  },
  sorrel: (c) => {
    spin(c, 3, () => {
      c.rotate(Math.PI);
      c.scale(1, -1);
      heartPath(c, 0, -24, 48);
      c.fill();
    });
    cut(c, () => {
      disc(c, 50, 50, 7);
      spin(c, 6, () =>
        line(
          c,
          [
            [0, -8],
            [0, -17],
          ],
          2,
        ),
      );
    });
    disc(c, 50, 50, 4);
  },
  clover: (c) => {
    spin(
      c,
      4,
      () => {
        c.rotate(Math.PI / 4);
        heartPath(c, 0, -21, 38);
        c.fill();
      },
      50,
      42,
    );
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(50, 46);
    c.quadraticCurveTo(48, 82, 68, 92);
    c.stroke();
  },
  feather: (c) => {
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(4, 56);
    c.quadraticCurveTo(50, 40, 97, 54);
    c.stroke();
    const random = dice(9);
    for (let x = 20; x < 90; x += 3) {
      const size = 14 * Math.sin(((x - 14) / 80) * Math.PI) + random() * 4;
      for (const side of [-1, 1]) {
        line(
          c,
          [
            [x, 49],
            [x + 9, 49 + side * size],
          ],
          2.4,
        );
      }
    }
  },
  swallowtail: (c) => {
    for (const side of [-1, 1]) {
      c.save();
      c.translate(50, 50);
      c.scale(side, 1);
      shape(c, [
        [2, -8],
        [30, -34],
        [48, -30],
        [38, -4],
        [4, 4],
      ]);
      shape(c, [
        [3, 4],
        [34, 6],
        [28, 26],
        [24, 44],
        [18, 30],
        [6, 24],
      ]);
      cut(c, () => {
        for (const [x, y] of [
          [40, -27],
          [34, -17],
          [28, 14],
        ]) {
          line(
            c,
            [
              [6, 0],
              [x, y],
            ],
            1.8,
          );
          disc(c, x - 2, y + 5, 2.4);
        }
      });
      c.restore();
      line(
        c,
        [
          [50, 40],
          [50 + side * 12, 18],
        ],
        1.8,
      );
    }
    oval(c, 50, 54, 3.5, 22);
  },
  web: (c) => {
    spin(c, 8, () =>
      line(
        c,
        [
          [0, 0],
          [0, -48],
        ],
        2,
      ),
    );
    for (const r of [14, 26, 38, 47]) {
      c.lineWidth = 2;
      path(c, around(8, [r]));
      c.stroke();
    }
  },

  // ---- Wheels ----
  waterwheel: (c) => {
    gear(c, 8, 48, 38);
    cut(c, () => spin(c, 8, () => oval(c, 0, -24, 6, 10)));
    cut(c, () => disc(c, 50, 50, 6));
  },
  "gear-1": (c) => {
    gear(c, 9, 48, 36);
    cut(c, () => disc(c, 50, 50, 18));
    ring(c, 50, 50, 11, 4);
  },
  "gear-2": (c) => {
    gear(c, 18, 48, 40);
    cut(c, () => disc(c, 50, 50, 31));
    spin(c, 5, () => c.fillRect(-3.5, -33, 7, 33));
    disc(c, 50, 50, 11);
    cut(c, () => disc(c, 50, 50, 5));
  },
  pinwheel: (c) => {
    spin(c, 4, () => {
      shape(c, [
        [0, 0],
        [0, -47],
        [30, -40],
      ]);
      c.globalAlpha = 0.45;
      shape(c, [
        [0, 0],
        [30, -40],
        [18, -2],
      ]);
      c.globalAlpha = 1;
    });
    cut(c, () => disc(c, 50, 50, 4));
  },

  // ---- Stars and gems ----
  "pentagram-1": (c) => {
    c.globalAlpha = 0.6;
    star(c, 5, 49, 24);
  },
  "pentagram-2": (c) => {
    c.lineWidth = 3;
    path(c, around(5, [47]).map((_, i, all) => all[(i * 2) % 5]));
    c.stroke();
  },
  "pentagram-3": (c) => {
    STAMPS["pentagram-2"](c);
    ring(c, 50, 50, 47, 3);
  },
  "hexagram-1": (c) => {
    c.lineWidth = 3;
    path(c, around(12, [46, 27]));
    c.stroke();
  },
  "hexagram-2": (c) => {
    c.lineWidth = 3;
    for (const turn of [-Math.PI / 2, Math.PI / 2]) {
      path(c, around(3, [47], 50, 50, turn));
      c.stroke();
    }
  },
  "hexagram-3": (c) => {
    STAMPS["hexagram-2"](c);
    ring(c, 50, 50, 47, 3);
  },
  "light-diamond": (c) => {
    c.beginPath();
    c.moveTo(50, 2);
    c.quadraticCurveTo(56, 40, 82, 50);
    c.quadraticCurveTo(56, 60, 50, 98);
    c.quadraticCurveTo(44, 60, 18, 50);
    c.quadraticCurveTo(44, 40, 50, 2);
    c.fill();
  },
  "gem-top": (c) => {
    const random = dice(61);
    const rings = [around(16, [47]), around(8, [30]), around(8, [13], 50, 50, 0)];
    for (let i = 0; i < 16; i++) {
      const facets: Point[][] = [
        [rings[0][i], rings[0][(i + 1) % 16], rings[1][i >> 1]],
        [rings[1][i >> 1], rings[1][((i >> 1) + 1) % 8], rings[2][i >> 1]],
        [rings[2][i >> 1], [50, 50], rings[2][((i >> 1) + 1) % 8]],
      ];
      for (const facet of facets) {
        c.globalAlpha = random() ** 1.5;
        shape(c, facet);
      }
    }
    c.globalAlpha = 1;
    c.lineWidth = 1;
    path(c, rings[0]);
    c.stroke();
  },
  "gem-side": (c) => {
    const random = dice(67);
    const top: Point[] = [
      [6, 36],
      [24, 18],
      [42, 18],
      [58, 18],
      [76, 18],
      [94, 36],
    ];
    const girdle: Point[] = [
      [6, 36],
      [28, 36],
      [50, 36],
      [72, 36],
      [94, 36],
    ];
    const facet = (points: Point[]) => {
      c.globalAlpha = 0.1 + random() * 0.8;
      shape(c, points);
    };
    for (let i = 0; i < 4; i++) {
      facet([girdle[i], top[i + 1], girdle[i + 1]]);
      facet([girdle[i], girdle[i + 1], [50, 88]]);
    }
    for (let i = 0; i < 5; i++) facet([top[i], top[i + 1], girdle[Math.min(4, i)]]);
    c.globalAlpha = 1;
    c.lineWidth = 1.2;
    path(c, [...top, [50, 88]]);
    c.stroke();
  },
  "gem-icon": (c) => {
    c.lineWidth = 5;
    c.lineJoin = "round";
    path(c, [
      [5, 36],
      [25, 14],
      [75, 14],
      [95, 36],
      [50, 90],
    ]);
    c.stroke();
    line(
      c,
      [
        [5, 36],
        [95, 36],
      ],
      4,
    );
    line(
      c,
      [
        [25, 14],
        [36, 36],
        [50, 14],
        [64, 36],
        [75, 14],
      ],
      4,
    );
    line(
      c,
      [
        [36, 36],
        [50, 90],
        [64, 36],
      ],
      4,
    );
  },
  "queen-crown": (c) => {
    shape(c, [
      [18, 72],
      [8, 28],
      [32, 50],
      [50, 16],
      [68, 50],
      [92, 28],
      [82, 72],
    ]);
    for (const [x, y] of [
      [8, 24],
      [50, 12],
      [92, 24],
    ]) {
      disc(c, x, y, 7);
    }
    c.fillRect(18, 78, 64, 10);
  },
  "king-crown": (c) => {
    c.fillRect(46, 4, 8, 22);
    c.fillRect(39, 10, 22, 7);
    for (const [x, rx] of [
      [50, 10],
      [30, 13],
      [70, 13],
    ]) {
      oval(c, x, 52, rx, 25, x === 50 ? 0 : x < 50 ? -0.35 : 0.35);
    }
    cut(c, () => {
      oval(c, 38, 52, 3, 18, -0.2);
      oval(c, 62, 52, 3, 18, 0.2);
    });
    c.fillRect(22, 78, 56, 7);
    c.fillRect(22, 89, 56, 6);
  },
  drop: (c) => {
    c.beginPath();
    c.moveTo(50, 3);
    c.bezierCurveTo(64, 30, 82, 46, 82, 64);
    c.arc(50, 64, 32, 0, Math.PI);
    c.bezierCurveTo(18, 46, 36, 30, 50, 3);
    c.fill();
  },
  dragonfly: (c) => {
    for (const side of [-1, 1]) {
      disc(c, 50 + side * 8, 12, 8);
      oval(c, 50 + side * 25, 34, 22, 5.5, side * 0.06);
      oval(c, 50 + side * 22, 48, 19, 5, -side * 0.1);
    }
    c.lineCap = "round";
    oval(c, 50, 30, 6, 12);
    line(
      c,
      [
        [50, 36],
        [50, 94],
      ],
      7,
    );
  },
  paw: (c) => {
    oval(c, 50, 68, 25, 21);
    for (const [x, y, angle] of [
      [17, 44, -0.5],
      [37, 23, -0.15],
      [63, 23, 0.15],
      [83, 44, 0.5],
    ]) {
      oval(c, x, y, 11, 15, angle);
    }
  },
  bead: (c) => {
    disc(c, 50, 50, 48);
    cut(c, () => {
      const shine = c.createRadialGradient(34, 32, 0, 34, 32, 30);
      shine.addColorStop(0, "rgb(0 0 0 / 95%)");
      shine.addColorStop(0.25, "rgb(0 0 0 / 55%)");
      shine.addColorStop(1, "rgb(0 0 0 / 0%)");
      c.fillStyle = shine;
      disc(c, 34, 32, 30);
    });
  },

  // ---- Plants ----
  fern: (c) => {
    c.fillRect(48, 10, 4, 86);
    for (let i = 0; i < 9; i++) {
      const y = 20 + i * 8;
      const reach = 8 + i * 3.6;
      for (const side of [-1, 1]) {
        shape(c, [
          [50, y - 7],
          [50 + side * reach, y + 6],
          [50, y + 2],
        ]);
      }
    }
  },
  foxtail: (c) => {
    for (const [x, y, from] of [
      [14, 40, 42],
      [34, 22, 46],
      [66, 18, 52],
      [86, 38, 58],
      [54, 34, 50],
    ]) {
      c.lineWidth = 2.4;
      c.beginPath();
      c.moveTo(from, 96);
      c.quadraticCurveTo((from + x) / 2, y - 14, x, y);
      c.quadraticCurveTo(x + (x - from) * 0.25, y + 8, x + (x - from) * 0.2, y + 24);
      c.stroke();
    }
  },
  sedge: (c) => blades(c, 71, 14, 60, 3),
  nutsedge: (c) => blades(c, 83, 18, 44, 2),
  goosegrass: (c) => blades(c, 97, 30, 70, 1.4),
  bluegrass: (c) => {
    const random = dice(101);
    stalks(c, 103, 11, (x, y) => {
      for (let i = 0; i < 6; i++) {
        disc(c, x + (random() - 0.5) * 11, y + random() * 15, 2);
      }
    });
    blades(c, 107, 8, 40, 1.5);
  },
  luzula: (c) => {
    stalks(c, 109, 9, (x, y) => {
      spin(
        c,
        7,
        () =>
          line(
            c,
            [
              [0, 0],
              [0, -8],
            ],
            2,
          ),
        x,
        y,
      );
    });
    blades(c, 113, 7, 80, 2);
  },
  "tree-1": (c) => {
    c.fillRect(47, 72, 6, 26);
    for (let i = 0; i < 6; i++) {
      const y = 4 + i * 11;
      const reach = 9 + i * 4.2;
      shape(c, [
        [50, y],
        [50 + reach, y + 21],
        [50, y + 16],
        [50 - reach, y + 21],
      ]);
    }
  },
  "tree-2": (c) => {
    const random = dice(127);
    c.fillRect(46, 58, 8, 40);
    disc(c, 50, 38, 28);
    for (let i = 0; i < 34; i++) {
      const angle = random() * TURN;
      const reach = 20 + random() * 18;
      disc(c, 50 + Math.cos(angle) * reach, 38 + Math.sin(angle) * reach * 0.8, 5 + random() * 6);
    }
  },
  "trunk-1": (c) => {
    c.lineCap = "round";
    branch(c, 50, 98, -Math.PI / 2, 27, 5);
  },
};
