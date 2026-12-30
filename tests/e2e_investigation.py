"""Imports a real runner bundle through the UI. Start the stack with tests/stack/start.sh, then:
   python3 tests/e2e_investigation.py evidence.zip"""
import sys
from playwright.sync_api import sync_playwright, expect

BASE, OUT = "http://127.0.0.1:8788", "/tmp/fmhq-shots"
errors = []
with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    page = b.new_page(viewport={"width": 1280, "height": 900})
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(60000)
    page.goto(BASE)
    page.get_by_label("Email").fill("owner@test.local"); page.get_by_label("Password").fill("test-password")
    page.get_by_role("button", name="Sign in").click()
    page.get_by_role("navigation").get_by_role("link", name="Research Centre").click()
    page.get_by_label("Investigation bundle").set_input_files(sys.argv[1])
    expect(page.get_by_role("status")).to_contain_text("Imported", timeout=120000)
    print("PASS import:", page.get_by_role("status").inner_text())
    expect(page.get_by_text("Investigation evidence")).to_be_visible()
    page.screenshot(path=f"{OUT}/evidence.png")
    page.get_by_role("button", name="Write draft").click()
    expect(page.get_by_text("Blocks approval: There are unfilled [placeholders].")).to_be_visible()
    print("PASS draft created from evidence and blocked until written")
    page.get_by_role("link", name="Video & images").click()
    expect(page.get_by_text("Captured by FIDEL MEDIA HQ").first).to_be_visible()
    print("PASS test recordings are attached to scenes")
    page.screenshot(path=f"{OUT}/video.png", full_page=True)
    b.close()
assert not errors, errors
print("page errors: []")
