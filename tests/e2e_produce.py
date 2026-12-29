"""One-button production of a real script, then measurement of the exported file.
Start with: PRODUCE=1 bash tests/stack/start.sh   (SCRIPT=path to a JSON content row)"""
import json, os, re, subprocess, sys
from playwright.sync_api import sync_playwright, expect

BASE, OUT = "http://127.0.0.1:8788", "/tmp/fmhq-produce"
os.makedirs(OUT, exist_ok=True)
row = json.load(open(os.environ.get("SCRIPT", "tests/fixtures/script.json")))
scenes = row["data"]["scenes"]

def sql(q):
    return subprocess.run(["psql", "-h", "/tmp", "-p", "5439", "-U", "postgres", "-d", "fmhq", "-tAq", "-v", "ON_ERROR_STOP=1"], input=q, capture_output=True, text=True, check=True).stdout.strip()

def lit(v):
    return "$q$" + v + "$q$"

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(channel=os.environ.get("CHANNEL") or None, args=["--autoplay-policy=no-user-gesture-required"])
    page = b.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(20000)
    page.goto(BASE)
    page.get_by_label("Email").fill("owner@test.local")
    page.get_by_label("Password").fill("test-password")
    page.get_by_role("button", name="Sign in").click()
    expect(page.get_by_role("heading", name="Overview")).to_be_visible()
    cid = sql(f"insert into content(agent,series,format,language,platform,title,data) values ({lit(row['agent'])},{lit(row['series'])},{lit(row['format'])},{lit(row['language'])},'youtube',{lit(row['title'])},{lit(json.dumps(row['data']))}::jsonb) returning id;")
    page.goto(f"{BASE}/video/{cid}")
    page.get_by_role("button", name="Produce video").click()
    states = set()
    checks = page.get_by_label("Quality checks")
    for _ in range(1200):
        if checks.count(): break
        for t in page.get_by_role("status").all_inner_texts(): states.add(re.sub(r"\d+", "#", t))
        if page.get_by_role("alert").count(): sys.exit("FAILED: " + " ".join(page.get_by_role("alert").all_inner_texts()))
        page.wait_for_timeout(250)
    expect(checks).to_be_visible()
    print("states seen:", sorted(states))
    report = checks.inner_text(); print(report)
    page.screenshot(path=f"{OUT}/studio.png", full_page=True)
    assert "✗" not in report, "a quality check failed"
    page.get_by_role("button", name="Approve video").click()
    with page.expect_download() as d:
        page.get_by_role("link", name="Export").click()
    path = f"{OUT}/{d.value.suggested_filename}"; d.value.save_as(path)

    # Reload: everything must come back from storage without generating again.
    page.reload()
    expect(page.get_by_text(re.compile(r"^Voice: azure"))).to_have_count(len(scenes))
    print("after reload: voice restored for", len(scenes), "scenes")
    b.close()

probe = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", path]))
print("streams:", [(s["codec_type"], s["codec_name"], s.get("width"), s.get("height")) for s in probe["streams"]])
assert sorted(s["codec_type"] for s in probe["streams"]) == ["audio", "video"]
vol = subprocess.run(["ffmpeg", "-i", path, "-af", "volumedetect,silencedetect=noise=-40dB:d=3", "-vn", "-f", "null", "-"], capture_output=True, text=True).stderr
print("\n".join(l.split("] ")[-1] for l in vol.splitlines() if "volume:" in l or "silence_duration" in l))
assets = sql(f"select license || ' | ' || credit from media where content_id='{cid}' order by created_at;")
print("assets:\n" + assets)
assert len(assets.splitlines()) == len(scenes)
print("page errors:", errors, "\nexported:", path)
sys.exit(1 if errors else 0)
