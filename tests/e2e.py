"""Browser test of the real UI + real database rules. Run tests/stack/start.sh first."""
import datetime, json, math, struct, subprocess, sys, wave, zipfile
from playwright.sync_api import sync_playwright, expect

BASE = "http://127.0.0.1:8788"
OUT = "/tmp/fmhq-shots"
subprocess.run(["mkdir", "-p", OUT])
results, errors = [], []

def ok(name):
    results.append(name)
    print("PASS", name, flush=True)

with wave.open(f"{OUT}/voice.wav", "w") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(24000)
    w.writeframes(b"".join(struct.pack("<h", int(6000 * math.sin(i / 8))) for i in range(48000)))

SW = ("Je, unajua QGIS ni nini? Ni programu huru ya GIS inayotumika kutazama na kuchambua data za kijiografia. "
      "Unaweza kuitumia kutengeneza ramani za mazingira. Hata hivyo, ina mapungufu kwa anayeanza.")

with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    page = b.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.set_default_timeout(15000)

    def nav(label):
        page.get_by_role("navigation").get_by_role("link", name=label, exact=True).click()

    def sign_in(email, password="test-password"):
        page.goto(BASE)
        page.get_by_label("Email").fill(email)
        page.get_by_label("Password").fill(password)
        page.get_by_role("button", name="Sign in").click()

    sign_in("owner@test.local", "wrong")
    expect(page.get_by_role("alert")).to_contain_text("Invalid login"); ok("wrong password rejected")
    sign_in("owner@test.local")
    expect(page.get_by_role("heading", name="Overview")).to_be_visible(); ok("first user becomes owner")
    page.screenshot(path=f"{OUT}/overview.png", full_page=True)

    nav("Research Centre")
    page.get_by_label("Agent").select_option("spatial")
    page.get_by_label("Topic").fill("QGIS")
    page.get_by_role("button", name="Research", exact=True).click()
    expect(page.get_by_role("status")).to_contain_text("Saved with"); ok("spatial research saved with sources (fixture providers)")
    page.screenshot(path=f"{OUT}/research.png", full_page=True)

    page.get_by_role("button", name="Write draft").click()
    expect(page.get_by_text("Blocks approval: There are unfilled [placeholders].")).to_be_visible(); ok("no-AI draft is a skeleton and is blocked from approval")
    expect(page.get_by_role("button", name="Approve", exact=True)).to_be_disabled()

    for i in range(5, 1, -1):
        page.get_by_role("button", name=f"Remove scene {i}").click()
    page.get_by_label("Scene 1 heading").fill("QGIS ni nini?")
    page.get_by_label("Scene 1 narration").fill(SW)
    page.get_by_label("Scene 1 chart").fill("Tabaka: 3, Ramani: 1")
    page.get_by_label("Title", exact=True).fill("QGIS kwa Kiswahili")
    page.get_by_label("Caption").fill("Fahamu QGIS.")
    page.get_by_label("What the audience will learn or solve").fill("Jinsi ya kutumia QGIS kutengeneza ramani")
    page.get_by_role("textbox", name="LinkedIn post").fill(SW)
    page.get_by_label("Thumbnail headline").fill("QGIS ni nini?")
    slides = page.get_by_label("Slide 1 text")
    for n, t in enumerate(["Utangulizi wa QGIS", "Matumizi yake", "Mapungufu yake"], 1):
        page.get_by_label(f"Slide {n} text").fill(t)
    page.get_by_role("button", name="Save", exact=True).click()
    expect(page.get_by_role("button", name="Approve", exact=True)).to_be_enabled()
    page.screenshot(path=f"{OUT}/editor.png", full_page=True)
    page.get_by_role("button", name="Send for approval").click()
    expect(page.get_by_role("button", name="Return to draft")).to_be_visible(); ok("edit, save, send for approval")

    page.get_by_role("link", name="Video & images").click()
    video_url = page.url
    page.get_by_role("button", name="Generate voiceover").click()
    expect(page.get_by_role("alert")).to_contain_text("No voice provider"); ok("missing voice provider reported honestly")
    page.get_by_role("button", name="Render video").click()
    expect(page.get_by_role("alert")).to_contain_text("has no voiceover"); ok("silent render is refused")
    page.get_by_label("Or upload your own voice").set_input_files(f"{OUT}/voice.wav")
    expect(page.get_by_role("button", name="Play voice")).to_be_visible(); ok("own voice recording accepted")
    page.get_by_role("button", name="Render video").click()
    expect(page.locator("video")).to_be_visible(timeout=60000)
    expect(page.get_by_text("Preview only.")).to_be_visible(); ok("video renders; export locked before approval")

    page.get_by_role("link", name="Edit script").click()
    page.get_by_role("button", name="Approve", exact=True).click()
    expect(page.get_by_text("approved", exact=True)).to_be_visible(); ok("admin approval")

    page.goto(video_url)
    png = f"{OUT}/asset.png"
    page.screenshot(path=png)
    page.get_by_label("Image or video (max 50 MB)").set_input_files(png)
    page.get_by_label("Credit line").fill("Picha: FMHQ")
    page.get_by_role("button", name="Upload", exact=True).click()
    expect(page.get_by_role("status")).to_contain_text("Asset uploaded"); ok("media upload with credit and rights")
    expect(page.get_by_role("button", name="Play voice")).to_be_visible(); ok("stored voice is restored after leaving the page")
    page.get_by_role("button", name="Render video").click()
    expect(page.get_by_role("link", name="Export")).to_be_visible(timeout=60000)
    with page.expect_download() as d:
        page.get_by_role("link", name="Export").click()
    path = f"{OUT}/{d.value.suggested_filename}"; d.value.save_as(path)
    probe = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", path]))
    kinds = sorted(s["codec_type"] for s in probe["streams"])
    v = [s for s in probe["streams"] if s["codec_type"] == "video"][0]
    assert kinds == ["audio", "video"] and (v["width"], v["height"]) == (1080, 1920), (kinds, v)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", "1", "-i", path, "-frames:v", "1", f"{OUT}/frame.png"], check=True)
    ok(f"exported {path.split('.')[-1]} has 1080x1920 video and audio")

    for button, check in [("SRT subtitles", "-->"), ("Thumbnail PNG", None), ("Carousel ZIP", None), ("Script", "SOURCES")]:
        with page.expect_download() as d:
            page.get_by_role("button", name=button, exact=True).click()
        f = f"{OUT}/{d.value.suggested_filename}"; d.value.save_as(f)
        if check: assert check in open(f).read()
        if f.endswith(".zip"): assert len(zipfile.ZipFile(f).namelist()) == 3
    ok("subtitles, script, thumbnail and carousel downloads")

    nav("Publishing Centre")
    page.get_by_role("tab", name="Approved (1)").click()
    # A time already past today (EAT), so the calendar shows it in this month as missed.
    today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=3))).strftime("%Y-%m-%d")
    page.get_by_label("Planned time (EAT)").fill(today + "T00:00")
    page.get_by_role("button", name="Schedule", exact=True).click()
    page.get_by_role("tab", name="Scheduled (1)").click(); ok("scheduling")
    nav("Content Calendar")
    expect(page.get_by_role("link", name="00:00 youtube: QGIS kwa Kiswahili (missed)")).to_be_visible()
    page.get_by_label("Label").first.fill("Muhtasari wa Wiki")
    page.get_by_role("button", name="Save", exact=True).first.click()
    expect(page.get_by_role("status")).to_contain_text("Saved"); ok("calendar shows booking and schedule is editable"); page.reload()

    # schedule entry: reschedule, pause, resume, calendar file
    expect(page.get_by_text("time chosen by you")).to_be_visible(); ok("scheduled item is listed with its source of time")
    page.get_by_label("Publish at").fill("2027-02-03T09:15")
    page.get_by_role("button", name="Reschedule").click()
    expect(page.get_by_role("status")).to_contain_text("Rescheduled"); page.reload()
    expect(page.get_by_label("Publish at")).to_have_value("2027-02-03T09:15"); ok("reschedule persists in EAT")
    page.get_by_role("button", name="Pause").click()
    expect(page.get_by_role("button", name="Resume")).to_be_visible()
    page.get_by_role("button", name="Resume").click()
    expect(page.get_by_role("button", name="Pause")).to_be_visible(); ok("pause and resume")
    with page.expect_download() as dl:
        page.get_by_role("button", name="Add to phone calendar").click()
    ics = open(dl.value.path()).read()
    assert "DTSTART:20270203T061500Z" in ics and ics.count("BEGIN:VALARM") == 2, ics
    ok("phone calendar file has the right UTC time and two alarms")
    nav("Publishing Centre")
    page.get_by_role("tab", name="Scheduled (1)").click()
    with page.expect_download() as d:
        page.get_by_role("button", name="Download package").click()
    f = f"{OUT}/pkg.zip"; d.value.save_as(f); assert "linkedin-post.txt" in zipfile.ZipFile(f).namelist(); ok("platform package")
    page.get_by_role("button", name="Post to LinkedIn").click()
    page.get_by_role("tab", name="Failed (1)").click()
    expect(page.get_by_text("LINKEDIN_ACCESS_TOKEN is not configured").first).to_be_visible(); ok("publishing without credentials is recorded as failed")
    page.get_by_label("Link to the post").fill("https://youtu.be/jNQXAC9IVRw")
    page.get_by_role("button", name="Mark as published").click()
    page.get_by_role("tab", name="Published (1)").click(); ok("manual publish record")

    page.screenshot(path=f"{OUT}/calendar.png", full_page=True)

    nav("Analytics")
    page.locator("form select").filter(has_text="Choose…").select_option(index=1)
    page.get_by_label("views").fill("120")
    page.get_by_role("button", name="Save figures").click()
    expect(page.get_by_text("(120 views on youtube)")).to_be_visible(); ok("analytics from recorded figures only")
    page.screenshot(path=f"{OUT}/analytics.png", full_page=True)

    nav("Knowledge Base")
    page.get_by_label("Title").fill("Sentinel-2")
    page.get_by_role("button", name="Spatial Technology Intelligence").click()
    page.get_by_label("Title").fill("Sentinel-2 bands")
    page.get_by_role("button", name="Save").click()
    expect(page.get_by_text("Sentinel-2 bands")).to_be_visible()
    page.get_by_role("button", name="Tech Apps Intelligence").click()
    expect(page.get_by_text("Nothing found.")).to_be_visible(); ok("knowledge collections are separate")

    nav("Tech Apps Agent")
    page.get_by_role("button", name="Find what is trending now").click()
    expect(page.get_by_role("link", name="Fixture story")).to_be_visible(); ok("tech trend discovery (fixtures)")

    nav("API & Integrations")
    expect(page.get_by_text("not configured").first).to_be_visible(); ok("integrations show real status")
    nav("Settings")
    page.get_by_label("Handle").fill("@fidelmedia")
    page.get_by_role("button", name="Save brand").click()
    expect(page.get_by_role("status")).to_contain_text("Saved")
    with page.expect_download() as d:
        page.get_by_role("button", name="Export backup").click()
    f = f"{OUT}/backup.json"; d.value.save_as(f); assert len(json.load(open(f))["content"]) == 1; ok("settings and backup")

    page.set_viewport_size({"width": 390, "height": 844})
    wide = []
    for path in ["/", "/research", "/studio", "/calendar", "/publishing", "/analytics", "/knowledge", "/settings", "/integrations", "/agent/spatial", video_url.replace(BASE, "")]:
        page.goto(BASE + path); page.wait_for_load_state("networkidle")
        if page.evaluate("document.documentElement.scrollWidth") > 391: wide.append(path)
    assert not wide, f"horizontal overflow on {wide}"; ok("no horizontal overflow on a 390px phone")
    page.goto(BASE); page.screenshot(path=f"{OUT}/mobile.png")

    page.set_viewport_size({"width": 1280, "height": 900})
    page.get_by_role("button", name="Sign out").click()
    expect(page.get_by_role("button", name="Sign in")).to_be_visible()
    sign_in("intruder@test.local")
    expect(page.get_by_role("alert")).to_contain_text("no access"); ok("second account gets no access")
    b.close()

print(f"{len(results)} passed; page errors: {errors}")
sys.exit(1 if errors else 0)
