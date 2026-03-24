const ids = [
  "driftMean",
  "driftVar",
  "noiseSigma",
  "boundary",
  "startingBias",
  "nonDecisionMs",
  "pipelineMs",
  "metaNoise",
  "confidenceBins",
  "dtMs",
  "maxTimeMs",
  "trialCount",
];

const controls = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
const outputs = Object.fromEntries(ids.map((id) => [id, document.querySelector(`output[for="${id}"]`)]));

const summaryGrid = document.getElementById("summaryGrid");
const promptList = document.getElementById("promptList");
const trajectoryCanvas = document.getElementById("trajectoryCanvas");
const satCanvas = document.getElementById("satCanvas");
const confidenceCanvas = document.getElementById("confidenceCanvas");

for (const [id, input] of Object.entries(controls)) {
  input.addEventListener("input", () => {
    updateOutput(id);
    scheduleRun();
  });
  updateOutput(id);
}

document.getElementById("runButton").addEventListener("click", runSimulation);

let runTimer = null;

function scheduleRun() {
  window.clearTimeout(runTimer);
  runTimer = window.setTimeout(runSimulation, 120);
}

function updateOutput(id) {
  const value = Number(controls[id].value);
  const formatters = {
    nonDecisionMs: `${value.toFixed(0)} ms`,
    pipelineMs: `${value.toFixed(0)} ms`,
    dtMs: `${value.toFixed(0)} ms`,
    maxTimeMs: `${value.toFixed(0)} ms`,
    trialCount: value.toFixed(0),
    confidenceBins: value.toFixed(0),
  };
  outputs[id].textContent = formatters[id] ?? value.toFixed(2);
}

function readParams() {
  return {
    driftMean: Number(controls.driftMean.value),
    driftVar: Number(controls.driftVar.value),
    noiseSigma: Number(controls.noiseSigma.value),
    boundary: Number(controls.boundary.value),
    startingBias: Number(controls.startingBias.value),
    nonDecisionMs: Number(controls.nonDecisionMs.value),
    pipelineMs: Number(controls.pipelineMs.value),
    metaNoise: Number(controls.metaNoise.value),
    confidenceBins: Number(controls.confidenceBins.value),
    dtMs: Number(controls.dtMs.value),
    maxTimeMs: Number(controls.maxTimeMs.value),
    trialCount: Number(controls.trialCount.value),
  };
}

function runSimulation() {
  const params = readParams();
  const trajectories = simulateTrajectories(params, 18);
  const trials = simulateTrials(params, params.trialCount, params.boundary);
  const satCurve = buildSatCurve(params);
  const confidenceCurve = buildConfidenceCurve(params);

  renderSummary(trials, params);
  renderPrompts(params, trials);
  drawTrajectoryPlot(trajectoryCanvas, trajectories, params);
  drawSatPlot(satCanvas, satCurve);
  drawConfidencePlot(confidenceCanvas, confidenceCurve);
}

function simulateTrials(params, nTrials, boundaryOverride) {
  const dt = params.dtMs / 1000;
  const maxTime = params.maxTimeMs / 1000;
  const pipelineTime = params.pipelineMs / 1000;
  const boundary = boundaryOverride ?? params.boundary;
  const trials = [];

  for (let i = 0; i < nTrials; i += 1) {
    const truth = Math.random() < 0.5 ? -1 : 1;
    const driftScale = Math.max(0.05, 1 + params.driftVar * randn());
    const drift = truth * params.driftMean * driftScale;
    let x = boundary * params.startingBias;
    let time = 0;
    const path = [{ t: 0, x }];

    while (time < maxTime && Math.abs(x) < boundary) {
      x += drift * dt + params.noiseSigma * Math.sqrt(dt) * randn();
      time += dt;
      if (path.length < 260) {
        path.push({ t: time, x });
      }
    }

    if (Math.abs(x) < boundary) {
      x = Math.sign(x || truth) * boundary;
    }

    const choice = Math.sign(x) || 1;
    const correct = choice === truth;
    const decisionState = x;
    const decisionTime = Math.min(time, maxTime);
    let delayedState = decisionState;
    let pipelineEvidence = 0;
    let extraTime = 0;

    while (extraTime < pipelineTime) {
      delayedState += drift * dt + params.noiseSigma * Math.sqrt(dt) * randn();
      extraTime += dt;
    }
    pipelineEvidence = delayedState - decisionState;

    const immediateConfidence = computeConfidence({
      params,
      choice,
      confidenceState: decisionState,
      elapsed: decisionTime,
      pipelineEvidence: 0,
      driftScale,
    });
    const delayedConfidence = computeConfidence({
      params,
      choice,
      confidenceState: delayedState,
      elapsed: decisionTime + pipelineTime,
      pipelineEvidence,
      driftScale,
    });

    trials.push({
      truth,
      choice,
      correct,
      rtMs: decisionTime * 1000 + params.nonDecisionMs,
      decisionTimeMs: decisionTime * 1000,
      decisionState,
      delayedState,
      driftScale,
      immediateConfidence,
      delayedConfidence,
      immediateBin: confidenceToBin(immediateConfidence, params.confidenceBins),
      delayedBin: confidenceToBin(delayedConfidence, params.confidenceBins),
      path,
      signalStrength: Math.abs(drift),
      boundary,
    });
  }

  return trials;
}

function simulateTrajectories(params, count) {
  return simulateTrials(params, count, params.boundary).map((trial) => ({
    path: trial.path,
    correct: trial.correct,
    rtMs: trial.rtMs,
  }));
}

function buildSatCurve(params) {
  const multipliers = [0.55, 0.72, 0.88, 1, 1.15, 1.32, 1.5];
  return multipliers.map((multiplier) => {
    const boundary = params.boundary * multiplier;
    const trials = simulateTrials(params, Math.max(250, Math.round(params.trialCount * 0.45)), boundary);
    return {
      boundary,
      meanRt: mean(trials.map((trial) => trial.rtMs)),
      accuracy: mean(trials.map((trial) => (trial.correct ? 1 : 0))),
    };
  });
}

function buildConfidenceCurve(params) {
  const signalLevels = [0.08, 0.14, 0.2, 0.28, 0.36, 0.48, 0.62];
  return signalLevels.map((driftMean) => {
    const curveParams = { ...params, driftMean };
    const trials = simulateTrials(curveParams, Math.max(320, Math.round(params.trialCount * 0.4)), curveParams.boundary);
    const correctTrials = trials.filter((trial) => trial.correct);
    const errorTrials = trials.filter((trial) => !trial.correct);
    return {
      signal: driftMean,
      immediateCorrect: meanOrZero(correctTrials.map((trial) => trial.immediateConfidence)),
      immediateError: meanOrZero(errorTrials.map((trial) => trial.immediateConfidence)),
      delayedCorrect: meanOrZero(correctTrials.map((trial) => trial.delayedConfidence)),
      delayedError: meanOrZero(errorTrials.map((trial) => trial.delayedConfidence)),
    };
  });
}

function computeConfidence({ params, choice, confidenceState, elapsed, pipelineEvidence, driftScale }) {
  const signedState = choice * confidenceState;
  const effectiveTime = Math.max(elapsed, params.dtMs / 1000);
  const variance =
    (params.noiseSigma ** 2) * effectiveTime +
    (params.driftVar ** 2) * (params.driftMean ** 2) * (effectiveTime ** 2) +
    params.metaNoise ** 2;
  const evidenceTerm = (2 * params.driftMean * driftScale * signedState) / Math.max(variance, 1e-6);
  const pipelineTerm = (2 * params.driftMean * driftScale * choice * pipelineEvidence) / Math.max(variance, 1e-6);
  const noisyLogOdds = evidenceTerm + pipelineTerm + params.metaNoise * randn();
  return logistic(noisyLogOdds);
}

function confidenceToBin(confidence, bins) {
  return Math.min(bins, Math.max(1, Math.ceil(confidence * bins)));
}

function renderSummary(trials, params) {
  const correctTrials = trials.filter((trial) => trial.correct);
  const errorTrials = trials.filter((trial) => !trial.correct);
  const cards = [
    {
      title: "Accuracy",
      value: `${(100 * mean(trials.map((trial) => (trial.correct ? 1 : 0)))).toFixed(1)}%`,
      copy: "Proportion of correct choices across simulated trials.",
    },
    {
      title: "Mean RT",
      value: `${mean(trials.map((trial) => trial.rtMs)).toFixed(0)} ms`,
      copy: "Includes non-decision time.",
    },
    {
      title: "Correct confidence",
      value: meanOrZero(correctTrials.map((trial) => trial.delayedConfidence)).toFixed(2),
      copy: "Mean delayed confidence on correct trials.",
    },
    {
      title: "Error confidence",
      value: meanOrZero(errorTrials.map((trial) => trial.delayedConfidence)).toFixed(2),
      copy: "Mean delayed confidence on error trials.",
    },
    {
      title: "Immediate vs delayed",
      value: `${(mean(trials.map((trial) => trial.delayedConfidence)) - mean(trials.map((trial) => trial.immediateConfidence))).toFixed(2)}`,
      copy: `Average confidence shift after ${params.pipelineMs.toFixed(0)} ms of pipeline evidence.`,
    },
  ];

  summaryGrid.innerHTML = cards
    .map(
      (card) => `
        <article class="summary-card">
          <h3>${card.title}</h3>
          <strong>${card.value}</strong>
          <p>${card.copy}</p>
        </article>
      `,
    )
    .join("");
}

function renderPrompts(params, trials) {
  const delayedError = meanOrZero(trials.filter((trial) => !trial.correct).map((trial) => trial.delayedConfidence));
  const immediateError = meanOrZero(trials.filter((trial) => !trial.correct).map((trial) => trial.immediateConfidence));
  const promptItems = [
    "Raise the boundary while keeping drift fixed. Why does accuracy usually improve while response time gets longer?",
    "Increase within-trial diffusion noise. Which plot changes first: trajectories, SAT curve, or confidence?",
    `Set pipeline evidence close to 0 ms, then compare it with ${Math.max(100, params.pipelineMs).toFixed(0)} ms. Does confidence on error trials move in the same direction?`,
    `Push drift variability above ${Math.max(0.35, params.driftVar).toFixed(2)}. How much does trial-to-trial reliability distort confidence even when the mean drift stays fixed?`,
    `Current mean error confidence is ${delayedError.toFixed(2)} delayed vs ${immediateError.toFixed(2)} immediate. Which model feature explains the gap?`,
  ];

  promptList.innerHTML = promptItems.map((item) => `<p class="prompt">${item}</p>`).join("");
}

function drawTrajectoryPlot(canvas, trajectories, params) {
  const ctx = canvas.getContext("2d");
  const bounds = {
    left: 56,
    right: canvas.width - 24,
    top: 24,
    bottom: canvas.height - 46,
  };
  const maxTime = params.maxTimeMs;
  const yMax = params.boundary * 1.15;

  clearCanvas(ctx, canvas);
  drawAxes(ctx, bounds, "Time (ms)", "Accumulator");

  const yUpper = mapY(params.boundary, -yMax, yMax, bounds);
  const yLower = mapY(-params.boundary, -yMax, yMax, bounds);
  drawHorizontal(ctx, bounds.left, bounds.right, yUpper, "#af3b3b");
  drawHorizontal(ctx, bounds.left, bounds.right, yLower, "#af3b3b");

  trajectories.forEach((trial, index) => {
    ctx.beginPath();
    ctx.lineWidth = index === 0 ? 2.5 : 1.2;
    ctx.strokeStyle = trial.correct ? "rgba(12,124,89,0.55)" : "rgba(175,59,59,0.45)";

    trial.path.forEach((point, i) => {
      const x = mapX(point.t * 1000, 0, maxTime, bounds);
      const y = mapY(point.x, -yMax, yMax, bounds);
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
  });

  drawTicks(ctx, bounds, 0, maxTime, -yMax, yMax, {
    xStep: Math.max(200, Math.round(maxTime / 5 / 50) * 50),
    yStep: Number((yMax / 2).toFixed(1)),
  });
}

function drawSatPlot(canvas, satCurve) {
  const ctx = canvas.getContext("2d");
  const bounds = {
    left: 64,
    right: canvas.width - 28,
    top: 24,
    bottom: canvas.height - 52,
  };
  const rtValues = satCurve.map((point) => point.meanRt);
  const accValues = satCurve.map((point) => point.accuracy);
  const rtMin = Math.min(...rtValues) * 0.92;
  const rtMax = Math.max(...rtValues) * 1.05;
  const accMin = Math.max(0.45, Math.min(...accValues) - 0.04);
  const accMax = Math.min(1, Math.max(...accValues) + 0.03);

  clearCanvas(ctx, canvas);
  drawAxes(ctx, bounds, "Mean RT (ms)", "Accuracy");
  drawTicks(ctx, bounds, rtMin, rtMax, accMin, accMax, {
    xStep: niceStep(rtMax - rtMin, 5),
    yStep: 0.05,
    yFormatter: (value) => value.toFixed(2),
  });

  ctx.beginPath();
  satCurve.forEach((point, index) => {
    const x = mapX(point.meanRt, rtMin, rtMax, bounds);
    const y = mapY(point.accuracy, accMin, accMax, bounds);
    if (index === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  });
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = "#0f5d7d";
  ctx.stroke();

  satCurve.forEach((point, index) => {
    const x = mapX(point.meanRt, rtMin, rtMax, bounds);
    const y = mapY(point.accuracy, accMin, accMax, bounds);
    ctx.beginPath();
    ctx.fillStyle = index === 3 ? "#c46a2c" : "#0c7c59";
    ctx.arc(x, y, index === 3 ? 6.5 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1d2430";
    ctx.font = "12px sans-serif";
    ctx.fillText(point.boundary.toFixed(2), x + 8, y - 8);
  });
}

function drawConfidencePlot(canvas, curve) {
  const ctx = canvas.getContext("2d");
  const bounds = {
    left: 64,
    right: canvas.width - 24,
    top: 24,
    bottom: canvas.height - 56,
  };
  const xMin = Math.min(...curve.map((point) => point.signal)) * 0.9;
  const xMax = Math.max(...curve.map((point) => point.signal)) * 1.05;
  const yMin = 0.45;
  const yMax = 1;

  clearCanvas(ctx, canvas);
  drawAxes(ctx, bounds, "Signal strength", "Mean confidence");
  drawTicks(ctx, bounds, xMin, xMax, yMin, yMax, {
    xStep: niceStep(xMax - xMin, 6),
    yStep: 0.1,
    yFormatter: (value) => value.toFixed(2),
  });

  const lines = [
    { key: "immediateCorrect", color: "#0c7c59", label: "Immediate correct" },
    { key: "immediateError", color: "#c46a2c", label: "Immediate error" },
    { key: "delayedCorrect", color: "#0f5d7d", label: "Delayed correct" },
    { key: "delayedError", color: "#af3b3b", label: "Delayed error" },
  ];

  lines.forEach((line, lineIndex) => {
    ctx.beginPath();
    curve.forEach((point, index) => {
      const x = mapX(point.signal, xMin, xMax, bounds);
      const y = mapY(point[line.key], yMin, yMax, bounds);
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = line.color;
    ctx.stroke();

    const legendX = bounds.left + 8 + lineIndex * 150;
    const legendY = canvas.height - 20;
    ctx.fillStyle = line.color;
    ctx.fillRect(legendX, legendY - 10, 18, 3);
    ctx.fillStyle = "#1d2430";
    ctx.font = "12px sans-serif";
    ctx.fillText(line.label, legendX + 24, legendY - 4);
  });
}

function clearCanvas(ctx, canvas) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function drawAxes(ctx, bounds, xLabel, yLabel) {
  ctx.strokeStyle = "rgba(29,36,48,0.22)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(bounds.left, bounds.top);
  ctx.lineTo(bounds.left, bounds.bottom);
  ctx.lineTo(bounds.right, bounds.bottom);
  ctx.stroke();

  ctx.fillStyle = "#5f6b7a";
  ctx.font = "13px sans-serif";
  ctx.fillText(xLabel, bounds.right - 80, bounds.bottom + 34);

  ctx.save();
  ctx.translate(bounds.left - 40, bounds.top + (bounds.bottom - bounds.top) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();
}

function drawTicks(ctx, bounds, xMin, xMax, yMin, yMax, options) {
  const xStep = options.xStep;
  const yStep = options.yStep;
  const yFormatter = options.yFormatter ?? ((value) => value.toFixed(1));

  for (let x = Math.ceil(xMin / xStep) * xStep; x <= xMax + 1e-9; x += xStep) {
    const px = mapX(x, xMin, xMax, bounds);
    drawVertical(ctx, px, bounds.top, bounds.bottom, "rgba(29,36,48,0.08)");
    ctx.fillStyle = "#5f6b7a";
    ctx.font = "12px sans-serif";
    ctx.fillText(x.toFixed(xStep < 1 ? 2 : 0), px - 10, bounds.bottom + 18);
  }

  for (let y = Math.ceil(yMin / yStep) * yStep; y <= yMax + 1e-9; y += yStep) {
    const py = mapY(y, yMin, yMax, bounds);
    drawHorizontal(ctx, bounds.left, bounds.right, py, "rgba(29,36,48,0.08)");
    ctx.fillStyle = "#5f6b7a";
    ctx.font = "12px sans-serif";
    ctx.fillText(yFormatter(y), bounds.left - 42, py + 4);
  }
}

function drawHorizontal(ctx, x1, x2, y, color) {
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.moveTo(x1, y);
  ctx.lineTo(x2, y);
  ctx.stroke();
}

function drawVertical(ctx, x, y1, y2, color) {
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.moveTo(x, y1);
  ctx.lineTo(x, y2);
  ctx.stroke();
}

function mapX(value, min, max, bounds) {
  return bounds.left + ((value - min) / (max - min || 1)) * (bounds.right - bounds.left);
}

function mapY(value, min, max, bounds) {
  return bounds.bottom - ((value - min) / (max - min || 1)) * (bounds.bottom - bounds.top);
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
}

function meanOrZero(values) {
  return values.length ? mean(values) : 0;
}

function logistic(x) {
  return 1 / (1 + Math.exp(-x));
}

function randn() {
  let u = 0;
  let v = 0;
  while (u === 0) {
    u = Math.random();
  }
  while (v === 0) {
    v = Math.random();
  }
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function niceStep(range, targetTicks) {
  const rough = range / targetTicks;
  const power = 10 ** Math.floor(Math.log10(rough || 1));
  const normalized = rough / power;
  if (normalized < 1.5) {
    return power;
  }
  if (normalized < 3) {
    return 2 * power;
  }
  if (normalized < 7) {
    return 5 * power;
  }
  return 10 * power;
}

runSimulation();
