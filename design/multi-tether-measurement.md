# Multi-tether (bonded multi-NIC) download — measured on the dev build

Date: 2026-11-11. Machine: this box (AMD 5600X, two live Ethernet adapters).
Build under test: the **dev** app (`target/debug/sucr.exe`, its own identity
`app.sucr.dev`, data root `%APPDATA%\Sucr Dev`). Release exe equivalent size
4 760 576 B. Drive for the files: D: (SATA HDD).

## Question

Does Sucr's network bonding actually raise end-to-end throughput above the
best single path, and does the second adapter genuinely carry bytes? This is
the real-internet, multi-NIC measurement. When written (2026-11-11) the
published README benchmark was loopback-only and did **not** contain this.
**Update, same day: the owner ruled "Update the tethered result to github
readme", so these figures are now published on the public README (commit
`ca06dbd`) under "Multi-tether, over the real internet".** Unit note for
reconciliation: this record states the medians in decimal MB/s (21.58 bonded /
18.84 baseline, from 374 682 911 B ÷ median elapsed); the README states the same
measurement in MiB/s (≈ 20.6 / ≈ 18.0) to match its loopback table. The +14.6 %
ratio is identical under either unit.

## What bonding is (from source, not assumption)

- `ipc.rs:2087 bond_routes()` = enabled networks ∩ live adapters; the OS
  default route is kept as a last resort. **If fewer than two routes survive,
  the job runs unbonded on `Route::default_route()`** (`ipc.rs:2112-2113`).
  So "one adapter enabled" is the honest single-path baseline; "both enabled"
  is the bonded case.
- `job.rs:42 BondPolicy` default **Dynamic** = `(worker + attempt) % count` —
  the balancer is throughput-aware, not equal-split.
- `engine/bond.rs`: a route binds the socket **source address** to the adapter
  (`socket2`), which selects the egress interface without admin rights.
- Streams: adaptive ramp (start 8 → up to 32). Both legs run the identical
  engine config; the **only** variable is route count (one vs two adapters).

## Method

Harness [scratch/tether-leg.mjs](../scratch/tether-leg.mjs) drives the running
dev app over CDP (`--remote-debugging-port 9361`) through the real renderer
surface `window.sucr.*` (`network.setEnabled`, `download.add/start/get/map`).
For each leg it sets adapter state, adds a download, starts it, polls the app's
own row to a terminal status, and reads elapsed from the app's
`finishedAt - startedAt` (the measured window excludes on-disk hashing).

- Target: `https://download.sysinternals.com/files/SysinternalsSuite.zip`
  (answers 206 to Range; total **374 682 911 B**).
- Baseline: Ethernet (100 Mbps, metric 35) **disabled**; Ethernet 3 (metric 25,
  the OS default) enabled → 1 route → unbonded default path.
- Bonded: both Ethernet adapters enabled → 2 routes → dynamic bond.
- Rotation: 3 passes each, interleaved bonded/baseline to average out
  time-of-day drift. Integrity: sha256 of every completed file.

## Results

| leg | mode     | elapsed ms | MB/s | streams | attribution (bytes by adapter) |
|-----|----------|-----------:|-----:|--------:|--------------------------------|
| b1  | bonded   | 17 006     | 22.03 | 9      | Ethernet 3 274 019 615 + Ethernet 100 663 296 |
| a1  | baseline | 19 874     | 18.85 | 10     | Ethernet 3 374 682 911 (single path) |
| b2  | bonded   | 17 360     | 21.58 | 10     | Ethernet 3 290 796 831 + Ethernet 83 886 080 |
| a2  | baseline | 19 892     | 18.84 | 10     | Ethernet 3 374 682 911 |
| b3  | bonded   | 19 091     | 19.63 | 10     | Ethernet 3 274 019 615 + Ethernet 100 663 296 |
| a3  | baseline | 20 265     | 18.49 | 10     | Ethernet 3 374 682 911 |

**Medians** (3 passes each):
- Bonded: elapsed **17 360 ms**, **21.58 MB/s**.
- Baseline: elapsed **19 892 ms**, **18.84 MB/s**.
- Bonding gain: **+14.6 %** throughput (median), 19 892 / 17 360 = 1.146×.

**Distributions do not overlap:** the slowest bonded pass (19.63 MB/s) is still
faster than the fastest baseline pass (18.85 MB/s). Every bonded leg beat every
baseline leg.

**Both links genuinely carried bytes** in every bonded pass: the second
adapter (Ethernet, 100 Mbps) moved 22–27 % of the file (83.9–100.7 MiB, on
whole-block boundaries); the rest rode Ethernet 3. In every baseline pass the
second adapter was off and all 374 682 911 B came down one path.

**Integrity:** all six files hashed **identical**
`sha256 = e7f49d1f4477e416b3051636dc44929b20ae025b46a1ee4cd8c1f1e869af6ae6`,
size 374 682 911 B each. Bonding assembled a multi-source file byte-for-byte
equal to the single-source file — no corruption, no missing/duplicated blocks.

## Reading

- The two paths are largely independent links (earlier bound-socket controls:
  Ethernet ≈ 11.7 MB/s, Ethernet 3 ≈ 17.6 MB/s; combined ≈ 23.4 MB/s), so
  bonding has headroom. The measured +14.6 % is consistent with that: the bond
  tops up the fast link with the slower one's spare capacity, and the dynamic
  policy avoids over-feeding the 100 Mbps link (it takes the minority share).
- This is **not** a "Sucr vs another app" claim. No other download manager is
  on this box. The baseline is Sucr restricted
  to one path, which is what a single-connection manager effectively is.

## Caveats / limits

- `writer:` this harness (scratch/tether-leg.mjs) over the running dev app.
  `predicate:` a bonded pass whose attribution showed one network, or a
  baseline pass that split across two, would falsify the bond engagement;
  neither happened. `evidence-noun:` the table above + the six sha256 digests.
- Single machine, single internet target, this box's two Ethernet links; a
  different link mix (e.g. a slower second NIC, or a server that caps
  per-connection) would change the magnitude, possibly to ~0 or negative if the
  second path is worse than idle noise. The sign is robust here, the exact %
  is box-specific.
- Debug build, so per-byte CPU work is higher than release; it was not the
  bottleneck (streams ramped and completed normally), but the absolute MB/s is
  the network floor, not a release-only ceiling.
