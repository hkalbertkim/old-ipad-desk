#!/usr/bin/env python3
"""Safe editor for nonsecret Old iPad Desk settings."""
import argparse
import json
import pathlib
import re
import sys
from zoneinfo import ZoneInfo

ROOT = pathlib.Path(__file__).resolve().parents[1]
FILE = ROOT / "config.json"

def update():
    ap = argparse.ArgumentParser(description="Change location/timezone without editing JSON.")
    ap.add_argument("--city", help="Weather city name displayed on the iPad")
    ap.add_argument("--latitude", type=float)
    ap.add_argument("--longitude", type=float)
    ap.add_argument("--timezone", help="IANA timezone e.g. Asia/Seoul")
    ap.add_argument("--calendar-ics", help="Secret read-only iCal URL (kept only in ignored config.json)")
    ap.add_argument("--clear-calendar", action="store_true")
    ap.add_argument("--print", action="store_true", help="Show nonsecret settings")
    args = ap.parse_args()
    if not FILE.exists():
        sys.exit("config.json is missing. Run ./scripts/setup-macos.sh first.")
    data = json.loads(FILE.read_text())
    if args.print:
        print("City:", data.get("location", {}).get("name"))
        print("Latitude:", data.get("location", {}).get("lat"))
        print("Longitude:", data.get("location", {}).get("lon"))
        print("Timezone:", data.get("timezone"))
        print("Calendar:", "configured" if data.get("ics_url") else "not configured")
        print("Port:", data.get("port"))
        return
    if args.city is not None:
        if not args.city.strip() or len(args.city) > 80:
            ap.error("City must be 1 to 80 characters.")
        data["location"]["name"] = args.city.strip()
    if args.latitude is not None:
        if not -90 <= args.latitude <= 90: ap.error("Latitude must be between -90 and 90.")
        data["location"]["lat"] = args.latitude
    if args.longitude is not None:
        if not -180 <= args.longitude <= 180: ap.error("Longitude must be between -180 and 180.")
        data["location"]["lon"] = args.longitude
    if args.timezone is not None:
        try: ZoneInfo(args.timezone)
        except Exception: ap.error("Unknown timezone. Example: Asia/Seoul")
        data["timezone"] = args.timezone
    if args.calendar_ics is not None:
        if not args.calendar_ics.startswith("https://"):
            ap.error("Calendar ICS URL must use HTTPS.")
        data["ics_url"] = args.calendar_ics
    if args.clear_calendar: data["ics_url"] = ""
    if not any([args.city is not None, args.latitude is not None, args.longitude is not None,
                args.timezone is not None, args.calendar_ics is not None, args.clear_calendar]):
        ap.print_help(); return
    target = FILE.with_name(".config.json.tmp")
    with target.open("w") as f:
        json.dump(data, f, indent=2, ensure_ascii=False); f.write("\n")
    target.chmod(0o600)
    target.replace(FILE)
    print("Settings saved locally. Restart with ./scripts/stop-macos.sh && ./scripts/start-macos.sh")

if __name__ == "__main__":
    update()
