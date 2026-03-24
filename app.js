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
  "liveTraceCount",
  "playbackSpeed",
];

const controls = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
const outputs = Object.fromEntries(ids.map((id) => [id, document.querySelector(`output[for="${id}"]`)]));

const summaryGrid = document.getElementById("summaryGrid");
const promptList = document.getElementById("promptList");
const liveStatus = document.getElementById("liveStatus");
const trajectoryCanvas = document.getElementById("trajectoryCanvas");
const satCanvas = document.getElementById("satCanvas");
const confidenceCanvas = document.getElementById("confidenceCanvas");

const startLiveButton = document.getElementById("startLiveButton");
const pauseLiveButton = document.getElementById("pauseLiveButton");
const resetLiveButton = document.getElementById("resetLiveButton");
const runButton = document.getElementById("runButton");

let scheduleToken = null;
let latestAnalytics = null;
let liveSimulation = null;
let animationFrame = null;
let previousFrameTime = null;

for (const [id, input] of Object.entries(controls)) {
  input.addEventListener("input", () => {
    updateOutput(id);
    scheduleRefresh();
  });
  updateOutput(id);
}

runButton.addEventListener("click", () => refreshSimulation({ autoplay: true }));
startLiveButton.addEventListener("click", startLiveAnimation);
pauseLiveButton.addEventListener("click", pauseLiveAnimation);
resetLiveButton.addEventListener("click", () => resetLiveSimulation(false));

function scheduleRefresh() {
  window.clearTimeout(scheduleToken);
  scheduleToken = window.setTimeout(() => refreshSimulation({ autoplay: false }), 120);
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
    liveTraceCount: value.toFixed(0),
    playbackSpeed: `${value.toFixed(2)}x`,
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
    liveTraceCount: Number(controls.liveTraceCount.value),
    playbackSpeed: Number(controls.playbackSpeed.value),
  };
}

function refreshSimulation({ autoplay }) {
  const params = readParams();
  latestAnalytics = {
    params,
    trials: simulateTrials(params, params.trialCount, params.boundary),
    satCurve: buildSatCurve(params),
    confidenceCurve: buildConfidenceCurve(params),
  };

  renderSummary(latestAnalytics.trials, params);
  renderPrompts(params, latestAnalytics.trials);
  drawSatPlot(satCanvas, latestAnalytics.satCurve);
  drawConfidencePlot(confidenceCanvas, latestAnalytics.confidenceCurve);
  resetLiveSimulation(autoplay);
}

function resetLiveSimulation(autoplay) {
  pauseLiveAnimation();
  const params = latestAnalytics?.params ?? readParams();
  liveSimulation = createLiveSimulation(params);
  drawTrajectoryPlot(trajectoryCanvas, liveSimulation, params);
  renderLiveStatus(liveSimulation, params);
  if (autoplay) {
    startLiveAnimation();
  }
}

function startLiveAnimation() {
  if (!liveSimulation) {
    resetLiveSimulation(false);
  }
  if (liveSimulation.finished || liveSimulation.agents.every((agent) => agent.finished)) {
    liveSimulation = createLiveSimulation(readParams());
  }
  if (animationFrame !== null) {
    return;
  }
  liveSimulation.running = true;
  previousFrameTime = null;
  animationFrame = window.requestAnimationFrame(stepAnimationFrame);
}

function pauseLiveAnimation() {
  if (animationFrame !== null) {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }
  if (liveSimulation) {
    liveSimulation.running = false;
  }
}

function stepAnimationFrame(timestamp) {
  if (!liveSimulation) {
    pauseLiveAnimation();
    return;
  }
  if (previousFrameTime === null) {
    previousFrameTime = timestamp;
  }

  const realDeltaMs = Math.min(50, timestamp - previousFrameTime);
  previousFrameTime = timestamp;
  liveSimulation.accumulatorMs += realDeltaMs * liveSimulation.params.playbackSpeed;

  while (liveSimulation.accumulatorMs >= liveSimulation.params.dtMs && !liveSimulation.finished) {
    liveSimulation.accumulatorMs -= liveSimulation.params.dtMs;
    advanceLiveSimulation(liveSimulation);
  }

  drawTrajectoryPlot(trajectoryCanvas, liveSimulation, liveSimulation.params);
  renderLiveStatus(liveSimulation, liveSimulation.params);

  if (liveSimulation.finished) {
    pauseLiveAnimation();
    return;
  }

  animationFrame = window.requestAnimationFrame(stepAnimationFrame);
}

function createLiveSimulation(params) {
  const agents = Array.from({ length: params.liveTraceCount }, (_, index) => createAgent(params, index));
  return {
    params,
    agents,
    elapsedMs: 0,
    accumulatorMs: 0,
    finished: false,
    running: false,
  };
}

function createAgent(params, index) {
  const truth = Math.random() < 0.5 ? -1 : 1;
  const driftScale = Math.max(0.05, 1 + params.driftVar * randn());
  const drift = truth * params.driftMean * driftScale;
  const x0 = params.boundary * params.startingBias;
  return {
    id: index,
    truth,
    driftScale,
    drift,
    x: x0,
    tMs: 0,
    choice: null,
    correct: null,
    finished: false,
    path: [{ t: 0, x: x0 }],
  };
}

function advanceLiveSimulation(simulation) {
  const { params } = simulation;
  const dt = params.dtMs / 1000;
  simulation.elapsedMs += params.dtMs;

  simulation.agents.forEach((agent) => {
    if (agent.finished) {
      return;
    }

    agent.x += agent.drift * dt + params.noiseSigma * Math.sqrt(dt) * randn();
    agent.tMs += params.dtMs;
    agent.path.push({ t: agent.tMs / 1000, x: agent.x });

    if (Math.abs(agent.x) >= params.boundary) {
      agent.x = Math.sign(agent.x || agent.truth) * params.boundary;
      agent.choice = Math.sign(agent.x) || 1;
      agent.correct = agent.choice === agent.truth;
      agent.finished = true;
      agent.path[agent.path.length - 1] = { t: agent.tMs / 1000, x: agent.x };
    }
  });

  if (
    simulation.elapsedMs >= params.maxTimeMs ||
    simulation.agents.every((agent) => agent.finished)
  ) {
    simulation.finished = true;
    simulation.agents.forEach((agent) => {
      if (!agent.finished) {
        agent.x = Math.sign(agent.x || agent.truth) * params.boundary;
        agent.choice = Math.sign(agent.x) || 1;
        agent.correct = agent.choice === agent.truth;
        agent.finished = true;
        agent.path.push({ t: params.maxTimeMs / 1000, x: agent.x });
      }
    });
  }
}

function renderLiveStatus(simulation, params) {
  const decided = simulation.agents.filter((agent) => agent.finished);
  const correct = decided.filter((agent) => agent.correct).length;
  const undecided = simulation.agents.length - decided.length;
  const statusItems = [
    `time ${simulation.elapsedMs.toFixed(0)} / ${params.maxTimeMs.toFixed(0)} ms`,
    `decided ${decided.length}/${simulation.agents.length}`,
    `correct ${correct}`,
    `undecided ${undecided}`,
    simulation.finished ? "state finished" : simulation.running ? "state running" : "state paused",
  ];

  liveStatus.innerHTML = statusItems.map((item) => `<span class="status-chip">${item}</span>`).join("");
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

    while (time < maxTime && Math.abs(x) < boundary) {
      x += drift * dt + params.noiseSigma * Math.sqrt(dt) * randn();
      time += dt;
    }

    if (Math.abs(x) < boundary) {
      x = Math.sign(x || truth) * boundary;
    }

    const choice = Math.sign(x) || 1;
    const correct = choice === truth;
    const decisionState = x;
    const decisionTime = Math.min(time, maxTime);
    let delayedState = decisionState;
    let extraTime = 0;

    while (extraTime < pipelineTime) {
      delayedState += drift * dt + params.noiseSigma * Math.sqrt(dt) * randn();
      extraTime += dt;
    }
    const pipelineEvidence = delayedState - decisionState;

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
      decisionState,
      delayedState,
      immediateConfidence,
      delayedConfidence,
      immediateBin: confidenceToBin(immediateConfidence, params.confidenceBins),
      delayedBin: confidenceToBin(delayedConfidence, params.confidenceBins),
    });
  }

  return trials;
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
    params.noiseSigma ** 2 * effectiveTime +
    params.driftVar ** 2 * params.driftMean ** 2 * effectiveTime ** 2 +
    params.metaNoise ** 2;
  const evidenceTerm = (2 * params.driftMean * driftScale * signedState) / Math.max(variance, 1e-6);
  const pipelineTerm = (2 * params.driftMean * driftScale * choice * pipelineEvidence) / Math.max(variance, 1e-6);
  return logistic(evidenceTerm + pipelineTerm + params.metaNoise * randn());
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
    "Press Start and pause mid-run. Which traces look close to the upper or lower bound, and what would you predict about their eventual confidence?",
    "Raise the boundary while keeping drift fixed. Why does accuracy usually improve while response time gets longer?",
    "Increase within-trial diffusion noise. Which plot changes first: the live traces, the SAT curve, or the confidence panel?",
    `Set pipeline evidence near 0 ms, then compare it with ${Math.max(100, params.pipelineMs).toFixed(0)} ms. Does confidence on error trials move in the same direction?`,
    `Current mean error confidence is ${delayedError.toFixed(2)} delayed vs ${immediateError.toFixed(2)} immediate. Which model ingredient explains the gap?`,
  ];

  promptList.innerHTML = promptItems.map((item) => `<p class="prompt">${item}</p>`).join("");
}

function drawTrajectoryPlot(canvas, simulation, params) {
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

  const nowX = mapX(simulation.elapsedMs, 0, maxTime, bounds);
  drawVertical(ctx, nowX, bounds.top, bounds.bottom, "rgba(196,106,44,0.35)");

  simulation.agents.forEach((agent, index) => {
    ctx.beginPath();
    ctx.lineWidth = index === 0 ? 2.5 : 1.4;
    ctx.strokeStyle = agent.finished
      ? agent.correct
        ? "rgba(12,124,89,0.6)"
        : "rgba(175,59,59,0.6)"
      : "rgba(15,93,125,0.45)";

    agent.path.forEach((point, pointIndex) => {
      const x = mapX(point.t * 1000, 0, maxTime, bounds);
      const y = mapY(point.x, -yMax, yMax, bounds);
      if (pointIndex === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();

    const finalPoint = agent.path[agent.path.length - 1];
    const px = mapX(finalPoint.t * 1000, 0, maxTime, bounds);
    const py = mapY(finalPoint.x, -yMax, yMax, bounds);
    ctx.beginPath();
    ctx.fillStyle = agent.finished ? (agent.correct ? "#0c7c59" : "#af3b3b") : "#c46a2c";
    ctx.arc(px, py, 3.6, 0, Math.PI * 2);
    ctx.fill();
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

refreshSimulation({ autoplay: true });
