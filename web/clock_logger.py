#!/usr/bin/env python3
"""Sample system clock minus NRC time into a new CSV. No time-setting or uploads.

Uses unauthenticated SNTP over UDP 123 for observation only.
https://nrc.canada.ca/en/node/1319
https://www.rfc-editor.org/rfc/rfc5905#section-8
"""
import argparse
import csv
import datetime as dt
from pathlib import Path
import socket
import struct
import sys
import time

HOSTS = ("time.nrc.ca", "time.chu.nrc.ca")
FIELDS = ("timestamp", "offset_ms", "rtt_ms", "temperature_c", "reference")
EPOCH = 2208988800
ERA = 2**32


def stamp(seconds):
    whole = int(seconds)
    return struct.pack("!II", (whole + EPOCH) % ERA, int((seconds - whole) * ERA))


def unfold(raw, near):
    sec, frac = struct.unpack("!II", raw)
    base = sec - EPOCH
    return base + round((near - base) / ERA) * ERA + frac / ERA


class ServerRefusal(Exception):
    """A kiss-of-death reply stops this run without retries."""


def measure(packet, t1, t4):
    if len(packet) < 48 or packet[0] & 7 != 4 or (packet[0] >> 3) & 7 not in (3, 4):
        raise ValueError("Invalid SNTP server reply")
    if packet[24:32] != stamp(t1):
        raise ValueError("Reply belongs to another request")
    if packet[1] == 0:
        raise ServerRefusal(f"Server declined requests ({packet[12:16]!r})")
    if packet[0] >> 6 == 3 or packet[1] > 15 or bytes(8) in (packet[32:40], packet[40:48]):
        raise ValueError("Unsynchronized server or missing timestamp")
    t2 = unfold(packet[32:40], t1)
    t3 = unfold(packet[40:48], t1)
    rtt = (t4 - t1) - (t3 - t2)
    if t2 > t3 or rtt < 0 or t4 < t1:
        raise ValueError("Implausible network delay or server timestamps")
    # RFC 5905 uses reference minus client. We display the opposite sign.
    return 500 * ((t1 - t2) + (t4 - t3)), 1000 * rtt


def sample(host):
    family, kind, proto, _, address = socket.getaddrinfo(host, 123, type=socket.SOCK_DGRAM)[0]
    with socket.socket(family, kind, proto) as sock:
        sock.settimeout(5)
        sock.connect(address)
        start = time.monotonic()
        t1 = time.time()
        sock.send(b"\x23" + bytes(39) + stamp(t1))
        packet = sock.recv(1024)
        t4 = time.time()
        if abs(time.monotonic() - start - (t4 - t1)) > 0.05:
            raise ValueError("Local time changed during the measurement")
    offset, rtt = measure(packet, t1, t4)
    # Use the estimated reference time at receipt to keep timestamps comparable across steps.
    observed = dt.datetime.fromtimestamp(t4 - offset / 1000, dt.timezone.utc)
    return observed.isoformat(timespec="milliseconds"), f"{offset:.6f}", f"{rtt:.6f}"


def temperature():
    try:
        return int(Path("/sys/class/thermal/thermal_zone0/temp").read_text()) / 1000
    except (ValueError, OSError):
        return ""


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New CSV filename. Existing files are protected.")
    parser.add_argument("--server", choices=HOSTS, default=HOSTS[0])
    parser.add_argument("--count", type=int, default=169, help="Hourly attempts, from 1 to 745 (default one week)")
    parser.add_argument("--pi-temp", action="store_true", help="Include Linux thermal zone 0 when available")
    args = parser.parse_args(argv)
    if not 1 <= args.count <= 745:
        parser.error("Choose 1 to 745 hourly attempts")
    successes = 0
    try:
        with args.output.open("x", encoding="utf-8", newline="") as file:
            writer = csv.writer(file)
            writer.writerow(FIELDS)
            file.flush()
            for i in range(args.count):
                if i:
                    time.sleep(3600)
                try:
                    observed, offset, delay = sample(args.server)
                except (OSError, ValueError) as error:
                    print(f"Skipped attempt {i+1}: {error}", file=sys.stderr)
                    continue
                writer.writerow([observed, offset, delay, temperature() if args.pi_temp else "", args.server])
                file.flush()
                successes += 1
                print(f"{observed}  offset {offset} ms  delay {delay} ms", flush=True)
    except (ServerRefusal, OSError) as error:
        parser.exit(1, str(error) + "\n")
    except KeyboardInterrupt:
        print("Stopped. Completed readings were saved.")
    return int(not successes)


if __name__ == "__main__":
    sys.exit(main())
