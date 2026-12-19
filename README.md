# Resource Intensive Node.js Kubernetes Lab

A real workload generator for teaching Kubernetes CPU requests/limits, memory requests/limits, scheduling, throttling and OOMKilled behavior.

## What it does

- Starts a CPU worker thread by default. It performs arithmetic continuously for a configurable fraction of each 100ms cycle. The default target is approximately 300m (0.3 CPU core).
- Allocates and touches 300MiB of Buffers by default, then retains them so the memory is resident.
- Exposes `/status`, `/health`, and workload control endpoints.
- Validates Kubernetes resource requests at startup: minimum 500m CPU and 512Mi memory.
- The default Deployment requests 500m CPU / 512Mi memory and limits CPU to 1 core / memory to 512Mi.

> Actual observed CPU and RSS vary with node contention, runtime, cgroup throttling, and sampling interval. The CPU target is approximate, not a hard guarantee. Memory RSS includes Node.js runtime overhead, so expect somewhat more than the configured retained Buffer size.

## Build and push

Replace `YOUR_DOCKERHUB_USERNAME` in `k8s/deployment.yaml`.

```bash
docker build -t YOUR_DOCKERHUB_USERNAME/resource-intensive-node-lab:v1 .
docker login
docker push YOUR_DOCKERHUB_USERNAME/resource-intensive-node-lab:v1
```

## Deploy

```bash
kubectl apply -f k8s/namespace.yaml
kubectl apply -f k8s/deployment.yaml
kubectl apply -f k8s/service.yaml
kubectl get pods -n resource-lab -w
```

Observe actual consumption (requires Metrics Server):

```bash
kubectl top pod -n resource-lab
kubectl top pod -n resource-lab --containers
```

Check app-level memory and worker state:

```bash
kubectl port-forward svc/workload-lab 3000:3000 -n resource-lab
curl http://localhost:3000/status
```

## Change workload size

Edit Deployment environment variables:

- `CPU_TARGET_M`: approximate CPU target in millicores (default `300`; max `1000`).
- `MEMORY_TARGET_MIB`: retained Buffer memory in MiB (default `300`; max `400`).

Then apply:

```bash
kubectl apply -f k8s/deployment.yaml
kubectl rollout status deployment/workload-lab -n resource-lab
```

## Control endpoints

```bash
# Set CPU target to approximately 300m and retain another 300Mi.
curl -X POST "http://localhost:3000/workload/start?cpuMillicores=300&memoryMiB=300"

# Inspect application metrics.
curl http://localhost:3000/status

# Stop CPU worker and release retained memory.
curl -X POST http://localhost:3000/workload/stop
```

## Student exercises

1. Keep requests at 500m / 512Mi. Observe CPU and memory with `kubectl top`.
2. Reduce CPU request below 500m. The application exits during startup validation (CrashLoopBackOff).
3. Restore CPU request, reduce memory request below 512Mi. The application exits during startup validation.
4. Set CPU limit to `100m`, keep CPU target at `300`. The process should remain alive but CPU use is throttled; it does not necessarily crash.
5. Set memory limit below the app's real RSS requirement. The container may be OOMKilled. This is a real memory-limit failure, distinct from startup validation.
6. Set requests beyond the worker's remaining allocatable CPU or memory. The Pod remains Pending with FailedScheduling events.

## Important distinctions

- Requests affect scheduling; they do not cause the container to consume that amount.
- CPU limits throttle CPU; low CPU limits do not normally cause a process to exit.
- Memory limits are enforced; exceeding the limit can result in OOMKilled.
- The startup request validation is an intentional teaching feature. It demonstrates an application-level failure when the declared requests are below the app's stated minimum.
