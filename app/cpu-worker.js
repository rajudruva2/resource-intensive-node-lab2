const { parentPort, workerData } = require("node:worker_threads");
const { performance } = require("node:perf_hooks");

const target = Math.max(0, Math.min(1000, Number(workerData.targetMillicores) || 300));
const periodMs = 100;
const busyMs = periodMs * target / 1000;
let running = true;
let iterations = 0;

parentPort.on("message", (message) => {
  if (message && message.type === "stop") running = false;
});

function runCycle() {
  if (!running) {
    parentPort.postMessage({ type: "stopped", iterations });
    return;
  }

  const cycleStart = performance.now();
  const busyUntil = cycleStart + busyMs;

  // Do real CPU work during the configured portion of each 100ms cycle.
  while (running && performance.now() < busyUntil) {
    // Integer mixing / arithmetic keeps the CPU busy without external libraries.
    iterations = (iterations + 1) | 0;
    iterations = Math.imul(iterations ^ (iterations >>> 13), 0x5bd1e995);
  }

  const elapsed = performance.now() - cycleStart;
  const sleepMs = Math.max(0, periodMs - elapsed);
  setTimeout(runCycle, sleepMs);
}

parentPort.postMessage({
  type: "started",
  targetMillicores: target,
  estimatedDutyCycle: `${(target / 10).toFixed(0)}%`
});
runCycle();
