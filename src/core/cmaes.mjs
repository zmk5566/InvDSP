// Standard (mu/mu_w, lambda)-CMA-ES on bounded hypercube [0, 1]^d (Hansen, 2016)
// Full-covariance matrix adaptation with exact eigendecomposition via cyclic Jacobi rotations.
// Designed for coupled continuous audio DSP parameter optimization (d = 4..30, budget = 180..1000).

function makeRng(seed = 0x2027cafe) {
  let s = seed >>> 0;
  const rand = () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return (s + 0.5) / 0x100000000;
  };
  const randn = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, rand()))) * Math.cos(2 * Math.PI * rand());
  return {rand, randn};
}

// Symmetric real matrix eigendecomposition via Jacobi rotations (exact for d <= 40)
function eigSymmetric(A, maxSweeps = 60) {
  const n = A.length;
  const M = A.map(row => row.slice());
  const V = Array.from({length: n}, (_, i) => {
    const row = new Float64Array(n);
    row[i] = 1;
    return row;
  });

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = M[p][q];
        const absApq = Math.abs(apq);
        if (absApq > maxOff) maxOff = absApq;
        if (absApq < 1e-12) continue;
        const app = M[p][p], aqq = M[q][q];
        const tau = (aqq - app) / (2 * apq);
        const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;
        M[p][p] = app - t * apq;
        M[q][q] = aqq + t * apq;
        M[p][q] = M[q][p] = 0;
        for (let r = 0; r < n; r++) {
          if (r === p || r === q) continue;
          const mrp = M[r][p], mrq = M[r][q];
          M[r][p] = M[p][r] = c * mrp - s * mrq;
          M[r][q] = M[q][r] = s * mrp + c * mrq;
        }
        for (let r = 0; r < n; r++) {
          const vrp = V[r][p], vrq = V[r][q];
          V[r][p] = c * vrp - s * vrq;
          V[r][q] = s * vrp + c * vrq;
        }
      }
    }
    if (maxOff < 1e-11) break;
  }
  const D = new Float64Array(n);
  for (let i = 0; i < n; i++) D[i] = Math.sqrt(Math.max(1e-12, M[i][i]));
  return {B: V, D};
}

export async function minimizeCMAES(dim, evalFn, {
  budget = 540,
  x0 = null,
  sigma0 = 0.28,
  popSize = null,
  seed = 0x20270540,
} = {}) {
  const {randn} = makeRng(seed);
  const n = dim;
  const lambda = popSize || Math.max(8, 4 + Math.floor(3 * Math.log(Math.max(2, n))));
  const mu = Math.floor(lambda / 2);

  // Recombination weights
  const rawW = Array.from({length: mu}, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1));
  const sumW = rawW.reduce((a, b) => a + b, 0);
  const weights = rawW.map(w => w / sumW);
  const mueff = 1 / weights.reduce((a, w) => a + w * w, 0);

  // Strategy parameters (Hansen 2016)
  const cc = (4 + mueff / n) / (n + 4 + 2 * mueff / n);
  const cs = (mueff + 2) / (n + mueff + 5);
  const c1 = 2 / ((n + 1.3) ** 2 + mueff);
  const cmu = Math.min(1 - c1, 2 * (mueff - 2 + 1 / mueff) / ((n + 2) ** 2 + mueff));
  const damps = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (n + 1)) - 1) + cs;
  const chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

  let mean = x0 ? x0.slice() : new Array(n).fill(0.5);
  let sigma = sigma0;
  const pc = new Float64Array(n);
  const ps = new Float64Array(n);
  const C = Array.from({length: n}, (_, i) => {
    const row = new Float64Array(n);
    row[i] = 1;
    return row;
  });
  let B = C.map(r => r.slice());
  let D = new Float64Array(n).fill(1);
  let eigIter = 0;

  let evals = 0;
  let best = null;
  let initEval = null;

  // Evaluate initial center first
  const clamp = v => Math.max(0, Math.min(1, v));
  const r0 = await evalFn(mean.map(clamp));
  evals++;
  initEval = r0;
  best = {u: mean.map(clamp), ...r0};

  while (evals < budget) {
    const genPop = Math.min(lambda, budget - evals);
    const candidates = [];
    for (let k = 0; k < genPop; k++) {
      const z = new Float64Array(n);
      for (let i = 0; i < n; i++) z[i] = randn();
      const y = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let acc = 0;
        for (let j = 0; j < n; j++) acc += B[i][j] * D[j] * z[j];
        y[i] = acc;
      }
      const xRaw = new Float64Array(n);
      const xClip = new Array(n);
      let boundPen = 0;
      for (let i = 0; i < n; i++) {
        xRaw[i] = mean[i] + sigma * y[i];
        xClip[i] = clamp(xRaw[i]);
        const diff = xRaw[i] - xClip[i];
        boundPen += diff * diff;
      }
      const res = await evalFn(xClip);
      evals++;
      const rankLoss = res.loss + 5.0 * boundPen;
      if (res.loss < best.loss) best = {u: xClip, ...res};
      candidates.push({xRaw, xClip, y, rankLoss, res});
    }

    if (candidates.length < mu) break;
    candidates.sort((a, b) => a.rankLoss - b.rankLoss);

    const oldMean = mean.slice();
    const yw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = 0; k < mu; k++) {
        // Use clipped feasible step to avoid drifting mean outside [0, 1]^d
        acc += weights[k] * candidates[k].xClip[i];
      }
      mean[i] = clamp(acc);
      yw[i] = (mean[i] - oldMean[i]) / Math.max(1e-9, sigma);
    }

    // invsqrtC * yw = B * D^{-1} * B^T * yw
    const btYw = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      let acc = 0;
      for (let i = 0; i < n; i++) acc += B[i][j] * yw[i];
      btYw[j] = acc / Math.max(1e-9, D[j]);
    }
    const invSqrtCYw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let j = 0; j < n; j++) acc += B[i][j] * btYw[j];
      invSqrtCYw[i] = acc;
    }

    // Update evolution paths
    const cSscale = Math.sqrt(cs * (2 - cs) * mueff);
    let psNormSq = 0;
    for (let i = 0; i < n; i++) {
      ps[i] = (1 - cs) * ps[i] + cSscale * invSqrtCYw[i];
      psNormSq += ps[i] * ps[i];
    }
    const psNorm = Math.sqrt(psNormSq);
    const genIdx = Math.max(1, Math.floor(evals / lambda));
    const hsig = psNorm / Math.sqrt(1 - Math.pow(1 - cs, 2 * genIdx)) < (1.4 + 2 / (n + 1)) * chiN ? 1 : 0;

    const cCscale = Math.sqrt(cc * (2 - cc) * mueff);
    for (let i = 0; i < n; i++) {
      pc[i] = (1 - cc) * pc[i] + hsig * cCscale * yw[i];
    }

    // Covariance matrix update
    const c1a = c1 * (1 - (1 - hsig * hsig) * cc * (2 - cc));
    const baseDecay = 1 - c1a - cmu;
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let rankMu = 0;
        for (let k = 0; k < mu; k++) {
          const yki = (candidates[k].xClip[i] - oldMean[i]) / Math.max(1e-9, sigma);
          const ykj = (candidates[k].xClip[j] - oldMean[j]) / Math.max(1e-9, sigma);
          rankMu += weights[k] * yki * ykj;
        }
        const val = baseDecay * C[i][j] + c1 * pc[i] * pc[j] + cmu * rankMu;
        C[i][j] = C[j][i] = val;
      }
    }

    // Step-size adaptation
    sigma = Math.max(0.008, Math.min(0.6, sigma * Math.exp((cs / damps) * (psNorm / chiN - 1))));

    // Periodic eigendecomposition
    if (evals - eigIter >= Math.max(1, Math.floor(lambda / (c1 + cmu) / n / 5))) {
      eigIter = evals;
      const eig = eigSymmetric(C);
      B = eig.B;
      D = eig.D;
    }
  }

  return {best, initEval, evals};
}
