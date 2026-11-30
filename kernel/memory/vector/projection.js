/**
 * 记忆空间：把高维向量投影成 3D 坐标（只读，给 UI 点云）
 * ============================================================================
 * 位置：内核记忆·向量内部的纯计算；不属于适配器。
 * 它不读盘、不认识平台、不写索引；输入向量和下标，输出坐标。
 *
 * 方法：确定种子的随机化 PCA（范围近似 + 小矩阵对称特征分解）。
 * 返回的 x/y/z 已按轴归一化到 [-1,1]；explained 是各轴解释方差比例。
 */

const DEFAULT_LIMIT = 800;
const MAX_LIMIT = 1000;
const POWER_ITERATIONS = 3;
const RANDOM_DIM = 5;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 均匀抽样：确定性，避免每次刷新点云跳来跳去。 */
function evenSample(indices, limit) {
  const n = indices.length;
  if (n <= limit) return { picked: indices.slice(), sampled: false };
  const picked = [];
  for (let i = 0; i < limit; i += 1) {
    picked.push(indices[Math.floor((i * n) / limit)]);
  }
  return { picked, sampled: true };
}

/** 修正 Gram-Schmidt：把 n×k 的列正交化（k 很小）。 */
function orthonormalize(rows, n, k) {
  const cols = Array.from({ length: k }, () => new Float64Array(n));
  for (let j = 0; j < k; j += 1) {
    const v = cols[j];
    for (let i = 0; i < n; i += 1) v[i] = rows[i][j];
    for (let prev = 0; prev < j; prev += 1) {
      let dot = 0;
      for (let i = 0; i < n; i += 1) dot += v[i] * cols[prev][i];
      for (let i = 0; i < n; i += 1) v[i] -= dot * cols[prev][i];
    }
    let norm = 0;
    for (let i = 0; i < n; i += 1) norm += v[i] * v[i];
    norm = Math.sqrt(norm);
    if (norm < 1e-12) {
      // 退化列：从标准基里挑一个与前面列线性无关的方向，而不是硬塞一个 e_j。
      let found = false;
      for (let cand = 0; cand < n; cand += 1) {
        v.fill(0);
        v[cand] = 1;
        for (let prev = 0; prev < j; prev += 1) {
          let dot = 0;
          for (let i = 0; i < n; i += 1) dot += v[i] * cols[prev][i];
          for (let i = 0; i < n; i += 1) v[i] -= dot * cols[prev][i];
        }
        let n2 = 0;
        for (let i = 0; i < n; i += 1) n2 += v[i] * v[i];
        n2 = Math.sqrt(n2);
        if (n2 > 1e-12) {
          for (let i = 0; i < n; i += 1) v[i] /= n2;
          found = true;
          break;
        }
      }
      if (!found) v.fill(0);
      continue;
    }
    for (let i = 0; i < n; i += 1) v[i] /= norm;
  }
  return cols;
}

/** 小型对称矩阵的Jacobi旋转；统一排序，避免逐轴种子恰好错过最大特征方向。 */
function symmetricEigen(matrix, k, count = 3) {
  const a = matrix.map((row) => Float64Array.from(row));
  const basis = Array.from({ length: k }, (_, i) => Float64Array.from({ length: k }, (_, j) => Number(i === j)));
  const scale = Math.max(...a.map((row, i) => Math.abs(row[i])), 1e-30);
  for (let iteration = 0; iteration < 100; iteration++) {
    let p = 0; let q = 0; let largest = 0;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
      if (Math.abs(a[i][j]) > largest) { largest = Math.abs(a[i][j]); p = i; q = j; }
    }
    if (largest <= scale * 1e-13) break;
    const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
    const t = (theta < 0 ? -1 : 1) / (Math.abs(theta) + Math.hypot(1, theta));
    const c = 1 / Math.hypot(1, t); const s = t * c;
    const cross = a[p][q];
    a[p][p] -= t * cross; a[q][q] += t * cross; a[p][q] = a[q][p] = 0;
    for (let r = 0; r < k; r++) {
      if (r !== p && r !== q) {
        const rp = a[r][p]; const rq = a[r][q];
        a[r][p] = a[p][r] = c * rp - s * rq;
        a[r][q] = a[q][r] = s * rp + c * rq;
      }
      const vp = basis[r][p]; const vq = basis[r][q];
      basis[r][p] = c * vp - s * vq; basis[r][q] = s * vp + c * vq;
    }
  }
  const order = Array.from({ length: k }, (_, i) => i).sort((i, j) => a[j][j] - a[i][i]).slice(0, count);
  return { values: order.map((i) => Math.max(0, a[i][i])), vectors: order.map((i) => basis.map((row) => row[i])) };
}

/**
 * @param {object} input
 *   vectors: Float32Array或Float64Array（count×dim 扁平行优先）
 *   dim: 维度
 *   indices: 参与投影的行下标（已过滤 sensitive）
 *   limit: 最多点数
 *   seed: 随机种子（默认 42）
 */
export async function projectVectors({ vectors, dim, indices = null, limit = DEFAULT_LIMIT, seed = 42, signal } = {}) {
  const checkpoint = async () => { await new Promise(setImmediate); signal?.throwIfAborted(); };
  await checkpoint();
  const d = Number(dim); const cap = Number(limit);
  if (!(vectors instanceof Float32Array || vectors instanceof Float64Array) || !Number.isInteger(d) || d < 1 || d > 8192
    || vectors.length % d || !Number.isInteger(cap) || cap < 1 || cap > MAX_LIMIT) throw new RangeError('投影输入形状无效');
  const count = vectors.length / d;
  const eligible = indices === null ? Array.from({ length: count }, (_, i) => i) : indices;
  if (!Array.isArray(eligible) || new Set(eligible).size !== eligible.length
    || eligible.some((i) => !Number.isInteger(i) || i < 0 || i >= count)) throw new RangeError('投影行选择无效');
  const { picked, sampled } = evenSample(eligible, cap);
  const n = picked.length;
  if (!n) return { points: [], explained: [0, 0, 0], sampled, total: eligible.length, returned: 0, dim: d };

  // 均值（只算抽中的点）
  const mean = new Float64Array(d);
  for (const row of picked) {
    const base = row * d;
    for (let j = 0; j < d; j += 1) mean[j] += vectors[base + j];
  }
  for (let j = 0; j < d; j += 1) mean[j] /= n;

  const centered = (row) => {
    const out = new Float64Array(d);
    const base = row * d;
    for (let j = 0; j < d; j += 1) out[j] = vectors[base + j] - mean[j];
    return out;
  };
  const rows = picked.map(centered);
  if (rows.some((row) => row.some((v) => !Number.isFinite(v)))) throw new RangeError('投影包含无效数值');
  await checkpoint();

  let totalVar = 0;
  for (const row of rows) for (let j = 0; j < d; j += 1) totalVar += row[j] * row[j];
  if (totalVar < 1e-12) {
    return {
      points: picked.map((row) => ({ row, x: 0, y: 0, z: 0 })),
      explained: [0, 0, 0], sampled, total: eligible.length, returned: n, dim: d,
    };
  }

  const k = Math.min(RANDOM_DIM, n, d);
  const rand = mulberry32(seed);
  const omega = Array.from({ length: k }, () => {
    const v = new Float64Array(d);
    for (let j = 0; j < d; j += 1) v[j] = rand() * 2 - 1;
    return v;
  });

  // Y = X * Omega
  let q = [];
  {
    const y = rows.map((row) => {
      const out = new Float64Array(k);
      for (let c = 0; c < k; c += 1) {
        let s = 0;
        const oc = omega[c];
        for (let j = 0; j < d; j += 1) s += row[j] * oc[j];
        out[c] = s;
      }
      return out;
    });
    const cols = orthonormalize(y, n, k);
    q = Array.from({ length: n }, (_, i) => Array.from({ length: k }, (_, c) => cols[c][i]));
  }

  for (let it = 0; it < POWER_ITERATIONS; it += 1) {
    await checkpoint();
    // Z = X^T Q（k×d）
    const z = Array.from({ length: k }, () => new Float64Array(d));
    for (let i = 0; i < n; i += 1) {
      if (i % 64 === 0) await checkpoint();
      const row = rows[i];
      const qi = q[i];
      for (let c = 0; c < k; c += 1) {
        const w = qi[c];
        if (!w) continue;
        const zc = z[c];
        for (let j = 0; j < d; j += 1) zc[j] += row[j] * w;
      }
    }
    // Y = X Z
    const y = rows.map((row) => {
      const out = new Float64Array(k);
      for (let c = 0; c < k; c += 1) {
        let s = 0;
        const zc = z[c];
        for (let j = 0; j < d; j += 1) s += row[j] * zc[j];
        out[c] = s;
      }
      return out;
    });
    const cols = orthonormalize(y, n, k);
    q = Array.from({ length: n }, (_, i) => Array.from({ length: k }, (_, c) => cols[c][i]));
  }

  // B = Q^T X（k×d）
  await checkpoint();
  const b = Array.from({ length: k }, () => new Float64Array(d));
  for (let i = 0; i < n; i += 1) {
    const row = rows[i];
    const qi = q[i];
    for (let c = 0; c < k; c += 1) {
      const w = qi[c];
      if (!w) continue;
      const bc = b[c];
      for (let j = 0; j < d; j += 1) bc[j] += row[j] * w;
    }
  }
  const cMat = Array.from({ length: k }, () => new Float64Array(k));
  for (let p = 0; p < k; p += 1) {
    for (let r = p; r < k; r += 1) {
      let s = 0;
      for (let j = 0; j < d; j += 1) s += b[p][j] * b[r][j];
      cMat[p][r] = s;
      cMat[r][p] = s;
    }
  }
  const eig = symmetricEigen(cMat, k, 3);
  const axes = [];
  for (let a = 0; a < Math.min(3, k); a += 1) {
    const lambda = Math.max(0, eig.values[a]);
    const u = eig.vectors[a];
    const axis = new Float64Array(d);
    if (lambda > 1e-12) {
      for (let c = 0; c < k; c += 1) {
        const uc = u[c];
        if (!uc) continue;
        const bc = b[c];
        for (let j = 0; j < d; j += 1) axis[j] += bc[j] * uc;
      }
      const norm = Math.sqrt(lambda);
      for (let j = 0; j < d; j += 1) axis[j] /= norm;
    }
    axes.push({ axis, value: lambda });
  }

  const coords = rows.map((row) => {
    const out = [0, 0, 0];
    for (let a = 0; a < axes.length; a += 1) {
      let s = 0;
      const ax = axes[a].axis;
      for (let j = 0; j < d; j += 1) s += row[j] * ax[j];
      out[a] = s;
    }
    return out;
  });
  let maxAbs = [0, 0, 0];
  for (const c of coords) for (let a = 0; a < 3; a += 1) maxAbs[a] = Math.max(maxAbs[a], Math.abs(c[a] || 0));
  const scale = maxAbs.map((m) => (m > 1e-12 ? 1 / m : 1));
  const points = picked.map((row, i) => ({
    row,
    x: Number((coords[i][0] * scale[0]).toFixed(5)),
    y: Number((coords[i][1] * scale[1]).toFixed(5)),
    z: Number((coords[i][2] * scale[2]).toFixed(5)),
  }));
  const explained = axes.map((a) => Number((a.value / totalVar).toFixed(4)));
  while (explained.length < 3) explained.push(0);
  await checkpoint();
  return { points, explained, sampled, total: eligible.length, returned: n, dim: d };
}
