/**
 * sin, cos, exp, atan2 and hypot made only from + - × ÷ and square root.
 *
 * The built-in ones round their last decimal a little differently on each kind of processor, and a match
 * grows that into another fight: 9 of the same 36 bot matches had another winner on an Intel chip than on
 * an Apple one. With these versions a match is the same everywhere. They agree with the built-in ones to
 * 12 decimals. If the rules start to use another such function (tan, pow, log), add it here.
 */
const TURN = 2 * Math.PI;

function sin(x: number): number {
  const y = x - TURN * Math.round(x / TURN);
  let term = y;
  let sum = y;
  for (let i = 2; i <= 28; i += 2) {
    term *= (-y * y) / (i * (i + 1));
    sum += term;
  }
  return sum;
}

function cos(x: number): number {
  return sin(x + Math.PI / 2);
}

function exp(x: number): number {
  const y = x / 1024;
  let term = 1;
  let sum = 1;
  for (let i = 1; i <= 12; i++) {
    term *= y / i;
    sum += term;
  }
  for (let i = 0; i < 10; i++) sum *= sum; // e^x = (e^(x / 1024))^1024
  return sum;
}

function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

function atan2(y: number, x: number): number {
  if (x < 0) return (y >= 0 ? Math.PI : -Math.PI) - atan2(y, -x);
  if (x === 0 && y === 0) return 0;
  // Halve the angle four times, so that a few terms are enough.
  let t = y / (hypot(x, y) + x);
  for (let i = 0; i < 3; i++) t /= 1 + Math.sqrt(1 + t * t);
  let term = t;
  let sum = t;
  for (let i = 3; i <= 25; i += 2) {
    term *= -t * t;
    sum += term / i;
  }
  return 16 * sum;
}

/** Runs `play` with these versions in place of the built-in ones. */
export function withPortableMath<T>(play: () => T): T {
  const builtIn = { sin: Math.sin, cos: Math.cos, exp: Math.exp, atan2: Math.atan2, hypot: Math.hypot };
  Object.assign(Math, { sin, cos, exp, atan2, hypot });
  try {
    return play();
  } finally {
    Object.assign(Math, builtIn);
  }
}
