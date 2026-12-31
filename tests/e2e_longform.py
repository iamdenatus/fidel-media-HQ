"""Plans, writes and reviews a long video through the UI, produces it and measures the exported file.
Start with: LONG_FIXTURE=script.json PRODUCE=1 bash tests/stack/start.sh
   python3 tests/e2e_longform.py evidence.zip"""
import json, os, re, subprocess, sys, base64
from playwright.sync_api import sync_playwright, expect

BASE, OUT = "http://127.0.0.1:8788", "/tmp/fmhq-long"
os.makedirs(OUT, exist_ok=True)

def sql(q):
    return subprocess.run(["psql", "-h", "/tmp", "-p", "5439", "-U", "postgres", "-d", "fmhq", "-tAq", "-c", q], capture_output=True, text=True, check=True).stdout.strip()

errors = []
with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    page = b.new_page(viewport={"width": 1280, "height": 900})
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(120000)
    page.goto(BASE)
    page.get_by_label("Email").fill("owner@test.local"); page.get_by_label("Password").fill("test-password")
    page.get_by_role("button", name="Sign in").click()
    page.get_by_role("navigation").get_by_role("link", name="Research Centre").click()
    page.get_by_label("Investigation bundle").set_input_files(sys.argv[1])
    expect(page.get_by_text("Investigation evidence")).to_be_visible()
    # The stand-in writer only runs for research that was analysed by an AI.
    sql("update research set ai_provider='fixture'")
    page.reload()
    page.get_by_label("Format").select_option("youtube")
    page.get_by_label("Length").select_option("standard")
    page.get_by_role("button", name="Write draft").click()
    expect(page.get_by_text("Story plan")).to_be_visible(timeout=300000)
    print(page.get_by_text(re.compile(r"of about \d+ words")).inner_text())
    cid = page.url.rsplit("/", 1)[1]
    data = json.loads(sql(f"select data from content where id='{cid}'"))
    narration = [s["narration"] for s in data["scenes"]]
    words = sum(len(n.split()) for n in narration)
    print("sections", len(data["plan"]["sections"]), "scenes", len(narration), "words", words, "target", data["plan"]["targetWords"])
    print("blockers:", page.get_by_text(re.compile("^Blocks approval")).all_inner_texts())
    page.screenshot(path=f"{OUT}/editor.png", full_page=True)
    if os.environ.get("WRITE_ONLY"):
        print("page errors:", errors); sys.exit(1 if errors else 0)
    page.get_by_role("link", name="Video & images").click()
    page.get_by_role("button", name="Produce video").click()
    checks = page.get_by_label("Quality checks")
    for _ in range(4000):
        if checks.count(): break
        if page.get_by_role("alert").count(): sys.exit("FAILED: " + " ".join(page.get_by_role("alert").all_inner_texts()))
        page.wait_for_timeout(500)
    expect(checks).to_be_visible(timeout=300000)
    report = checks.inner_text(); print(report)
    print(page.get_by_text(re.compile(r"\d+ min \d+ s")).inner_text())
    page.screenshot(path=f"{OUT}/studio.png", full_page=True)
    # Take the exact file the browser made, whether or not it is approved for export.
    b64 = page.evaluate("""async () => { const blob = await (await fetch(document.querySelector('video').src)).blob();
        return await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob); }); }""")
    path = f"{OUT}/video.webm"
    open(path, "wb").write(base64.b64decode(b64))
    voices = [float(x) for x in re.findall(r"Voice: [^,\n]+, ([\d.]+) s", page.inner_text("body"))]
    print("voice files", len(voices), "total audio", round(sum(voices), 1), "s")
    b.close()

fixed = f"{OUT}/video-indexed.webm"
subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", path, "-c", "copy", fixed], check=True)
probe = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", fixed]))
print("exported duration", round(float(probe["format"]["duration"]), 1), "s,", round(os.path.getsize(path) / 1048576, 1), "MB,", [(s["codec_type"], s.get("width"), s.get("height")) for s in probe["streams"]])
json.dump({"narration": narration, "audio": voices}, open(f"{OUT}/facts.json", "w"), ensure_ascii=False)
assert len(voices) == len(narration), "a scene has no audio"
print("page errors:", errors)
sys.exit(1 if errors or "✗" in report else 0)
