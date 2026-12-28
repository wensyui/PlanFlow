from phase41_schedule_plan import *


def intent(browser, url, state):
    context, page = new_page(browser, [], [])
    try:
        install_ai_routes(context, state)
        open_assistant(page, url)
        login(page, USER_EMAIL)
        page.wait_for_selector("text=服务端已启用", state="attached", timeout=15000)
        box = page.locator(".ai-assistant-composer textarea")
        modal = page.locator(".planning-intent")
        page.set_default_timeout(7000)
        for q, expected in [
            ("今晚重新安排，保留英语，去掉阅读，再加一个投简历", ["重新排程","保留排程 · 英语","移出排程 · 阅读","投简历"]),
            ("今晚再加一个任务", ["增量排程","请补充事项名称"]),
            ("把英语改到九点", ["调整排程","请指定日期"]),
            ("如果重新安排今晚会怎么样", ["仅模拟"])
        ]:
            box.fill(q)
            page.get_by_role("button", name="发送", exact=True).click()
            modal.wait_for()
            assert all(s in modal.inner_text() for s in expected), modal.inner_text()
            if "仅模拟" in expected:
                assert not modal.get_by_text("按原流程发送原文").count()
            modal.get_by_text("返回修改").click()
            assert box.input_value() == q
        def submit(text):
            box.fill(text)
            page.get_by_role("button", name="发送", exact=True).click()
            modal.wait_for()

        def resume():
            modal.get_by_text("继续补充").click()
            modal.wait_for(state="hidden")

        submit("把完成任务书改到九点")
        assert "请指定日期" in modal.inner_text()
        resume()
        submit("明晚")
        assert "21:00–21:30" in modal.inner_text(), modal.inner_text()
        resume()
        page.locator(".planning-session").get_by_text("结束规划").click()
        submit("明晚重新安排，只做绘画和健身")
        assert "「绘画」需要多少分钟" in modal.inner_text()
        resume()
        bar=page.locator(".planning-session")
        bar.get_by_role("button",name="30 分钟",exact=True).click()
        assert "「健身」需要多少分钟" in modal.inner_text()
        resume()
        submit("45分钟")
        assert "时间表已生成" in modal.inner_text()
        resume()
        box.fill("确认执行")
        page.get_by_role("button", name="发送", exact=True).click()
        page.locator(".day-confirm").get_by_text("取消",exact=True).click()
        assert not any(p["id"]=="__planflow_inbox__" for p in STATE["data"]["ai-user"])
        bar.get_by_text("结束规划").click()
        submit("明天19:00-20:00重新安排")
        preview = modal.locator(".release-preview")
        assert "可用 0 → 60 分钟" in preview.inner_text(), modal.inner_text()
        assert "已有时间块" in preview.inner_text()
        modal.get_by_text("返回修改").click()
        page.get_by_role("button",name="分析选项").click()
        page.locator(".planning-preferences summary").click()
        page.get_by_label("可用时间至").fill("22:45")
        page.get_by_text("添加休息时段",exact=False).click()
        page.get_by_label("休息 1 开始").fill("18:00")
        page.get_by_label("休息 1 结束").fill("19:30")
        page.get_by_role("button", name="保存记忆").click()
        dinner_plan="明晚重新安排，先做饭吃饭90分钟，再催数据集30分钟，然后填写任务书30分钟、百度地图年审30分钟，最后投简历45分钟"
        submit(dinner_plan)
        day=modal.locator(".day-preview")
        assert "还缺 30 分钟" in day.inner_text(), modal.inner_text()
        resume()
        bar.get_by_text("本次用",exact=False).click()
        assert "剩余 60 分钟" in day.inner_text()
        resume()
        bar.get_by_text("结束规划").click()
        submit(dinner_plan)
        day.get_by_text("本次用",exact=False).click()
        assert "剩余 60 分钟" in day.inner_text()
        assert day.locator(".day-preview-row").count()==5
        modal.get_by_text("返回修改").click()
        page.get_by_role("button",name="分析选项").click()
        page.get_by_label("休息 1 用途").select_option("dinner")
        page.get_by_role("button",name="保存记忆").click()
        submit(dinner_plan)
        assert "剩余 60 分钟" in day.inner_text()
        modal.get_by_text("返回修改").click()
        # Use tomorrow evening so this scenario remains reproducible after 18:00.
        calls_before=len(state["chat_requests"])
        submit("我想改一下明天晚上的计划，先做饭吃饭一个半小时，再催毕设实验数据集半小时，然后重新填写任务书、百度地图平台年审30分钟，最后投递简历")
        assert modal.locator("li").count()==5,modal.inner_text()
        assert "「投递简历」需要多少分钟" in modal.inner_text(),modal.inner_text()
        resume()
        changed=STATE["data"]["ai-user"][0]["stages"][0]["tasks"][4]
        changed.pop("plannedStart")
        changed.pop("plannedEnd")
        STATE["versions"]["ai-user"]=STATE["versions"].get("ai-user",0)+1
        page.evaluate("window.dispatchEvent(new Event('online'))")
        bar.get_by_text("检测到",exact=False).wait_for()
        submit("我刚刚拿出去一个任务了，你重新看一下")
        assert "待排期任务五 已移出当日排程" in modal.inner_text(),modal.inner_text()
        resume()
        submit("重新安排明晚，其他没有给时间的就按照临时任务原来的时长。")
        assert "重新填写任务书 · 30 分钟" in modal.inner_text()
        resume()
        submit("投简历要给45分钟，其他的没给的时间就是临时任务的时长。")
        assert "剩余 60 分钟" in day.inner_text(),modal.inner_text()
        assert day.locator(".day-preview-row").count()==5
        assert "0 tokens" in modal.locator(".planning-usage").inner_text()
        assert len(state["chat_requests"])==calls_before
        modal.get_by_text("核对全部变更").click()
        page.locator(".day-confirm").get_by_text("取消",exact=True).click()
        bar.get_by_text("结束规划").click()
        submit("今晚重新安排，保留英语，先做饭90分钟，再催数据集30分钟，然后填写任务书、百度地图年审，最后投递简历")
        resume()
        assert box.input_value() == ""
        page.locator('.sidebar .nav-item[data-nav="总览"]').click()
        page.wait_for_selector(".welcome-row")
        page.locator('.sidebar .nav-item[data-nav="AI 助手"]').click()
        page.locator(".planning-session").get_by_text("继续规划", exact=False).wait_for()
        page.locator(".planning-session").get_by_text("刷新数据").click()
        modal.get_by_text("当前数据与上次核对一致。").wait_for()
        resume()
        submit("投简历给45分钟")
        assert "投递简历 · 45 分钟" in modal.inner_text()
        assert "保留排程 · 英语" in modal.inner_text()
        assert modal.locator("li").count() == 5
        resume()
        submit("第二个任务不要了")
        assert modal.locator("li").count() == 4
        resume()
        submit("再加半小时运动")
        assert "运动 · 30 分钟" in modal.inner_text()
        resume()
        box.fill("算了")
        page.get_by_role("button", name="发送", exact=True).click()
        page.locator(".planning-session").wait_for(state="detached")
        submit("今晚重新安排，只做校对")
        modal.get_by_text("都不是，拟新增临时任务").click()
        assert "拟新增临时任务 · 收集箱" in modal.inner_text()
        modal.get_by_text("返回修改").click()
        submit("今晚重新安排，只做校对材料、重新填写任务书、联系导师")
        assert "完成任务书" in modal.inner_text()
        assert "重新填写任务书 · 30 分钟" in modal.inner_text(), modal.inner_text()
        assert "拟新增临时任务" in modal.inner_text()
        modal.locator("li").filter(has_text="联系导师").get_by_role("button",name="15 分钟",exact=True).click()
        modal.locator("li button").filter(has_text="实习项目").click()
        assert "校对材料 · 120 分钟" in modal.inner_text()
        resume()
        submit("先做联系导师")
        assert "联系导师 · 15 分钟" in modal.locator("li").first.inner_text()
        assert "校对材料 · 120 分钟" in modal.inner_text()
        resume()
        submit("校对材料给45分钟")
        assert "校对材料 · 45 分钟" in modal.inner_text()
        resume()
        submit("重新安排今晚")
        resume()
        page.get_by_role("button", name="新建会话").click()
        page.get_by_role("button", name="确认清除并新建").click()
        page.locator(".planning-session").wait_for(state="detached")
        assert state["cleared"] == 1
        submit(dinner_plan)
        modal.get_by_text("核对全部变更").click()
        confirm=page.locator(".day-confirm")
        assert "新增临时任务 3 项" in confirm.inner_text(), confirm.inner_text()
        assert "已有时间块" in confirm.inner_text()
        confirm.get_by_text("取消",exact=True).click()
        assert not any(p["id"]=="__planflow_inbox__" for p in STATE["data"]["ai-user"])
        submit(dinner_plan)
        modal.get_by_text("核对全部变更").click()
        pref_key = "planflow-planning-preferences-v1:ai-user"
        saved = page.evaluate("key=>localStorage.getItem(key)",pref_key)
        assert saved
        page.evaluate("key=>localStorage.removeItem(key)",pref_key)
        confirm.get_by_role("button",name="确认全部",exact=True).click()
        confirm.get_by_text("数据或规划偏好已变化",exact=False).wait_for()
        assert not any(p["id"]=="__planflow_inbox__" for p in STATE["data"]["ai-user"])
        page.evaluate("([key,value])=>localStorage.setItem(key,value)",[pref_key,saved])
        confirm.get_by_text("返回调整").click()
        modal.get_by_text("核对全部变更").click()
        confirm.get_by_role("button",name="确认全部",exact=True).click()
        confirm.wait_for(state="detached")
        assert wait_cloud(lambda docs:any(p["id"]=="__planflow_inbox__" for p in docs))
        docs=STATE["data"]["ai-user"]
        added=next(p for p in docs if p["id"]=="__planflow_inbox__")["stages"][0]["tasks"]
        assert len(added)==3, added
        existing=docs[0]["stages"][0]["tasks"]
        assert not existing[2].get("plannedStart")
        assert existing[0]["plannedStart"].endswith("T20:00")
        assert not state["chat_requests"]
        box.fill("如果重新安排今晚会怎么样")
        page.set_viewport_size({"width":375,"height":820})
        page.get_by_role("button", name="发送", exact=True).click()
        import json
        requests=[]
        def respond(route):
            body=route.request.post_data_json
            requests.append(body)
            assert route.request.headers.get("x-planflow-expert")=="intent"
            payload=json.loads(body["messages"][0]["content"])
            assert set(payload)=={"today","source"} and len(body["messages"])==1
            valid={"mode":"replace","scope":{},"ordered":False,"simulate":True,"taskSource":"existing",
                   "items":[],"preserve":[],"removeFromSchedule":[],"missing":[],"constraints":[]}
            route.fulfill(json={"reply":"invalid" if len(requests)==1 else json.dumps(valid),
                                "usage":{"totalTokens":120},"usageRecorded":True,"costCny":0.001})
        page.route("**/api/ai/chat", respond)
        modal.get_by_text("用模型解析").click()
        modal.get_by_text("模型未返回有效结果", exact=False).wait_for()
        assert "仅模拟" in modal.inner_text()
        modal.get_by_text("用模型解析").click()
        modal.get_by_text("恢复本地方案").click()
        modal.get_by_text("用模型解析").click()
        modal.get_by_text("已复用本次解析结果",exact=False).wait_for()
        assert len(requests)==2
        assert "240 tokens" in modal.locator(".planning-usage").inner_text()
    finally:
        context.close()


def main():
    mock_port = free_port()
    server = QuietServer(("127.0.0.1", mock_port), MockHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    proc = None
    try:
        reset_state()
        projects = fixture()
        from datetime import date, timedelta
        tomorrow = (date.today()+timedelta(days=1)).isoformat()
        projects[0]["stages"][0]["tasks"][2].update(plannedStart=tomorrow+"T19:00", plannedEnd=tomorrow+"T20:00")
        projects[0]["stages"][0]["tasks"][4].update(plannedStart=tomorrow+"T22:00", plannedEnd=tomorrow+"T22:30")
        projects[0]["stages"][0]["tasks"][0].update(title="完成任务书", estimatedHours=1, actualHours=0.5)
        projects[0]["stages"][0]["tasks"][1].update(title="校对材料", estimatedHours=1)
        other = valid_project("match-other", "实习项目", "校对材料")
        other["stages"][0]["tasks"][0].update(title="校对材料", estimatedHours=2)
        projects.append(other)
        STATE["data"]["ai-user"] = projects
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
                intent(browser, url, state)
            finally:
                browser.close()
        print("AG35 INTENT E2E TESTS PASSED")
    finally:
        if proc is not None:
            stop_process(proc)
        server.shutdown()


if __name__ == "__main__":
    main()
