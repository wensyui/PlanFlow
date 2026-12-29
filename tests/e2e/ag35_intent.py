from phase41_schedule_plan import *


def undated_request(browser, url, state, width):
    from datetime import datetime
    now=datetime.now().replace(hour=10,minute=30,second=0).astimezone()
    day=now.date().isoformat()
    app=valid_project("app","App 优化","3.5 测试优化")
    job=valid_project("job","求职","提交申请")
    app["stages"][0]["tasks"][0].update(title="3.5 测试优化",estimatedHours=2,actualHours=4.98)
    job["stages"][0]["tasks"][0].update(title="提交申请",estimatedHours=1,plannedStart=day+"T10:30",plannedEnd=day+"T11:15")
    busy=valid_project("busy","毕业设计","论文排版")
    busy["stages"][0]["tasks"][0].update(title="论文排版",plannedStart=day+"T16:00",plannedEnd=day+"T17:30")
    STATE["data"]["ai-user"]=[app,job,busy]
    context,page=new_page(browser,[],[])
    calls=[]
    context.on("request",lambda r:calls.append(r.url) if r.method=="POST" and "/api/ai/chat" in r.url else None)
    try:
        page.clock.set_fixed_time(now)
        install_ai_routes(context,state)
        open_assistant(page,url)
        login(page,USER_EMAIL)
        page.wait_for_selector("text=服务端已启用",state="attached",timeout=15000)
        page.set_viewport_size({"width":width,"height":800})
        page.set_default_timeout(8000)
        def say(text):
            page.locator(".ai-assistant-composer textarea").fill(text)
            page.get_by_role("button",name="发送",exact=True).click()
        say("我打算做一个半小时的3.5测试优化，然后做一个小时提交申请，你安排下")
        card=page.locator(".planning-session")
        card.get_by_text("希望安排在哪一天",exact=False).wait_for()
        assert all(t in card.inner_text() for t in ["3.5测试优化","90 分钟","提交申请","60 分钟"])
        assert not card.get_by_text("核对并写入").count()
        assert card.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        if width<768:
            say("今天")
        else:
            card.get_by_text("今天自动安排",exact=True).click()
        card.get_by_text("保留并增加",exact=True).wait_for()
        assert "10:30–11:15" in card.inner_text() and not card.get_by_text("修改 10:30").count()
        assert not card.get_by_text("核对并写入").count()
        card.get_by_text("保留并增加",exact=True).click()
        card.get_by_text("核对并写入").click()
        confirm=page.locator(".day-confirm")
        confirm.get_by_text("提交申请",exact=False).first.wait_for()
        assert not STATE["data"]["ai-user"][0]["stages"][0]["tasks"][0].get("plannedStart")
        confirm.get_by_role("button",name="确认全部").click()
        assert wait_cloud(lambda docs:len(docs[1]["stages"][0]["tasks"][0].get("plannedSlots",[]))==2)
        docs=STATE["data"]["ai-user"]
        assert len(docs)==3
        first,second=[p["stages"][0]["tasks"][0] for p in docs[:2]]
        old,extra=sorted(second["plannedSlots"],key=lambda b:b["start"])
        assert old=={"start":day+"T10:30","end":day+"T11:15"}
        minutes=lambda a,b:(datetime.fromisoformat(b)-datetime.fromisoformat(a)).total_seconds()/60
        assert minutes(first["plannedStart"],first["plannedEnd"])==90
        assert minutes(extra["start"],extra["end"])==60 and first["plannedEnd"]<=extra["start"]
        assert not calls,calls
        say("今天下午四点开始做3.5测试优化一个半小时")
        modify=card.locator(".planning-options button").filter(has_text="修改 ")
        modify.wait_for()
        assert card.get_by_text("保留并增加",exact=True).is_visible()
        assert not card.get_by_text("核对并写入").count()
        if width<768:
            say("修改")
        else:
            modify.click()
        overwrite=card.get_by_text("覆盖 16:00–17:30 论文排版",exact=True)
        overwrite.wait_for()
        assert not card.get_by_text("核对并写入").count()
        overwrite.click()
        card.get_by_text("核对并写入").click()
        confirm.get_by_text("论文排版",exact=False).first.wait_for()
        assert STATE["data"]["ai-user"][2]["stages"][0]["tasks"][0]["plannedStart"]==day+"T16:00"
        confirm.get_by_role("button",name="确认全部").click()
        assert wait_cloud(lambda docs: not docs[2]["stages"][0]["tasks"][0].get("plannedStart"))
        saved=STATE["data"]["ai-user"]
        changed=saved[0]["stages"][0]["tasks"][0]
        assert changed["plannedStart"]==day+"T16:00" and changed["plannedEnd"]==day+"T17:30"
        assert len(changed.get("plannedSlots",[]))<=1
        assert saved[1]["stages"][0]["tasks"][0]["plannedSlots"]==second["plannedSlots"]
        assert not calls,calls
        print("PASS undated request, append, modify and explicit conflict selection",width)
    finally:
        context.close()


def spoken_schedule(browser, url, state, width):
    from datetime import date, datetime
    today=date.today().isoformat()
    reading=valid_project("reading", "毕业设计", "文献调研")
    reading["stages"][0]["tasks"][0].update(title="文献调研",plannedStart=today+"T14:00",plannedEnd=today+"T15:30")
    app=valid_project("app", "app优化", "3.5 测试优化")
    app["stages"][0]["tasks"][0].update(title="3.5 测试优化",actualHours=4.98,estimatedHours=2)
    choices=[valid_project("match-"+str(i),name,"测试优化") for i,name in enumerate(["软件项目","论文项目"])]
    for p in choices:
        p["stages"][0]["tasks"][0].update(title="测试优化",estimatedHours=0)
    STATE["data"]["ai-user"]=[reading,app,*choices]
    context,page=new_page(browser,[],[])
    calls=[]
    def count_models(request):
        if request.method=="POST" and "/api/ai/chat" in request.url:
            calls.append(request.url.split("?")[0])
    context.on("request",count_models)
    try:

        page.clock.set_fixed_time(datetime.now().replace(hour=10,minute=0).astimezone())
        install_ai_routes(context,state)
        open_assistant(page,url)
        login(page,USER_EMAIL)
        page.wait_for_selector("text=服务端已启用",state="attached",timeout=15000)
        page.set_viewport_size({"width":width,"height":800})
        page.set_default_timeout(6000)
        confirm=page.locator(".day-confirm")
        def say(q):
            page.locator(".ai-assistant-composer textarea").fill(q)
            page.get_by_role("button",name="发送",exact=True).click()
        bar=page.locator(".planning-session")
        page.evaluate("Object.defineProperty(navigator, 'clipboard', {configurable:true,value:{writeText:async text=>{window.copied=text}}})")
        say("今天下午做一下测试优化")
        options=bar.locator(".planning-options")
        options.get_by_text("软件项目",exact=False).wait_for()
        assert options.locator("button").count()==2
        assert options.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        if width<768:
            options.get_by_text("论文项目",exact=False).click()
        else:
            say("论文项目")
        bar.get_by_text("需要多少分钟",exact=False).wait_for()
        say("一个半小时")
        bar.locator(".draft-summary").get_by_text("90 分钟",exact=False).wait_for()
        assert "论文项目" in bar.locator(".draft-summary").inner_text()
        copies=page.locator(".schedule-request").get_by_role("button",name="复制消息")
        assert copies.count()==2
        for index,expected in enumerate(["今天下午做一下测试优化","一个半小时"]):
            copies.nth(index).click()
            assert page.evaluate("window.copied")==expected
        assert page.locator(".schedule-request").evaluate("el=>el.scrollWidth<=el.clientWidth+1")
        bar.get_by_text("结束规划").click()
        say("今晚八点到九点洗衣服")
        options.get_by_text("新建临时任务",exact=True).click()
        bar.locator(".draft-summary").get_by_text("20:00–21:00",exact=False).wait_for()
        bar.get_by_text("核对并写入").click()
        confirm.get_by_text("洗衣服",exact=False).wait_for()
        confirm.get_by_text("取消",exact=True).click()
        assert not any(p["id"]=="__planflow_inbox__" for p in STATE["data"]["ai-user"])
        bar.get_by_text("结束规划").click()
        say("我打算今天下午三点开始做3.5 测试优化一个半小时")
        bar.get_by_text("指定时间不可用",exact=False).wait_for()
        assert not bar.get_by_text("核对并写入").count()
        say("把它改到下午四点")
        bar.locator(".draft-summary").get_by_text("16:00–17:30",exact=False).wait_for()
        bar.get_by_text("结束规划").click()
        for i,q in enumerate([
            "嗯。今天我打算在下午做完文献阅读之后休息半个小时，之后再进行。App 优化的3.5阶段工作半个小时",
            "3.5的测试优化，要工作一个半小时吧",
            "把它放到下午4:00开始",
            "帮我放到今日计划里面",
        ]):
            page.locator(".ai-assistant-composer textarea").fill(q)
            page.get_by_role("button",name="发送",exact=True).click()
            page.locator(".ai-assistant-composer textarea").evaluate("el=>el.blur()")
            target=page.locator(".draft-summary") if i<3 else confirm
            target.get_by_text("16:30" if i==0 else "17:30",exact=False).first.wait_for()
            preview=target.inner_text()
            assert "15:30" in preview and "30 分钟" in preview and "16:00" in preview,preview
            assert not STATE["data"]["ai-user"][1]["stages"][0]["tasks"][0].get("plannedStart")
            if i<3:
                assert not confirm.count()
                bar=page.locator(".planning-session")
                assert bar.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
                assert target.evaluate("el=>el.offsetHeight") < (115 if width<768 else 140)
                assert page.locator(".ai-assistant-composer textarea").bounding_box()["y"]<780
        assert calls==[],calls
        state["status_fail_once"]=True
        apply=confirm.get_by_role("button",name="确认全部",exact=True)
        apply.click()
        confirm.get_by_text("未能完成确认",exact=False).wait_for()
        assert not STATE["data"]["ai-user"][1]["stages"][0]["tasks"][0].get("plannedStart")
        assert "16:00–17:30" in confirm.inner_text()
        apply.click()
        assert wait_cloud(lambda docs: docs[1]["stages"][0]["tasks"][0].get("plannedEnd")==today+"T17:30")
        docs=STATE["data"]["ai-user"]
        assert docs[1]["stages"][0]["tasks"][0]["plannedStart"]==today+"T16:00"
        assert docs[0]["stages"][0]["tasks"][0]["plannedEnd"]==today+"T15:30"
        assert not state["chat_requests"]
        page.goto(url+"/#schedule")
        scheduled=page.locator('.schedule-block[title*="16:00 – 17:30 · 3.5 测试优化"]')
        scheduled.wait_for(timeout=10000)
        page.reload()
        scheduled.wait_for(timeout=15000)
        assert scheduled.count()==1
        assert page.locator('.schedule-block[title*="14:00 – 15:30 · 文献调研"]').count()==1
        assert page.locator(".schedule-block").count()==2
        page.goto(url+"/#assistant")
        page.wait_for_selector("text=服务端已启用",state="attached",timeout=15000)
        print("PASS confirmation retry, reload and exactly two slots, chat requests",len(calls),width)
        def apply_day(title):
            bar.get_by_text("核对并写入",exact=True).click()
            confirm.locator("section").get_by_text(title,exact=False).first.wait_for()
            assert confirm.evaluate("el=>!!el.closest('.ai-assistant-thread') && !el.closest('[role=dialog]') && el.scrollWidth<=el.clientWidth+1")
            panels=confirm.locator(".schedule-compare section")
            if panels.count()==2:
                left,right=[panels.nth(j).bounding_box() for j in range(2)]
                if width<768:
                    assert right["y"]>=left["y"]+left["height"]
                else:
                    assert right["x"]>=left["x"]+left["width"]
            confirm.get_by_role("button",name="确认全部",exact=True).click()
            confirm.wait_for(state="detached")
        def inbox_task(docs):
            return next((t for p in docs if p["id"]=="__planflow_inbox__" for s in p["stages"] for t in s["tasks"] if t["title"]=="学习"),{})
        say("今天下午四点到五点半改成学习")
        options.get_by_text("新建临时任务",exact=True).click()
        bar.get_by_text("将释放的时段").wait_for()
        assert "3.5 测试优化" in bar.inner_text()
        assert not inbox_task(STATE["data"]["ai-user"])
        apply_day("学习")
        assert wait_cloud(lambda docs: inbox_task(docs).get("plannedEnd")==today+"T17:30")
        assert not STATE["data"]["ai-user"][1]["stages"][0]["tasks"][0].get("plannedStart")
        receipt=page.locator(".ai-assistant-thread .schedule-result")
        assert "16:00–17:30 · 学习" in receipt.inner_text()
        assert "移出 1 项" in receipt.inner_text()
        say("把学习挪到晚上七点半")
        bar.get_by_text("核对并写入",exact=True).click()
        confirm.get_by_text("19:30–21:00",exact=True).wait_for()
        say("把它改到晚上八点")
        confirm.wait_for(state="detached")
        bar.get_by_text("20:00–21:30",exact=False).wait_for()
        assert inbox_task(STATE["data"]["ai-user"])["plannedStart"]==today+"T16:00"
        apply_day("学习")
        assert wait_cloud(lambda docs: inbox_task(docs).get("plannedEnd")==today+"T21:30")
        assert inbox_task(STATE["data"]["ai-user"])["plannedStart"]==today+"T20:00"
        say("今天下午全部重新安排，只做学习半小时")
        bar.get_by_text("将释放的时段").wait_for()
        apply_day("文献调研")
        assert wait_cloud(lambda docs: len(inbox_task(docs).get("plannedSlots",[]))==2)
        docs=STATE["data"]["ai-user"]
        assert not docs[0]["stages"][0]["tasks"][0].get("plannedStart")
        assert any(s["start"]==today+"T20:00" for s in inbox_task(docs)["plannedSlots"])
        say("今天下午再加半小时学习")
        apply_day("学习")
        assert wait_cloud(lambda docs: len(inbox_task(docs).get("plannedSlots",[]))==3)
        assert not state["chat_requests"]
        before=inbox_task(STATE["data"]["ai-user"])["plannedSlots"]
        say("把学习移到晚上九点")
        options.get_by_text("20:00–21:30").click()
        apply_day("学习")
        assert wait_cloud(lambda docs:any(s["start"]==today+"T21:00" and s["end"]==today+"T22:30" for s in inbox_task(docs)["plannedSlots"]))
        after=inbox_task(STATE["data"]["ai-user"])["plannedSlots"]
        assert len(after)==3 and all(s in after for s in before if s["start"]!=today+"T20:00")
        assert calls==[],calls
        print("PASS spoken schedule, overwrite, move, replan and supplement",width)
    finally:
        context.close()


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
            assert modal.evaluate("el=>!!el.closest('.ai-assistant-thread') && !el.closest('[role=dialog]')")
            items=modal.locator(".schedule-items")
            if items.count():
                assert not items.evaluate("el=>el.open")
                items.locator("summary").click()
            assert all(s in modal.inner_text() for s in expected), modal.inner_text()
            if "仅模拟" in expected:
                assert not modal.get_by_text("按原流程发送原文").count()
            modal.get_by_text("返回修改").click()
            assert box.input_value() == q
        def submit(text):
            box.fill(text)
            page.get_by_role("button", name="发送", exact=True).click()
            modal.wait_for()
            assert modal.evaluate("el=>!!el.closest('.ai-assistant-thread') && !el.closest('[role=dialog]')")
            items=modal.locator(".schedule-items")
            if items.count():
                assert not items.evaluate("el=>el.open")
                items.locator("summary").click()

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
        modal.locator(".schedule-analysis > summary").click()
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
                for width in [1366,375]:
                    reset_state()
                    undated_request(browser,url,state,width)
                    reset_state()
                    spoken_schedule(browser,url,state,width)
                reset_state()
                STATE["data"]["ai-user"]=projects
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
