const express = require("express");
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT || 3000);
const MIN_CPU_M = 500;
const MIN_MEMORY_MI = 512;

const cpuRequestM = Number(process.env.CPU_REQUEST || 0);
const memoryRequestMi = Number(process.env.MEMORY_REQUEST || 0);

console.log("=== Kubernetes Resource Intensive Lab ===");
console.log(`Configured CPU request: ${cpuRequestM}m`);
console.log(`Configured memory request: ${memoryRequestMi}Mi`);
console.log(`Minimum required requests: ${MIN_CPU_M}m CPU, ${MIN_MEMORY_MI}Mi memory`);

if (cpuRequestM < MIN_CPU_M) {
  console.error(`[STARTUP FAILED] CPU request ${cpuRequestM}m is below minimum ${MIN_CPU_M}m.`);
  process.exit(1);
}
if (memoryRequestMi < MIN_MEMORY_MI) {
  console.error(`[STARTUP FAILED] Memory request ${memoryRequestMi}Mi is below minimum ${MIN_MEMORY_MI}Mi.`);
  process.exit(1);
}

let cpuWorker = null;
let retainedBuffers = [];
let memoryAllocatedMiB = 0;
let cpuTargetMillicores = 0;
let workerState = "stopped";

function startCpu(targetMillicores) {
  if (cpuWorker) {
    cpuWorker.postMessage({ type: "stop" });
    cpuWorker.terminate().catch(() => {});
  }
  cpuTargetMillicores = Math.max(0, Math.min(1000, Number(targetMillicores) || 0));
  cpuWorker = new Worker(path.join(__dirname, "cpu-worker.js"), {
    workerData: { targetMillicores: cpuTargetMillicores }
  });
  workerState = "starting";
  cpuWorker.on("message", (msg) => {
    if (msg.type === "started") {
      workerState = "running";
      console.log(`[CPU] Worker started; target approximately ${msg.targetMillicores}m (${msg.estimatedDutyCycle} duty cycle).`);
    }
    if (msg.type === "stopped") workerState = "stopped";
  });
  cpuWorker.on("error", (err) => {
    workerState = "error";
    console.error("[CPU] Worker error:", err.message);
  });
}

function allocateMemory(mib) {
  const amount = Math.max(0, Math.min(400, Number(mib) || 0));
  // Touch every page so the allocation is backed by resident memory, not just virtual address space.
  const chunkSize = 10 * 1024 * 1024;
  let remaining = amount * 1024 * 1024;
  while (remaining > 0) {
    const size = Math.min(chunkSize, remaining);
    const buffer = Buffer.alloc(size, 0xA5);
    retainedBuffers.push(buffer);
    remaining -= size;
  }
  memoryAllocatedMiB += amount;
  console.log(`[MEMORY] Retained ${amount}MiB; total retained ${memoryAllocatedMiB}MiB.`);
  return amount;
}

function releaseMemory() {
  const released = memoryAllocatedMiB;
  retainedBuffers = [];
  memoryAllocatedMiB = 0;
  if (global.gc) global.gc();
  console.log(`[MEMORY] Released ${released}MiB.`);
  return released;
}

function startDefaultWorkload() {
  const cpu = Number(process.env.CPU_TARGET_M || 300);
  const memory = Number(process.env.MEMORY_TARGET_MIB || 300);
  startCpu(cpu);
  if (memory > 0) allocateMemory(memory);
}

app.get("/", (_req, res) => {
  res.type("html").send(`
    <h1>Kubernetes Resource Intensive Lab</h1>
    <p>CPU worker: ${workerState}</p>
    <p>CPU target: ${cpuTargetMillicores}m</p>
    <p>Retained memory: ${memoryAllocatedMiB}Mi</p>
    <p>See <a href="/status">/status</a> for metrics.</p>
  `);
});

app.get("/health", (_req, res) => res.json({ status: "UP" }));

app.get("/status", (_req, res) => {
  const mem = process.memoryUsage();
  res.json({
    status: "UP",
    cpu: { targetMillicores: cpuTargetMillicores, workerState },
    memory: {
      targetMiB: memoryAllocatedMiB,
      rssMiB: +(mem.rss / 1024 / 1024).toFixed(1),
      heapUsedMiB: +(mem.heapUsed / 1024 / 1024).toFixed(1),
      externalMiB: +(mem.external / 1024 / 1024).toFixed(1)
    },
    host: { hostname: os.hostname(), uptimeSeconds: Math.floor(process.uptime()) }
  });
});

app.post("/workload/start", (req, res) => {
  const cpu = Number(req.query.cpuMillicores ?? req.body.cpuMillicores ?? 300);
  const memory = Number(req.query.memoryMiB ?? req.body.memoryMiB ?? 300);
  startCpu(cpu);
  const allocated = allocateMemory(memory);
  res.json({ message: "Workload started", cpuTargetMillicores: cpuTargetMillicores, memoryAllocatedMiB: allocated });
});

app.post("/workload/stop", (_req, res) => {
  if (cpuWorker) {
    cpuWorker.postMessage({ type: "stop" });
    cpuWorker.terminate().catch(() => {});
    cpuWorker = null;
  }
  workerState = "stopped";
  const released = releaseMemory();
  res.json({ message: "Workload stopped", memoryReleasedMiB: released });
});

app.post("/workload/memory/release", (_req, res) => {
  const released = releaseMemory();
  res.json({ message: "Memory released", memoryReleasedMiB: released });
});

const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(`HTTP server listening on port ${PORT}`);
  if (process.env.START_WORKLOAD !== "false") startDefaultWorkload();
});

function shutdown() {
  if (cpuWorker) cpuWorker.terminate().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
