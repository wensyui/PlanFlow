package com.wensyui.planflow;

import android.app.*;
import android.appwidget.*;
import android.content.*;
import android.os.Bundle;
import org.json.*;
import com.getcapacitor.JSObject;
import java.text.SimpleDateFormat;
import java.util.*;

public class TodayWidget extends AppWidgetProvider {
    static final Class<?>[] TYPES={TodayWidget.class,ScheduleWidget.class,DayWidget.class,HabitWidget.class,TimerWidget.class};
    static final String[] NAMES={"当前重点","每日计划","重要日","打卡","番茄钟"};
    static final String[] PAGES={"schedule","schedule","important-days","checkin","home"};

    static SharedPreferences prefs(Context c){return c.getSharedPreferences("today-widget",0);}
    static String local(String format){return new SimpleDateFormat(format,Locale.US).format(new Date());}

    static JSONObject config(Context c,int id){
        SharedPreferences p=prefs(c);
        try{
            String raw=p.getString("config:"+id+":"+p.getString("owner",""),null);
            if(raw!=null)return new JSONObject(raw);
        }catch(JSONException ignored){}
        JSObject defaults=new JSObject();
        defaults.put("theme","auto");defaults.put("pin","");defaults.put("size",15);
        defaults.put("private",false);defaults.put("art",true);defaults.put("opacity",100);
        defaults.put("radius",18);defaults.put("single",false);
        return defaults;
    }

    static void refresh(Context c){
        for(int k=0;k<TYPES.length;k++)update(c,k);
        scheduleChange(c);
    }

    // A single non-waking alarm for all widget instances. The launcher also requests periodic updates.
    static void scheduleChange(Context c){
        AlarmManager alarms=c.getSystemService(AlarmManager.class);
        Intent intent=new Intent(c,TodayWidget.class).setAction("planflow.change");
        PendingIntent pi=PendingIntent.getBroadcast(c,32002,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        AppWidgetManager manager=AppWidgetManager.getInstance(c);
        boolean installed=false;
        for(Class<?> type:TYPES)if(manager.getAppWidgetIds(new ComponentName(c,type)).length>0)installed=true;
        if(!installed){alarms.cancel(pi);return;}
        try{
            JSONObject d=today(new JSONObject(prefs(c).getString("data","{}")));
            if(d==null){alarms.cancel(pi);return;}
            Calendar midnight=Calendar.getInstance();
            midnight.add(Calendar.DATE,1);
            midnight.set(Calendar.HOUR_OF_DAY,0);
            midnight.set(Calendar.MINUTE,0);
            midnight.set(Calendar.SECOND,1);
            long next=midnight.getTimeInMillis(),now=System.currentTimeMillis();
            SimpleDateFormat format=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm",Locale.US);
            JSONArray slots=d.getJSONArray("slots");
            boolean focusInstalled=manager.getAppWidgetIds(new ComponentName(c,TodayWidget.class)).length>0;
            boolean pending=false;
            for(int i=0;i<slots.length();i++){
                JSONObject slot=slots.getJSONObject(i);
                for(String key:new String[]{"start","end"}){
                    long at=format.parse(slot.getString(key)).getTime();
                    if(at>now){
                        next=Math.min(next,at);
                        pending=true;
                    }
                }
            }
            // A minute tick only redraws current focus. A late delivery past a task
            // boundary must refresh the schedule and other cards as well.
            if(focusInstalled && pending){
                intent.putExtra("boundary",next);
                pi=PendingIntent.getBroadcast(c,32002,intent,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
                next=Math.min(next,(now/60000L+1)*60000L);
            }
            if(android.os.Build.VERSION.SDK_INT<31 || alarms.canScheduleExactAlarms()){
                try{alarms.setExact(AlarmManager.RTC,next,pi);return;}
                catch(SecurityException ignored){}
            }
            alarms.set(AlarmManager.RTC,next,pi);
        }catch(JSONException | java.text.ParseException ignored){alarms.cancel(pi);}
    }
    static void refreshTimers(Context c){update(c,4);}
    static void update(Context c,int k){
        AppWidgetManager m=AppWidgetManager.getInstance(c);
        for(int id:m.getAppWidgetIds(new ComponentName(c,TYPES[k]))){
            try{new WidgetCard(c,m,k,id).show();}
            catch(Exception e){android.util.Log.e("PlanFlowWidget","Cannot render "+id,e);}
        }
    }
    private int kind(){return Arrays.asList(TYPES).indexOf(getClass());}
    @Override public void onUpdate(Context c,AppWidgetManager m,int[] ids){update(c,kind());scheduleChange(c);}
    @Override public void onAppWidgetOptionsChanged(Context c,AppWidgetManager m,int id,Bundle options){update(c,kind());}
    @Override public void onDeleted(Context c,int[] ids){
        SharedPreferences p=prefs(c);
        SharedPreferences.Editor edit=p.edit();
        for(int id:ids){
            edit.remove("page:"+id);
            for(String key:p.getAll().keySet())if(key.startsWith("config:"+id+":"))edit.remove(key);
        }
        edit.apply();
        scheduleChange(c);
    }

    static JSONObject today(JSONObject data){
        JSONArray days=data.optJSONArray("calendar");
        String date=local("yyyy-MM-dd");
        if(days!=null)for(int i=0;i<days.length();i++){
            JSONObject d=days.optJSONObject(i);
            if(d!=null && date.equals(d.optString("date")))return d;
        }
        return null;
    }

    static void project(JSONObject habit,JSONArray ops,String day)throws JSONException{
        JSONArray records=habit.getJSONArray("records");
        for(int i=0;i<ops.length();i++){
            JSONObject op=ops.getJSONObject(i);
            if(!day.equals(op.optString("date")) || !habit.getString("id").equals(op.optString("habit")))continue;
            habit.put("pending",true);
            if(op.has("cancel")){
                for(int n=records.length()-1;n>=0;n--)
                    if(records.getString(n).equals(op.getString("cancel")))records.remove(n);
            }else if(habit.optBoolean("multiple") || records.length()==0)records.put(op.getString("id"));
        }
    }

    private static synchronized void stamp(Context c,Intent i)throws JSONException{
        SharedPreferences p=prefs(c);
        String owner=p.getString("owner","");
        if(owner.isEmpty() || !p.getString("token","").equals(i.getStringExtra("token")))return;
        JSONObject d=today(new JSONObject(p.getString("data","{}")));
        if(d==null || !d.getString("date").equals(i.getStringExtra("date")))return;
        String key="queue:"+owner;
        JSONArray queue=new JSONArray(p.getString(key,"[]"));
        JSONArray habits=d.getJSONArray("habits");
        for(int n=0;n<habits.length();n++){
            JSONObject h=habits.getJSONObject(n);
            if(!h.getString("id").equals(i.getStringExtra("habit")))continue;
            boolean multi=h.getBoolean("multiple");
            if(multi!=i.getBooleanExtra("multiple",false))return;
            project(h,queue,d.getString("date"));
            String last=h.getJSONArray("records").optString(0,"");
            if(!multi && !last.equals(i.getStringExtra("expected")))return;
            JSONObject op=new JSONObject();
            op.put("id",UUID.randomUUID().toString()).put("habit",h.getString("id"))
              .put("date",d.getString("date")).put("multiple",multi)
              .put("offset",TimeZone.getDefault().getOffset(System.currentTimeMillis())/60000);
            SimpleDateFormat utc=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'",Locale.US);
            utc.setTimeZone(TimeZone.getTimeZone("UTC"));
            op.put("checkedAt",utc.format(new Date()));
            if(!multi && !last.isEmpty())op.put("cancel",last);
            queue.put(op);
            if(!p.edit().putString(key,queue.toString()).commit())throw new JSONException("write failed");
            return;
        }
    }

    @Override public void onReceive(Context c,Intent i){
        if("planflow.change".equals(i.getAction()) && i.getLongExtra("boundary",0)>System.currentTimeMillis()){
            update(c,0);scheduleChange(c);return;
        }
        if("planflow.change".equals(i.getAction()) || Intent.ACTION_DATE_CHANGED.equals(i.getAction())
                || Intent.ACTION_BOOT_COMPLETED.equals(i.getAction()) || Intent.ACTION_TIME_CHANGED.equals(i.getAction())
                || Intent.ACTION_TIMEZONE_CHANGED.equals(i.getAction())){
            refresh(c);return;
        }
        if("planflow.page".equals(i.getAction())){
            int id=i.getIntExtra("widget",-1);
            prefs(c).edit().putInt("page:"+id,i.getIntExtra("page",0)).apply();
            update(c,kind());return;
        }
        if("planflow.stamp".equals(i.getAction())){
            try{stamp(c,i);}catch(JSONException e){android.util.Log.e("PlanFlowWidget","Cannot save stamp",e);}
            update(c,3);return;
        }
        super.onReceive(c,i);
    }
}
