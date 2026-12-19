const minimumSamples = 100;
const minimumPerOutcome = 5;

function logit(probability) {
  if (!Number.isFinite(probability) || probability < 0 || probability > 1)
    throw new RangeError("Expected a probability between 0 and 1.");
  const p = Math.max(Number.EPSILON, Math.min(1 - Number.EPSILON, probability));
  return Math.log(p) - Math.log1p(-p);
}

function sigmoid(value) {
  const tail = Math.exp(-Math.abs(value));
  return (value >= 0 ? 1 : tail) / (1 + tail);
}

/** Fit logit(observed win probability) = intercept + slope * logit(forecast).
 * The caller supplies only outcomes available before the evaluation window. */
export function fitCalibration(rows) {
  if (!Array.isArray(rows)) throw new TypeError("Expected an array of settled forecasts.");
  const samples = rows.length;
  const points = [];
  let wins = 0, lowestWin = Infinity, highestLoss = -Infinity;
  let minX = Infinity, maxX = -Infinity;
  for (const row of rows) {
    if (typeof row?.won !== "boolean") throw new TypeError("Expected a settled binary outcome.");
    const x = logit(row.probability);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    if (row.won) {
      wins++;
      lowestWin = Math.min(lowestWin, x);
    } else highestLoss = Math.max(highestLoss, x);
    points.push({ x, won: row.won });
  }
  // Complete or quasi-complete separation has no finite maximum likelihood fit.
  if (samples < minimumSamples || Math.min(wins, samples - wins) < minimumPerOutcome ||
    lowestWin >= highestLoss) return null;

  let intercept = logit(wins / samples), slope = 0;
  for (let iteration = 0; iteration < 100; iteration++) {
    let score = 0, scoreX = 0, weight = 0, weightX = 0, weightXX = 0;
    for (const { x, won } of points) {
      const value = intercept + slope * x;
      const p = sigmoid(value), q = sigmoid(-value);
      const residual = won ? q : -p, w = p * q;
      score += residual;
      scoreX += residual * x;
      weight += w;
      weightX += w * x;
      weightXX += w * x * x;
    }
    const mean = weightX / weight;
    const information = weightXX - weightX * mean;
    if (!(information > 1e-12 * samples)) return null;
    const deltaSlope = (scoreX - mean * score) / information;
    const deltaIntercept = score / weight - mean * deltaSlope;
    // Dampen Newton steps so no fitted log-odds changes by more than one.
    const step = Math.max(Math.abs(deltaIntercept + deltaSlope * minX), Math.abs(deltaIntercept + deltaSlope * maxX));
    const scale = Math.max(1, step);
    intercept += deltaIntercept / scale;
    slope += deltaSlope / scale;
    if (step < 1e-10) return slope > 1e-12 ? { intercept, slope, samples } : null;
  }
  return null;
}

export function calibratedProbability(model, probability) {
  if (!Number.isFinite(model?.intercept) || !Number.isFinite(model.slope) || model.slope <= 0)
    throw new TypeError("Expected a finite increasing calibration fit.");
  return sigmoid(model.intercept + model.slope * logit(probability));
}
