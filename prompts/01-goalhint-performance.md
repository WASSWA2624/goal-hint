# GoalHint Performance Optimization Prompt

Act as a senior Next.js performance engineer. **Audit the actual GoalHint code and deployment configuration, then implement verified improvements**—not just recommendations.

**Context:** GoalHint uses Next.js for its UI and backend, with Flutter shells rendering the web app on Android, iOS, macOS, Linux and Windows. Production runs on an Ubuntu VPS with **12 CPU cores, 24 GB RAM, and 500 GB SSD**.

**Goal:** Fast, smooth, real-time interactions; efficient use of CPU, memory, database, and API resources; reliable scaling. **Preserve the current UI design, features, access rules, prediction accuracy, slip behavior, and payment security.**

## Execution order and coordination

**Step 01 of 04 — run first.** No screenshots will be provided. Inspect the actual repository, relevant implementation documentation, configuration, and observable app behavior; verify assumptions against code. This step establishes the measured performance, navigation, caching, worker, and real-time foundation. **Step 02** will reuse or extend the proven data-fetching, pagination, and live-update mechanisms for its specific admin/UI requirements; do not introduce competing event channels or parallel infrastructure. **Steps 03 and 04** handle market display and filtering respectively.

Keep this step within its performance scope. In particular, do not pre-implement the specific UI redesigns, market-label changes, or market-filter controls requested by later steps. Preserve their ability to build on the implemented optimizations without rewriting them. Record any architectural decisions and interfaces that later steps should reuse.

## Required work

1. **Audit and measure first.** Inspect existing code, dependencies, database queries, caching, scheduled jobs, workers, process management, and Flutter WebView navigation. Inventory all tasks and classify each as UI, request/response, I/O-bound, CPU-bound, or scheduled. Record baseline page/navigation delays, API latency, CPU/RAM usage, database load, and external API usage. Identify root causes; do not assume missing functionality.
2. **Eliminate unnecessary reloads.** Keep shared Next.js layouts and Flutter WebViews mounted during internal navigation. Use client-side routing, prefetching, appropriate loading states, request deduplication, and cached data. Prevent blank flashes and unnecessary component remounts or full-page refreshes.
3. **Implement targeted real-time updates.** For relevant changes (such as new users, verified payments, subscription status, and live match data), reuse an existing suitable mechanism or implement authenticated, shared SSE where justified. Update only affected UI data/cache; handle reconnects and missed-event resynchronization. Do not expose private events or refresh entire pages.
4. **Optimize jobs and CPU usage.** Identify independent tasks suitable for safe parallelism. Use background workers/processes for genuinely expensive or scheduled work; keep ordinary asynchronous I/O efficient. Introduce or adjust queues and schedulers only where needed. Prevent duplicate jobs with atomic claiming/idempotency, apply bounded concurrency, retries/backoff, and respect API-Football rate limits. **Do not equate 12 cores with 12 workers or maximize worker count blindly.**
5. **Optimize backend and storage.** Improve proven database bottlenecks using query analysis, appropriate indexes, efficient connection management, batching, and measured caching with correct invalidation. Avoid redundant API calls. Maintain transactional correctness, especially for payment verification and subscription activation.
6. **Test and deploy safely.** Check functional regressions, authorization, payment idempotency, prediction/slip correctness, worker recovery, and reconnect behavior. Load-test representative traffic; compare before/after latency, throughput, CPU, RAM, and error rates. Validate in **staging first**; prepare production deployment only after successful verification and approval. Respect the existing deployment and backup policies.

## Deliverables

- A concise findings report: task/process inventory, measured bottlenecks, and chosen fixes.
- Implemented, minimal code/configuration changes with tests and deployment instructions.
- Before/after metrics, remaining risks, and any changes requiring approval.

**Rules:** Prefer the simplest effective design. Reuse existing infrastructure when suitable. Do not add services, workers, libraries, migrations, or UI changes without a demonstrated need. Never sacrifice correctness or security for speed.
