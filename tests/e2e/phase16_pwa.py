"""Phase 16: production-preview PWA checks.

Service workers only register in PROD, so this script builds first and runs
`vite preview`. It does not connect to Supabase or deploy anything.
"""

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))

from phase1_fixes import free_port, wait_url  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]


def start_preview(port):
    node = shutil.which("node") or "node"
    vite = ROOT / "node_modules" / "vite" / "bin" / "vite.js"
    env = os.environ.copy()
    env["VITE_SUPABASE_URL"] = ""
    env["VITE_SUPABASE_ANON_KEY"] = ""
    env["VITE_SUPABASE_PUBLISHABLE_KEY"] = ""
    proc = subprocess.Popen(
        [node, str(vite), "preview", "--port", str(port), "--strictPort"],
        cwd=str(ROOT), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
    )
    wait_url(f"http://localhost:{port}")
    return proc


def stop_process(proc):
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        proc.terminate()


def test_icons_and_manifest(browser, url):
    context = browser.new_context()
    page = context.new_page()
    try:
        for name, size in (("icon-192.png", "192x192"), ("icon-512.png", "512x512"), ("apple-touch-icon.png", None)):
            response = page.request.get(f"{url}/{name}")
            assert response.status == 200, (name, response.status)
            assert response.headers.get("content-type", "").startswith("image/png"), (name, response.headers)
        manifest = json.loads(page.request.get(f"{url}/manifest.webmanifest").text())
        sizes = {(icon.get("sizes"), icon.get("type")) for icon in manifest["icons"]}
        assert ("192x192", "image/png") in sizes, sizes
        assert ("512x512", "image/png") in sizes, sizes
        print("PASS PWA PNG icons and manifest entries")
    finally:
        context.close()


def test_first_load_offline_and_update_prompt(browser, url):
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(url, wait_until="networkidle", timeout=60000)
        page.evaluate("async () => { if (navigator.serviceWorker) await navigator.serviceWorker.ready }")
        page.wait_for_function("""async () => {
          const keys = await caches.keys();
          const cache = await caches.open(keys[0]);
          const urls = (await cache.keys()).map(request => request.url);
          return urls.some(url => url.includes('/assets/') && url.endsWith('.js'))
            && urls.some(url => url.includes('/assets/') && url.endsWith('.css'));
        }""", timeout=15000)
        context.set_offline(True)
        page.reload(wait_until="domcontentloaded", timeout=30000)
        page.wait_for_timeout(1500)
        assert page.locator("h1").first.inner_text().strip() != "", "offline shell did not render"
        assert page.evaluate("document.getElementById('root').innerHTML.length") > 0
        assert page.evaluate("document.documentElement.scrollWidth - window.innerWidth") <= 1
        assert not errors, errors
        print("PASS first online load caches assets and offline reload renders the app")

        page.evaluate("window.dispatchEvent(new Event('planflow:sw-update'))")
        page.wait_for_selector(".update-banner", timeout=3000)
        assert page.locator(".update-banner span").inner_text().strip() == "新版"
        print("PASS PWA update banner responds to service-worker update event")
    finally:
        context.close()


def test_service_worker_update(browser, url):
    sw_path = ROOT / "dist" / "sw.js"
    original = sw_path.read_text(encoding="utf-8")
    context = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
    page = context.new_page()
    try:
        page.goto(url, wait_until="networkidle", timeout=60000)
        page.evaluate("async () => { if (navigator.serviceWorker) await navigator.serviceWorker.ready }")
        sw_path.write_text(original + "\n// phase16 update probe\n", encoding="utf-8")
        page.evaluate("async () => { const registration = await navigator.serviceWorker.getRegistration(); await registration.update(); }")
        page.wait_for_selector(".update-banner", timeout=15000)
        assert page.locator(".update-banner span").inner_text().strip() == "新版"
        page.get_by_role("button", name="立即更新").click()
        page.wait_for_load_state("domcontentloaded", timeout=15000)
        page.wait_for_selector(".app-shell", timeout=15000)
        assert page.evaluate("!!navigator.serviceWorker.controller")
        print("PASS real service-worker update exposes banner and activates the new worker")
    finally:
        sw_path.write_text(original, encoding="utf-8")
        context.close()


def main():
    npm = shutil.which("npm") or shutil.which("npm.cmd") or "npm"
    subprocess.run([npm, "run", "build"], cwd=str(ROOT), check=True, stdout=subprocess.DEVNULL)
    port = free_port()
    proc = None
    try:
        proc = start_preview(port)
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                test_icons_and_manifest(browser, url)
                test_first_load_offline_and_update_prompt(browser, url)
                test_service_worker_update(browser, url)
            finally:
                browser.close()
        print("ALL PHASE 16 PWA TESTS PASSED")
    finally:
        if proc:
            stop_process(proc)


if __name__ == "__main__":
    main()
