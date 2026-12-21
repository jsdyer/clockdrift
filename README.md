# Clock Drift

[Measure the drift of a Raspberry Pi or computer](https://coolcode.ca/clockdrift/) using a local CSV log. The page starts with a deterministic simulation. Click the graph or use the reading slider to inspect all measurements, including delay and temperature when present.

<!-- coolcode:guide -->
Try the three-day clock correction example. A jump interrupts the drift estimate. Select the interval after the last jump to measure the new trend, or drop in your own CSV log. Positive offset means the device is ahead of the reference.
<!-- /coolcode:guide -->

## Collect a week of readings

Download [clock_logger.py](https://coolcode.ca/clockdrift/clock_logger.py) and review it before running. It uses Python 3.9+ and the standard library. You can run it from an ordinary user account.

```sh
python3 clock_logger.py readings.csv
```

The logger makes 169 attempts spaced one hour apart. It writes results immediately and never overwrites an existing file. Keep the computer awake and the terminal open, or stop with Ctrl+C. An incomplete file works. You can read a copy in Clock Drift while the logger runs.

- Add `--count 25` for approximately one day. Use `--count 1` for one reading. A single reading establishes an offset only.
- Add `--pi-temp` to read Linux thermal zone 0 in thousandths of a degree Celsius, when available. Check the device's sensor type before interpreting its temperature. This series is independent of the time comparison.
- The only remote requests from this script are name resolution and SNTP to [National Research Council Canada](https://nrc.canada.ca/en/node/1319) on UDP 123, using `time.nrc.ca` by default. The alternate is `--server time.chu.nrc.ca`. The service can see your IP address and the request includes a client timestamp. CSV data and temperature stay local. If a network blocks requests, the logger skips failed attempts. It stops on a server refusal. Run one copy per host, avoid repeated restarts and respect the service's usage guidance.
- The logger never sets the clock. Leave time synchronization enabled. This is an unauthenticated educational comparison unsuitable for authoritative timekeeping, safety decisions or security checks.

## CSV and interpretation

Use a UTF-8 comma-separated file, one reading per line. Include one device and one reference per file. Header names are case-insensitive. Input columns may be reordered. Extra columns are ignored and omitted from exports.

```csv
timestamp,offset_ms,rtt_ms,temperature_c,reference
2026-11-01T00:00:00Z,5,22,38,Example
2026-11-01T12:00:00Z,48.2,21,39,Example
2026-11-02T00:00:00Z,91.4,20,40,Example
```

This synthetic device gains 86.4 ms in one day, about 1 ppm. A steady offset of 5 ms on all three rows would have zero drift.

- Required fields are `timestamp` (ISO date and time including seconds, with Z or a numeric offset like -04:00) and `offset_ms` (device time minus reference time in milliseconds). Times are sorted in UTC with millisecond resolution. Duplicate timestamps are rejected.
- Optional fields are `rtt_ms` for round-trip delay, `temperature_c` and `reference` for a consistent label. Missing values are kept blank. Use plain decimal numbers. The output includes all visible readings in chronological order.
- The logger uses the four timestamps from [RFC 5905, section 8](https://www.rfc-editor.org/rfc/rfc5905#section-8). In seconds, offset is ((T1 − T2) + (T4 − T3)) / 2, the negative of the RFC server offset. Delay is (T4 − T1) − (T3 − T2). Each observation is dated at the estimated reference time on receipt. Time calculations require a roughly correct local date. Unequal network paths may bias the result.
- The chart fits offset against elapsed milliseconds by ordinary least squares. Multiply slope by 1,000,000 for ppm, or 86,400 for seconds per day. This describes the running system clock, including ongoing corrections. Two readings give an endpoint slope. Collect more points over a longer period before drawing conclusions. Time windows end at the last log entry. A delay limit excludes missing delay as well as higher values.
- The default jump threshold is an absolute 100 ms between consecutive included readings. It is a flag for inspection. Normal drift across a long gap or a noisy sample can also trigger it. A fit is withheld across flagged jumps. Select the last segment or adjust the threshold. Temperature and offset moving together do not establish cause.

### Compare two readings

Choose **Pin reading**, then move the slider or select another point on either graph. The shaded interval runs from the earlier reading to the later one, even when you pin the later reading first. Changes are the later value minus the earlier one. Optional quantities need both values. A flagged jump inside the interval is called out. The full-window trend and exported CSV still use every visible row.

**Largest step** pins the pair of consecutive visible readings with the largest absolute difference in offset. **Peak delay** selects the highest recorded round-trip delay, retaining an existing pin. Ties go to the first occurrence. Changing the log, window, segment or filters clears the pin.

## Expand or customize

Edit `web/config.mjs` to change the import limits, initial jump threshold or preset list. For example append `{name: 'Workshop · 2 days', hours: 48, ppm: 0.3, step: null}`. Each hour adds a synthetic reading. A numeric step adds 280 ms beginning at that hour. Rebuild and retest before committing. Inputs are processed in tab memory with no application storage or uploads. Reload to discard a file. The browser never runs the logger. CoolCode's standard page navigation, search and visit counter operate separately. The app has no backend, API credentials, scheduled collector or refresh requirement.

## Test and publish

Use Node 24 and Python 3.12 for development.

```sh
node --test tests/*.test.mjs
python3 -m unittest discover -s tests -v
python3 scripts/build.py
python3 -m pip install -r tests/browser-requirements.txt
python3 -m playwright install chromium
python3 tests/browser_smoke.py
python3 -m http.server 8000 --directory dist
```

Check the preview on desktop and mobile. Commit source, tests and README changes to main and push. The Pages workflow rebuilds and deploys the static output. Keep dist out of Git. Verify the live sample and logger download. Follow the [CoolCode lifecycle](https://github.com/jsdyer/jsdyer.github.io/blob/main/docs/tool-lifecycle.md) for catalogue changes.
