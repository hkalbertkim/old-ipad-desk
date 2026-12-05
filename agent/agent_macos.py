#!/usr/bin/env python3
"""macOS reporter for LBSiUK/ipad-dashboard; requires psutil==7.2.2."""
import argparse
import http.client
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request


class ReportError(Exception):
    """A sanitized reporting failure; never includes headers or response bodies."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def load_config(path, machine_id):
    try:
        with path.open(encoding="utf-8") as source:
            config = json.load(source)
    except (OSError, ValueError):
        raise ValueError("Cannot read or parse the configuration file.") from None
    if not isinstance(config, dict):
        raise ValueError("Configuration must be a JSON object.")
    port, token = config.get("port", 8090), config.get("token")
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError("Configuration port must be an integer from 1 to 65535.")
    if not isinstance(token, str) or not token or any(
        ord(char) < 33 or ord(char) > 126 for char in token
    ):
        raise ValueError("Configuration token must be nonempty printable ASCII.")
    servers = config.get("servers", [])
    if not isinstance(servers, list) or not any(
        isinstance(server, dict) and server.get("id") == machine_id
        for server in servers
    ):
        raise ValueError("Requested machine id is absent from configuration servers.")
    return port, token


class NetworkMeter:
    """Measure bytes on the default-route interface, without counting tunnels twice."""

    def __init__(self, psutil, interface=None):
        self.psutil = psutil
        self.interface = interface
        self.previous = None

    def route_interface(self):
        if self.interface:
            return self.interface
        try:
            result = subprocess.run(
                ["/sbin/route", "-n", "get", "default"],
                capture_output=True, text=True, timeout=2, check=False,
            )
            match = re.search(r"^\s*interface:\s*(\S+)", result.stdout, re.MULTILINE)
            return match.group(1) if result.returncode == 0 and match else None
        except (OSError, subprocess.TimeoutExpired):
            return None

    def sample(self):
        interface = self.route_interface()
        counters = self.psutil.net_io_counters(pernic=True, nowrap=False)
        current = counters.get(interface)
        stamp = time.monotonic()
        rx = tx = None
        if current is None:
            self.previous = None
        else:
            previous = self.previous
            self.previous = (interface, stamp, current.bytes_recv, current.bytes_sent)
            if previous and previous[0] == interface:
                elapsed = stamp - previous[1]
                received = current.bytes_recv - previous[2]
                sent = current.bytes_sent - previous[3]
                if elapsed >= 0.1 and received >= 0 and sent >= 0:
                    rx, tx = round(received / elapsed, 1), round(sent / elapsed, 1)
        return {"networkInterface": interface, "netRxBps": rx, "netTxBps": tx}


def collect(args, psutil, network):
    memory = psutil.virtual_memory()
    disk = psutil.disk_usage(args.disk)
    try:
        battery = psutil.sensors_battery()
    except (OSError, psutil.Error, AttributeError, NotImplementedError):
        battery = None
    sample = {
        "id": args.id,
        "uptime": int(time.time() - psutil.boot_time()),
        "cpuTemp": None,
        "load1": os.getloadavg()[0],
        "cpu": round(psutil.cpu_percent(interval=None), 1),
        "mem": round(memory.percent, 1),
        "memTotal": memory.total,
        "memUsed": memory.total - memory.available,
        "memAvailable": memory.available,
        "disk": round(disk.percent, 1),
        "diskTotal": disk.total,
        "diskUsed": disk.used,
        "diskFree": disk.free,
        "batteryPercent": round(battery.percent, 1) if battery else None,
        "powerPlugged": bool(battery.power_plugged) if battery else None,
        "cores": os.cpu_count(),
        "kernel": os.uname().release,
        "collectedAt": int(time.time()),
    }
    sample.update(network.sample())
    return sample


def report(opener, port, token, sample):
    request = urllib.request.Request(
        "http://127.0.0.1:%d/api/report" % port,
        data=json.dumps(sample, allow_nan=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Token": token},
        method="POST",
    )
    try:
        with opener.open(request, timeout=10) as response:
            if response.status != 200:
                raise ReportError("Report rejected (HTTP %d)." % response.status)
            try:
                reply = json.loads(response.read(4096))
            except (ValueError, UnicodeError):
                raise ReportError("Server returned an invalid acknowledgement.") from None
            if not isinstance(reply, dict) or reply.get("ok") is not True:
                raise ReportError("Server did not acknowledge the report.")
    except urllib.error.HTTPError as error:
        raise ReportError("Report rejected (HTTP %d)." % error.code) from None
    except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
        raise ReportError("Cannot reach the local dashboard server.") from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path,
                        default=Path(__file__).resolve().parents[1] / "config.json")
    parser.add_argument("--id", default="mp")
    parser.add_argument("--interval", type=int, default=15)
    parser.add_argument("--disk", default="/System/Volumes/Data")
    parser.add_argument("--interface", help="network interface; default is the active route")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--print", action="store_true", help="print one sample; do not send")
    mode.add_argument("--once", action="store_true", help="send one report and exit")
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("This agent runs only on macOS.")
    if args.interval <= 0:
        parser.error("--interval must be positive.")
    if not os.path.isdir(args.disk):
        parser.error("--disk must name an existing directory.")
    try:
        port, token = load_config(args.config, args.id)
    except ValueError as error:
        parser.error(str(error))
    try:
        import psutil
    except ImportError:
        parser.error("Install psutil==7.2.2 in the dashboard Python environment.")
    # Neither environment proxies nor redirects may carry the token elsewhere.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    network = NetworkMeter(psutil, args.interface)
    network.sample()
    psutil.cpu_percent(interval=None)
    time.sleep(1)  # prime in this same thread; never report the initial dummy 0%.
    while True:
        started = time.monotonic()
        try:
            sample = collect(args, psutil, network)
            if args.print:
                print(json.dumps(sample, indent=2, allow_nan=False))
                return 0
            report(opener, port, token, sample)
        except (ReportError, OSError, ValueError, psutil.Error) as error:
            message = str(error) if isinstance(error, ReportError) else "Cannot collect a valid sample."
            print("agent_macos: " + message, file=sys.stderr, flush=True)
            if args.print or args.once:
                return 1
        else:
            if args.once:
                return 0
        time.sleep(max(0, args.interval - (time.monotonic() - started)))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
