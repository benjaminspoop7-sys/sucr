# Engine speed — Mister Download Manager comparison and the fsync fix

Date: 2026-11-10. Scope: the Dev engine only (`D:\RE\Sucr\app`, identity
`app.sucr.dev`); the installed Alpha at `C:\Users\Benjamin\AppData\Local\Sucr`
was never touched (stat before and after: 4 757 504 B, mtime 2026-11-10
11:32:50). No Alpha rebuild was made — per the standing rule, changes stay in
Dev until the user pushes a build manually.

Comparison target: [Mister Download Manager](https://github.com/anefzaoui/misterdownloadmanager)
v0.5.2 portable CLI, cloned to `D:\RE\misterdownloadmanager`. Harness:
`scratch/compare-mdm.mjs` — rotated AB/BA pairs, 1 warmup + 6 measured per
scenario per app, Job Object containment, validation outside the timers
(Sucr: internal exact-byte assertion; MDM: size + streamed SHA-256). Fixture:
`scratch/block-probe-server.mjs`, loopback, deterministic payload. The harness
sets `TEMP`/`TMP` to a D:-drive work dir, so the fixture DB and staging live on
the data drive — a SATA HDD on this box. That placement is what exposed the
defect below.

## 1. Baseline (run `mdm-bench-2026-11-10T17-08-44-107Z-czfhkX`, 6 trials each)

| Scenario | Payload | Sucr median | MDM median |
|---|---|---|---|
| ranges-1 | 256 MiB, 1 stream | 5.668 s | 3.002 s |
| ranges-8 | 256 MiB, 8 streams | 7.647 s | 3.252 s |
| paced-1 | 32 MiB, 4 MiB/s per request | 8.800 s | 8.502 s |
| paced-8 | 32 MiB, 8 streams | 2.512 s | 2.002 s |
| norange-8 | 32 MiB, no Range | 4.779 s | 4.501 s |

Re-run before the fix (`mdm-bench-2026-11-10T17-48-10-168Z-3K1Z6w`) reproduced
ranges-1 at ≈5.6 s, so the gap was stable, not a one-off.

## 2. Diagnosis — two falsified hypotheses, then the real cause

Approved direction (user "Do it"): "make block size adaptive to measured
speed — or stream blocks without a new request per block — then re-run this
same harness to verify the gain before any Alpha rebuild." The investigation
honestly deviated from that wording: the evidence redirected the fix.

- **Falsified #1 — per-block HTTP boundary cost.** Instrumented workers and
  the fixture showed server gaps ≈0.7 ms and `fetch_block` 4.5–18 ms; a
  256 MiB / 32-block job's workers were active only ≈416 ms total while the
  fetch phase took 6.69 s. Also, `adaptive_block()` already exists
  (`engine/job.rs`, called at the plan site) — the first approved option was
  already shipped. Large-block control runs (runs `-17-17-47…` and
  `-17-20-10…`) did not remove the gap.
- **Falsified #2 — "the coordinator's SQLite writes are always the cost."**
  A clean probe with `TEMP` on the C: NVMe showed only ≈334 ms of DB time and
  1.16 s total. The cost is real but drive-conditional.
- **Confirmed root cause.** `db::open()` set WAL but left `synchronous` at
  SQLite's default FULL, so every autocommit fsynced the WAL. A 256 MiB /
  32-block job makes ≈150 ledger autocommits (attempt INSERT/UPDATE, usage
  booking, 150 ms progress flushes, history events). On the D: HDD each flush
  costs ≈30–45 ms. Phase timers on the HDD (probe `phase-probe-iTpdWN`):
  coordinator loop 5.30 s = claim 991 ms + attempt 2 047 ms + flush 2 262 ms,
  inside a 6.58 s fetch phase. Workers are free-running (atomic claims,
  unbounded channel), finish in ≈0.4 s, and the coordinator drains the
  backlog serialized behind the platter. The harness puts `TEMP` on D:, which
  is why it reproduced the slowdown while a C:-temp probe did not.

Evidence dirs: `scratch/phase-probe-iTpdWN` (HDD, before), `phase-probe-7VXFbT`,
`phase-probe-NB5m3V`, `phase-probe-qPrRx1` (HDD, after: 1.37 / 1.117 / 1.119 s,
coordinator DB ≈7 ms). Runner: `scratch/phase-run.mjs` (its `SUCR_PHASES`
parsing is inert now that instrumentation is removed; it still works as a
plain bench runner).

## 3. The fix — one pragma

`app/src-tauri/src/db.rs`, in `open()` right after the WAL check:

```rust
conn.pragma_update(None, "synchronous", "NORMAL")
```

WAL's standard pairing. Durability trade, stated plainly: commits survive a
process crash; a **power loss** can drop the newest commits but never corrupts
the database. A resumed job re-verifies its bytes anyway (byte-sample check),
so a dropped tail commit costs a re-fetch of at most the unflushed window, not
a wrong file. Regression assertion added to `creates_schema_v4_in_wal`:
`PRAGMA synchronous` must read 1 (NORMAL), with a message naming this defect.

All temporary instrumentation was removed afterwards: `engine/job.rs` was
restored byte-exact to HEAD (`git diff` empty; `SUCR_PHASE`/`SUCR_W`/`SUCR_C`
scan = 0 hits). The only product-path change is the pragma; the +48 lines in
`engine/job/tests.rs` are the `external_speed_benchmark` harness test
(`#[ignore]`, loopback-only URL guard), kept as reusable infrastructure.

## 4. Verification (run `mdm-bench-2026-11-10T17-56-37-260Z-N2Cbwz`)

Same harness, same fixture, 6 rotated measured pairs per scenario, every
trial validated (exact bytes for Sucr, size + SHA-256 for MDM).

| Scenario | Baseline Sucr | Fixed Sucr | Change | MDM (same run) |
|---|---|---|---|---|
| ranges-1 | 5.668 s | **1.115 s** | 5.1× faster | 3.002 s |
| ranges-8 | 7.647 s | **0.866 s** | 8.8× faster | 3.501 s |
| paced-1 | 8.800 s | 8.383 s | −4.7 % (no regression) | 8.501 s |
| paced-8 | 2.512 s | 1.374 s | −45 % (no regression) | 2.002 s |
| norange-8 | 4.779 s | 4.278 s | −10 % (no regression) | 4.501 s |

Sucr is now faster than MDM on all five scenarios. Paced legs are
server-throttled, so their floor is the fixture's pacing, not the engine —
they confirm the fix did not slow the throttle-bound paths.

Timer asymmetry, disclosed: Sucr's internal elapsed includes the publish-time
SHA-256 auto-verify of the whole file (≈0.6–0.9 s for 256 MiB); MDM's
`done.seconds` is transfer-only and uses 500 ms completion polling. The
comparison is therefore conservative in MDM's favour, and Sucr still wins.
Loopback + deterministic payload limit generalisation to real links.

## 5. Gates

- Full release suite, single-threaded: **246 passed; 0 failed; 9 ignored**
  (53.16 s), including the new `synchronous` assertion.
- Instrumentation removed; `engine/job.rs` identical to HEAD.
- Installed Alpha untouched: 4 757 504 B, mtime 2026-11-10 11:32:50, before
  and after. Tray-resident dev process (PID 21036, `target/debug/sucr.exe`)
  left running — it holds the debug exe, not the release one.
- Release product exe relinked with the fix; size measured with `stat`
  (never a hash): see §6.

## 6. Size gate

`cargo build --release` relinked the product exe with the fix (the tray
process holds `target/debug/sucr.exe`, so the release file was free):
**4 760 576 B** (was 4 758 528 B → **+2 048 B**), measured with `stat`,
mtime 2026-11-10 23:36:30. Ceiling 5 242 880 B → headroom **482 304 B**.
The relinked exe was not launched as a gate here — the acceptance evidence is
the test binary built from the same fixed source (suite + harness above);
the next Dev launch picks it up.