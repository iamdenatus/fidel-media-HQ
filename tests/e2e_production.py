"""Import -> write -> fact check -> rewrite -> voice -> visuals -> render -> approve, through the real UI and API.
Start with: PRODUCE=1 bash tests/stack/start.sh, then: python3 tests/e2e_production.py evidence.zip"""
import os, subprocess, sys
from playwright.sync_api import sync_playwright, expect

BASE, OUT, FLAG, MUTE = "http://127.0.0.1:8788", "/tmp/fmhq-production", "/tmp/fmhq-no-pictures", "/tmp/fmhq-no-voice"
os.makedirs(OUT, exist_ok=True)
def sql(q):
    return subprocess.run(["psql", "-h", "/tmp", "-p", "5439", "-U", "postgres", "-d", "fmhq", "-tAq", "-c", q], capture_output=True, text=True, check=True).stdout.strip()
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(channel=os.environ.get("CHANNEL") or None, args=["--autoplay-policy=no-user-gesture-required"])
    page = b.new_page(viewport={"width": 1280, "height": 900}, accept_downloads=True)
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(60000)
    page.goto(BASE)
    page.get_by_label("Email").fill("owner@test.local"); page.get_by_label("Password").fill("test-password")
    page.get_by_role("button", name="Sign in").click()
    page.get_by_role("navigation").get_by_role("link", name="Research Centre").click()
    page.get_by_label("Investigation bundle").set_input_files(sys.argv[1])
    expect(page.get_by_role("status")).to_contain_text("Imported", timeout=180000)
    for label in ["DIRECTLY TESTED", "OBSERVED", "DOCUMENTATION"]:
        expect(page.get_by_text(label, exact=True).first).to_be_visible()
    print("PASS import and source labels")
    page.get_by_role("button", name="Write draft").click()
    expect(page.get_by_text("No open findings")).to_be_visible(timeout=60000)
    expect(page.get_by_text("Blocks approval")).to_have_count(0)
    cid = page.url.rsplit("/", 1)[1]
    print("PASS draft written, price claim found, rewritten, rechecked:",
          sql(f"select jsonb_path_query_array(data, '$.scenes[*].refs') from content where id='{cid}'"))
    assert sql(f"select count(*) from content where id='{cid}' and data::text like '%bure kabisa%'") == "0"
    # An unsupported claim typed by hand is blocked too.
    box = page.get_by_label("Scene 3 narration"); good = box.input_value()
    box.fill(good + " Inafanya kazi bila mtandao.")
    expect(page.get_by_text("claim about offline use").first).to_be_visible()
    expect(page.get_by_role("button", name="Approve")).to_be_disabled()
    box.fill(good)
    print("PASS hand-typed unsupported claim blocks approval")

    page.get_by_role("link", name="Video & images").click()
    open(FLAG, "w").close(); open(MUTE, "w").close()
    page.get_by_role("button", name="Produce video").click()
    expect(page.get_by_role("alert")).to_contain_text("daily limit of 10", timeout=120000)
    expect(page.get_by_role("alert")).to_contain_text("visuals are saved")
    print("PASS voice limit reported once, visual stage still ran")
    os.remove(MUTE)
    page.get_by_role("button", name="Produce video").click()
    expect(page.get_by_label("Picture failures")).to_contain_text("free daily image allowance", timeout=120000)
    expect(page.get_by_text("Text card (no picture)").first).to_be_visible()
    print("PASS picture failure reported and labelled text card used")
    os.remove(FLAG)
    checks = page.get_by_label("Quality checks")
    expect(checks).to_be_visible(timeout=300000)
    report = checks.inner_text(); print(report)
    assert "✗" not in report
    page.screenshot(path=f"{OUT}/studio.png", full_page=True)
    page.get_by_role("button", name="Generate visuals").click()
    expect(page.get_by_text("Visuals ready")).to_be_visible(timeout=120000)
    expect(page.get_by_text("Text card (no picture)")).to_have_count(0)
    print("PASS failed picture retried successfully")
    page.get_by_role("button", name="Render video").click()
    expect(checks).to_be_visible(timeout=300000); assert "✗" not in checks.inner_text()
    page.get_by_role("button", name="Approve video").click()
    with page.expect_download() as d:
        page.get_by_role("link", name="Export").click()
    path = f"{OUT}/{d.value.suggested_filename}"; d.value.save_as(path)
    assert sql(f"select status || ' ' || (approved_by is not null) from content where id='{cid}'").startswith("approved t")
    assert sql("select count(*) from publications") == "0"
    print("PASS approved and exported, nothing published:", path)
    # A failed picture must never knock approved or scheduled work back to draft.
    aid = sql("""alter table content disable trigger content_approval;
      insert into content(agent,format,language,platform,title,data,status,approved_at) values ('tech','short','sw','youtube','Approved without picture',
      '{"scenes":[{"heading":"h","narration":"Habari za leo, karibu kwenye kipindi.","visual":"v"}]}','scheduled',now()) returning id;""").splitlines()[-1]
    sql("alter table content enable trigger content_approval")
    open(FLAG, "w").close()
    page.goto(f"{BASE}/video/{aid}")
    page.get_by_role("button", name="Generate visuals").click()
    expect(page.get_by_role("alert")).to_contain_text("left as it is", timeout=120000)
    os.remove(FLAG)
    assert sql(f"select status from content where id='{aid}'") == "scheduled"
    print("PASS scheduled item keeps its status when a picture fails")
    b.close()
assert not errors, errors
print("page errors: []")
