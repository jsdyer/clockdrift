import csv
import sys
import unittest
from pathlib import Path
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "web"))
sys.dont_write_bytecode = True
import clock_logger as clock


def response(now):
    # Device clock ahead 125 ms, each network leg 31.25 ms, processing 15.625 ms.
    return (b"\x24\x02" + bytes(22) + clock.stamp(now) +
            clock.stamp(now - .125 + .03125) + clock.stamp(now - .125 + .046875))


class LoggerTests(unittest.TestCase):
    def test_sign_delay_and_rollover(self):
        for now in (1_800_000_000, clock.ERA - clock.EPOCH, 2_200_000_000):
            self.assertEqual(clock.measure(response(now), now, now + .078125), (125, 62.5))

    def test_reject_invalid_packets(self):
        now = 1_800_000_000
        packet = response(now)
        for invalid in (packet[:-1], bytes(48), packet[:24] + bytes(8) + packet[32:],
                        b"\xe4" + packet[1:], b"\x23" + packet[1:], packet[:40]+bytes(8)):
            with self.assertRaises(ValueError):
                clock.measure(invalid, now, now+.078125)
        with self.assertRaises(clock.ServerRefusal):
            clock.measure(packet[:1] + bytes(1) + packet[2:], now, now+.078125)

    def test_socket_closure_and_timestamp(self):
        now = 1_800_000_000
        with (patch.object(clock.socket, 'getaddrinfo', return_value=[(2, 2, 17, '', ('127.0.0.1',123))]),
              patch.object(clock.socket, 'socket') as socket,
              patch.object(clock.time, 'time', side_effect=[now, now+.078125]),
              patch.object(clock.time, 'monotonic', side_effect=[0,.078125])):
            sock = socket.return_value.__enter__.return_value
            sock.recv.return_value = response(now)
            stamp, offset, rtt = clock.sample(clock.HOSTS[0])
            self.assertEqual((offset, rtt), ('125.000000','62.500000'))
            self.assertEqual(stamp, '2027-01-15T07:59:59.953+00:00')
            sock.send.assert_called_once_with(b'\x23' + bytes(39) + clock.stamp(now))
            socket.return_value.__exit__.assert_called_once()

    def test_hourly_polling_file_and_missing_sample(self):
        row = ('2026-11-01T00:00:00+00:00', '2.500000', '8.250000')
        with (tempfile.TemporaryDirectory() as folder, patch.object(clock, "sample",side_effect=[OSError(),row]),
              patch.object(clock.time, "sleep") as sleep, patch.object(clock, "temperature",return_value=42)):
            path = Path(folder) / 'log.csv'
            self.assertEqual(clock.main([str(path),'--count','2','--pi-temp']), 0)
            sleep.assert_called_once_with(3600)
            with path.open() as file:
                self.assertEqual(list(csv.reader(file)),[list(clock.FIELDS),[*row, '42',clock.HOSTS[0]]])
            with self.assertRaises(SystemExit):
                clock.main([str(path),'--count','1'])
