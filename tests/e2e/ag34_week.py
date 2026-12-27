from phase41_schedule_plan import *


def week(browser, url, state):
    context, page = new_page(browser, [], [])
    try:
        install_ai_routes(context, state)
        open_assistant(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector("text=服务端已启用", state="attached", timeout=15000)
        page.get_by_role("button",name="分析选项").click()
        page.locator(".planning-preferences summary").click()
        shares=page.locator(".planning-share input")
        divider=page.locator(".share-divider").first
        bar=page.locator(".share-bar").first.bounding_box()
        divider.hover()
        page.mouse.down()
        page.mouse.move(bar["x"]+bar["width"]*.7,bar["y"]+5,steps=8)
        page.mouse.up()
        assert shares.nth(0).input_value()=="70"
        shares.nth(0).fill("60")
        assert shares.nth(1).input_value()=="40"
        lock=page.locator(".share-row button").first
        lock.click()
        assert shares.nth(1).is_disabled()
        lock.click()
        page.get_by_role("button",name="保存记忆").click()
        page.set_viewport_size({"width": 375, "height": 820})
        page.locator(".ai-assistant-composer textarea").fill("重新安排未来七天计划 09:00-12:00、14:00-18:00")
        page.get_by_role("button", name="发送").click()
        modal=page.locator(".week-setup")
        modal.wait_for(timeout=8000)
        assert not state["chat_requests"]
        assert modal.locator('input[type="number"]').evaluate_all("els=>els.map(e=>e.value)") == ["60","40"]
        assert not modal.locator(".share-divider").first.is_visible()
        slider=modal.locator('input[type="range"]').first
        slider.press("ArrowRight")
        assert modal.locator('input[type="number"]').last.input_value()=="35"
        slider.press("ArrowLeft")
        modal.locator(".select-trigger").first.click()
        page.locator(".select-option").filter(has_text="自定占比").last.click()
        assert modal.locator('input[type="number"]').count()==2
        assert "按权重" in modal.inner_text()
        remember=modal.get_by_label("在此设备记住项目权重",exact=False)
        assert not remember.is_checked()
        remember.check()
        assert modal.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        import json
        failed=[]
        def offline(route):
            failed.append(json.loads(route.request.post_data))
            route.abort("failed")
        page.route("**/api/ai/chat/stream",offline,times=1)
        modal.get_by_role("button",name="生成七天预览").click()
        page.get_by_text("查看诊断").last.wait_for(timeout=8000)
        assert page.evaluate("()=>Object.keys(localStorage).some(k=>k.startsWith('planflow-week-defaults-v1:'))")
        assert "Failed to fetch" not in page.locator("body").inner_text()
        assert page.locator(".agenda-days").is_visible()
        assert page.get_by_role("button",name="确认排期").count()==0
        page.get_by_role("button",name="重试",exact=True).last.click()
        modal.get_by_role("button",name="生成七天预览").click()
        page.get_by_role("button",name="确认排期").wait_for(timeout=12000)
        page.get_by_text("目标与实际占比",exact=False).last.click()
        assert "目标 60%" in page.locator("[data-ai-schedule-preview]").last.inner_text()
        body=state["chat_requests"][-1]
        assert failed[0]["clientMessageId"]==body["clientMessageId"]
        assert "context" not in body and "messages" not in body
        blocks=body["suggestedAction"]["changes"]["blocks"]
        assert len(blocks)>20 and len(set(b["start"][:10] for b in blocks))==7
        for width in (320,375,768,1366):
            page.set_viewport_size({"width":width,"height":820})
            card=page.locator("[data-ai-schedule-preview]").last
            widths=[]
            for button in page.locator(".agenda-days button").all():
                button.click()
                widths.append(card.bounding_box()["width"])
            assert max(widths)-min(widths)<1,widths
            assert page.locator(".week-stack").is_visible()==(width>=768)
            assert page.locator(".week-stack i").count()==2
            assert page.locator(".week-legend b").count()==2
            assert page.locator(".week-legend .week-desktop").first.is_visible()==(width>=768)
            if width==1366:
                page.locator(".agenda").screenshot(path="node_modules/.tmp/ag34-desktop.png")
            assert card.bounding_box()["width"]<=page.locator(".ai-assistant-message.assistant").last.bounding_box()["width"]+1
            if width==375:
                page.locator(".agenda").screenshot(path="node_modules/.tmp/ag34-mobile.png")
            assert page.locator(".agenda section").count()==1
            assert page.locator(".agenda").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
        page.get_by_role("button",name="查看全部七天").click()
        assert page.locator(".agenda section").count()==7
        print("PASS mobile and desktop week setup, no context, seven days")
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    proc = None
    try:
        reset_state()
        STATE["data"]["ai-user"] = fixture()
        for task in STATE["data"]["ai-user"][0]["stages"][0]["tasks"]:
            task["estimatedHours"]=20
            task["startDate"]=""
        STATE["data"]["ai-user"][0]["stages"][0]["tasks"][0]["title"]="短"
        STATE["data"]["ai-user"][0]["stages"][0]["tasks"][1]["title"]="较长的任务名称"*10
        other=valid_project("sched-p2","第二个项目","独立任务")
        other["color"]="#008877"
        other["stages"][0]["tasks"][0].update(estimatedHours=12,startDate="")
        STATE["data"]["ai-user"].append(other)
        state = {
            "chat_requests": [],
            "messages": [],
            "generation": 1,
            "cleared": 0,
            "operation": None,
            "proposal_id": None,
        }
        port = free_port()
        proc = start_vite(port, {
            "VITE_SUPABASE_URL": f"http://127.0.0.1:{mock_port}",
            "VITE_SUPABASE_ANON_KEY": "test-anon-key",
            "VITE_AI_LAB_ENABLED": "true",
            "VITE_AI_WRITE_LAB_ENABLED": "true",
        })
        url = f"http://localhost:{port}"
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(channel="chrome", headless=True)
            except Exception:
                browser = playwright.chromium.launch(headless=True)
            try:
                week(browser, url, state)
            finally:
                browser.close()
        print("ALL SMART DAILY PLAN E2E TESTS PASSED")
    finally:
        if proc is not None:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
