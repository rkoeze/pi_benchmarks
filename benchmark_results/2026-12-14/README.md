# Pi revision comparison

2026-12-14 UTC · Roberts-MBP-2 · Darwin 25.6.0 arm64 (Apple M2 Pro) · Node v22.23.2 · faux/faux-1

## Prompt image · RPC timing without tools

Photon 0.3.4

100 prompts per fresh session, without tools or compaction. Changes compare median session time.

### No image (control)

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 0.079 | 0.078–0.082 | 0.0% | 1260.2 | 0.000 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 0.079 | 0.078–0.082 | -0.6% | 1267.4 | 0.000 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 0.72 | 1.05 | 0.63 | 1.30 | 0.75 | 0.99 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 0.72 | 1.08 | 0.63 | 1.27 | 0.78 | 1.07 |

[Full summary](image-rpc-prompt-timing-no-image/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-no-image/timing/trials.json)

### Image pass-through (below limit)

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 3.679 | 3.649–3.836 | 0.0% | 27.2 | 3.600 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 3.804 | 3.665–3.822 | 3.4% | 26.3 | 3.725 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 36.58 | 37.76 | 36.71 | 38.54 | 36.58 | 37.27 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 37.88 | 38.91 | 37.74 | 38.48 | 38.06 | 38.59 |

[Full summary](image-rpc-prompt-timing-below-limit/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-below-limit/timing/trials.json)

### Image pass-through (at pixel limit)

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 6.201 | 6.148–6.220 | 0.0% | 16.1 | 6.122 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 6.208 | 6.039–6.255 | 0.1% | 16.1 | 6.130 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 61.86 | 63.31 | 61.22 | 63.16 | 62.26 | 62.97 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 61.79 | 63.15 | 61.21 | 62.07 | 62.45 | 63.17 |

[Full summary](image-rpc-prompt-timing-at-limit/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-at-limit/timing/trials.json)

### One pixel over

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 72.645 | 71.924–74.471 | 0.0% | 1.4 | 72.565 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 47.214 | 45.706–48.534 | -35.0% | 2.1 | 47.135 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 723.73 | 734.54 | 720.64 | 731.20 | 729.93 | 732.93 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 456.59 | 532.07 | 455.98 | 529.36 | 459.29 | 462.09 |

[Full summary](image-rpc-prompt-timing-one-pixel-over/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-one-pixel-over/timing/trials.json)

### Moderate downscale

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 67.002 | 66.375–72.755 | 0.0% | 1.5 | 66.923 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 48.147 | 47.935–48.981 | -28.1% | 2.1 | 48.068 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 666.09 | 673.50 | 661.13 | 665.66 | 668.79 | 675.93 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 476.95 | 484.24 | 473.51 | 475.83 | 480.16 | 483.96 |

[Full summary](image-rpc-prompt-timing-moderate-downscale/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-moderate-downscale/timing/trials.json)

### Large downscale

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 131.309 | 131.083–131.502 | 0.0% | 0.8 | 131.229 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 112.485 | 112.118–112.929 | -14.3% | 0.9 | 112.406 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 1297.68 | 1309.79 | 1292.90 | 1302.36 | 1298.89 | 1309.70 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 1110.25 | 1119.12 | 1108.80 | 1115.70 | 1114.22 | 1123.07 |

[Full summary](image-rpc-prompt-timing-large-downscale/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-large-downscale/timing/trials.json)

### Byte limit only

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 15.221 | 15.137–15.306 | 0.0% | 6.6 | 15.142 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 13.610 | 13.570–13.712 | -10.6% | 7.3 | 13.532 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 148.23 | 154.39 | 144.05 | 147.02 | 153.23 | 159.14 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 131.93 | 138.96 | 127.58 | 131.11 | 137.42 | 141.96 |

[Full summary](image-rpc-prompt-timing-byte-limit-only/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-byte-limit-only/timing/trials.json)

### Repeated downsizing

| Pi | Completed / started | Median session (s) | Min–max (s) | Change vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | Median turns/s | Δ vs no image (s) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 166.544 | 165.857–169.802 | 0.0% | 0.6 | 166.464 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 164.319 | 161.694–166.763 | -1.3% | 0.6 | 164.240 |

| Pi | Median prompt p50 (ms) | Median prompt p95 (ms) | Median first-quarter p50 (ms) | Median first-quarter p95 (ms) | Median last-quarter p50 (ms) | Median last-quarter p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 1637.45 | 1655.22 | 1640.04 | 1652.25 | 1645.59 | 1663.01 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 1613.94 | 1640.10 | 1606.48 | 1615.78 | 1634.11 | 1648.14 |

[Full summary](image-rpc-prompt-timing-repeated-downsizing/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-timing-repeated-downsizing/timing/trials.json)

## Prompt image · peak RSS

Photon 0.3.4

One prompt per fresh process. Peak RSS is the process high-water mark at settlement. Negative changes mean less peak RAM.

### No image (control)

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 149.234 | 149.656 | 149.547–151.313 | 0.000 | 0.000 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 152.172 | 152.625 | 151.891–153.172 | 2.969 | 0.000 |

[Full summary](image-rpc-prompt-peak-rss-no-image/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-no-image/timing/trials.json)

### Image pass-through (below limit)

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 149.766 | 170.484 | 168.375–172.156 | 0.000 | 20.828 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 150.281 | 169.141 | 168.844–171.172 | -1.344 | 16.516 |

[Full summary](image-rpc-prompt-peak-rss-below-limit/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-below-limit/timing/trials.json)

### Image pass-through (at pixel limit)

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 148.828 | 193.625 | 193.156–193.969 | 0.000 | 43.969 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 148.938 | 194.453 | 192.938–195.688 | 0.828 | 41.828 |

[Full summary](image-rpc-prompt-peak-rss-at-limit/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-at-limit/timing/trials.json)

### One pixel over

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 149.094 | 233.891 | 232.984–240.313 | 0.000 | 84.234 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 149.047 | 232.000 | 230.906–232.469 | -1.891 | 79.375 |

[Full summary](image-rpc-prompt-peak-rss-one-pixel-over/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-one-pixel-over/timing/trials.json)

### Moderate downscale

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 149.313 | 263.797 | 263.469–266.313 | 0.000 | 114.141 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 149.219 | 254.313 | 253.922–255.547 | -9.484 | 101.688 |

[Full summary](image-rpc-prompt-peak-rss-moderate-downscale/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-moderate-downscale/timing/trials.json)

### Large downscale

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 148.938 | 428.641 | 427.844–443.641 | 0.000 | 278.984 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 148.625 | 422.688 | 421.344–433.953 | -5.953 | 270.063 |

[Full summary](image-rpc-prompt-peak-rss-large-downscale/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-large-downscale/timing/trials.json)

### Byte limit only

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 148.953 | 190.672 | 190.484–191.484 | 0.000 | 41.016 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 148.813 | 184.125 | 183.969–189.688 | -6.547 | 31.500 |

[Full summary](image-rpc-prompt-peak-rss-byte-limit-only/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-byte-limit-only/timing/trials.json)

### Repeated downsizing

| Pi | Completed / started | Median ready (MiB) | Median peak (MiB) | Min–max peak (MiB) | Δ vs fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) (MiB) | Δ vs no image (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| fa1dfe54714cb1f59a5d53d2fc84cbf3d9735e00 (main) | 5/5 | 148.453 | 393.344 | 392.203–393.984 | 0.000 | 243.688 |
| f4e6b6e9fdf46f4736577f4e216e41ef64a00edf (image encoding PR) | 5/5 | 149.172 | 330.656 | 330.484–332.438 | -62.688 | 178.031 |

[Full summary](image-rpc-prompt-peak-rss-repeated-downsizing/timing/summary.md) · [Trials (JSON)](image-rpc-prompt-peak-rss-repeated-downsizing/timing/trials.json)
