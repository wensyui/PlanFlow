package com.wensyui.planflow;

import android.appwidget.*;
import android.content.*;
import android.os.Build;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.*;
import java.util.*;

@CapacitorPlugin(name="WidgetBridge")
public class WidgetBridge extends Plugin {
    private ComponentName provider(PluginCall call) {
        return new ComponentName(getContext(), TodayWidget.TYPES[call.getInt("kind",0)]);
    }

    @PluginMethod public void pending(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("ops", new JSONArray(TodayWidget.prefs(getContext()).getString("queue:"+call.getString("owner"),"[]")));
            call.resolve(result);
        } catch (JSONException e) { call.reject("无法读取打卡队列",e); }
    }

    @PluginMethod public void publish(PluginCall call) {
        Context c=getContext();
        SharedPreferences p=TodayWidget.prefs(c);
        String owner=call.getString("owner","");
        try {
            synchronized(TodayWidget.class) {
                String key="queue:"+owner;
                JSONArray queue=new JSONArray(p.getString(key,"[]"));
                JSArray ack=call.getArray("ack");
                Set<String> ids=new HashSet<>();
                for(int i=0;i<ack.length();i++)ids.add(ack.getString(i));
                for(int i=queue.length()-1;i>=0;i--)
                    if(ids.contains(queue.getJSONObject(i).getString("id")))queue.remove(i);
                SharedPreferences.Editor edit=p.edit();
                long version=call.getInt("cloudVersion",0);
                if(owner.equals(p.getString("owner","")) && !call.getBoolean("dirty",false)
                    && version<p.getLong("cloudVersion",0) && ack.length()==0){
                    call.resolve();return;
                }
                edit.putLong("cloudVersion",version);
                if(!owner.equals(p.getString("owner","")) || !p.contains("token"))
                    edit.putString("token",UUID.randomUUID().toString());
                if(!edit.putString(key,queue.toString()).putString("owner",owner)
                    .putString("data",call.getString("snapshot","")).commit()) {
                    call.reject("无法保存组件数据");return;
                }
            }
            TodayWidget.refresh(c);
            call.resolve();
        } catch(Exception e){call.reject("组件刷新失败",e);}
    }

    @PluginMethod public void inspect(PluginCall call) {
        Context c=getContext();
        AppWidgetManager manager=AppWidgetManager.getInstance(c);
        ComponentName provider=provider(call);
        boolean registered=false;
        for(AppWidgetProviderInfo info:manager.getInstalledProviders())
            if(provider.equals(info.provider))registered=true;
        JSObject result=new JSObject();
        result.put("registered",registered);
        result.put("supported",Build.VERSION.SDK_INT>=26 && manager.isRequestPinAppWidgetSupported());
        JSONArray instances=new JSONArray();
        for(int id:manager.getAppWidgetIds(provider)){
            JSObject item=new JSObject();
            item.put("id",id);
            item.put("kind",call.getInt("kind",0));
            item.put("config",TodayWidget.config(c,id));
            instances.put(item);
        }
        result.put("instances",instances);
        result.put("count",instances.length());
        call.resolve(result);
    }

    @PluginMethod public void configure(PluginCall call) {
        Context c=getContext();
        int id=call.getInt("id",-1);
        SharedPreferences p=TodayWidget.prefs(c);
        String owner=call.getString("owner","");
        if(id<0 || owner.isEmpty() || !owner.equals(p.getString("owner",""))){call.reject("账号已变化");return;}
        p.edit().putString("config:"+id+":"+owner,call.getObject("config").toString()).remove("page:"+id).apply();
        TodayWidget.refresh(c);
        call.resolve();
    }

    @PluginMethod public void pin(PluginCall call) {
        try {
            AppWidgetManager manager=AppWidgetManager.getInstance(getContext());
            boolean requested=Build.VERSION.SDK_INT>=26 && manager.isRequestPinAppWidgetSupported()
                && manager.requestPinAppWidget(provider(call),null,null);
            JSObject result=new JSObject();
            result.put("requested",requested);
            call.resolve(result);
        }catch(RuntimeException e){call.reject("添加请求失败",e);}
    }

    @Override protected void handleOnNewIntent(Intent i) {
        if(!"com.wensyui.planflow.WIDGET".equals(i.getAction()))return;
        SharedPreferences p=TodayWidget.prefs(getContext());
        String token=p.getString("token",null);
        if(token==null || !token.equals(i.getStringExtra("token")))return;
        JSObject event=new JSObject();
        event.put("owner",p.getString("owner",""));
        event.put("page",i.getStringExtra("page"));
        event.put("task",i.getStringExtra("task"));
        notifyListeners("open",event,true);
        getActivity().setIntent(new Intent(getActivity(),MainActivity.class));
    }
}
