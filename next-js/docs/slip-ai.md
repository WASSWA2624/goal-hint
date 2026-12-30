# Optional AI review for scheduled slips

## Authority and access

Local forecasts, abstentions, market identity, safety margins, odds, independent slip checks, claims and publication remain authoritative. This is a separate optional review after local qualification. It does not enable the older primary predictor, substitute prices, modify estimates or change manual and Tipster workflows. There is one publisher. Preview and ordinary local generation require no AI credential.

In **Admin → Settings → AI configuration** the owner can edit shared settings, override individual stage, model, reasoning and budget fields per verified country, and reset a country to inheritance. A shared off switch wins. GET and POST at `/api/admin/slip-ai` use the owner guard. A stale save returns 409. Restoring a prior version creates a new audited revision. Saving enabled assistance requires explicit approval and the unlimited-period checkbox is mandatory when either enabled global cap is blank. No model is automatically substituted.

Configure a dedicated project credential as `GOAL_HINT_SLIP_AI_KEY` only in private server profiles authorized for this work. Changing a secret or environment switch requires a rollout. The web profile needs the key only for its optional model-access check. The publisher needs a credential and both `GOAL_HINT_COUNTRY_PRICING=true` and `GOAL_HINT_WORKER_SETTINGS=true`. New settings are read on the next review and checked again before retry and acceptance. The test connection action queries the selected model's metadata subject to saved limits. It does not generate a response or prove completion access. No secret value appears in API responses. Never paste a credential into the prompt.

## Model contract

The reviewed catalogue includes [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) and [GPT-6 Sol](https://developers.openai.com/api/docs/models/gpt-6-sol). Both list Responses structured outputs and reasoning options none, low, medium, high, xhigh and max. Provider default omits the effort parameter. Rates below are USD per million tokens for standard short-context global text requests at review time.

| API ID | Input | Cached | Default cache write | Output |
| --- | ---: | ---: | ---: | ---: |
| gpt-6-luna | 0.10 | 0.01 | 0.125 | 0.50 |
| gpt-6-sol | 2.00 | 0.20 | 2.50 | 10.00 |

Recheck the model pages and [prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching) before funding or changing the catalogue. The two models are selectable without deployment. Adding an unreviewed model requires updating the server-validated catalogue. The [Batch API](https://developers.openai.com/api/docs/guides/batch) requires a 24-hour window. Selecting it therefore keeps the present 150-minute publication workflow local. No external batch job is created.

Settings start disabled with shadow selected, Luna, provider-default effort, 75 fixtures per group, limits of 32,000 input and 2,048 output tokens, eight seconds per request, no retries, one concurrent request, no daily ceiling and USD 10 monthly. Empty country caps add no extra limit. Zero blocks dispatch. Reviewed groups retain fixtures together and split to fit a conservative UTF-8 byte bound plus framing allowance. The review phase ends after at most 30 seconds or one minute before the publication deadline, whichever comes first. A timeout or invalid result leaves local search available. The worker accepts no tool calls, search, prose, provider arithmetic or probability adjustments.

For example, these synthetic columns describe one eligible pick. IDs are local to a request. The actual body includes a market dictionary, country, target, window start, band and constraints. Missing features serialize as null.

```json
{"fc":["fid","kickoffMinutes"],"f":[[1,60]],"pc":["id","fid","market","p","q","risk","odds","validated","effective","homeRate","awayRate","h2hRate"],"p":[[1,1,0,0.96,0.93,0.07,"2.10",150,20,0.94,0.91,null]]}
```

A valid response shape is `{"rank":[1],"slips":[]}`. The immutable digest binds the exact body, price evidence, occurrence, forecast IDs, target, date and configuration revisions. Duplicate or invented IDs invalidate a response. Correlated and out-of-band groups are removed. Remaining proposals enter the same bounded local search as additional candidates. Ranking is a late tie-break. No AI output bypasses the reservation or booking readback. Shadow never adds a booking. The normal local publisher continues independently.

## Accounting and evidence

A short database lock serializes revisions and maximum-cost reservations. All scopes share daily and monthly ceilings. Unsettled liabilities carry across both resets. Calendars use the saved billing zone. Changing zones changes which past charges fall in the current period. The maximum uses the default cache-write rate for every input token and full output. Ordinary input excludes cache reads and writes. Reasoning is already inside output. Synthetic usage of 120 input including 10 cache hits and 10 writes, plus 20 output including eight reasoning, costs USD 0.00002135 on Luna. This is a unit test, not metered production usage.

The ledger records stage, country, model, digest, revision, request state, maximum and measured cost where available. Identical successful requests can reuse validated anonymous IDs. Unknown billing retains the maximum pending operator reconciliation. A crashed request relinquishes concurrency after two minutes. The ledger does not reconcile independently with provider invoices. Billing changes, ambiguous timeouts, delayed reports and already dispatched work can limit budget guarantees. No request is sent to cancel a synchronous response after dispatch. Superseded responses are ignored. The dashboard aggregates request outcomes, excluding fallback before a reservation. Persistent failures stop the current group. A cross-run provider circuit breaker is pending.

No paid AI requests or measured provider tokens were used for qualification. There are no historical AI proposals to compare with local results. Model benefit, cost under live load, grouping optimality, feature ablation, real response latency, and calibration or win-rate improvement remain unverified. Keep assistance disabled pending a chronological matched shadow comparison and owner approval. Disable the master switch for rollback. Retain receipts and all additive schema while in-flight work is reconciled.
