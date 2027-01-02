package com.wensyui.planflow;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.os.*;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.*;
import java.text.*;
import java.util.*;

@CapacitorPlugin(name="PlanAlarms")
public class PlanAlarms extends Plugin {
    static final String ACTION="com.wensyui.planflow.REMINDER";
    static final String TAG="plan-reminder";
    static final int FLAGS=PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT;
    static SharedPreferences prefs(Context c){return c.getSharedPreferences(TAG,0);}
    static void log(Context c,String msg){
        SharedPreferences p=prefs(c);
        String line=new SimpleDateFormat("MM-dd HH:mm:ss",Locale.US).format(new Date())+" "+msg;
        String history=line+"\n"+p.getString("log","");
        p.edit().putString("log",history.substring(0,Math.min(900,history.length()))).apply();
    }
    static PendingIntent alarm(Context c,int code){
        return PendingIntent.getBroadcast(c,code,new Intent(c,Receiver.class).setAction(ACTION).addFlags(Intent.FLAG_RECEIVER_FOREGROUND).putExtra("code",code),FLAGS);
    }
    static boolean exact(AlarmManager m){return Build.VERSION.SDK_INT<31||m.canScheduleExactAlarms();}
    private static final int JOB=52010;
    static void backup(Context c,long next,int running){
        try{
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);
            int target=running==JOB?JOB+1:JOB;
            for(int id=JOB;id<=JOB+1;id++){
                if(id==running)continue;
                JobInfo old=scheduler.getPendingJob(id);
                if(old==null)continue;
                if(next>0 && old.getExtras().getLong("at")==next && running==0)return;
                scheduler.cancel(id);
            }
            if(next==0)return;
            long delay=Math.max(0,next-System.currentTimeMillis());
            PersistableBundle data=new PersistableBundle();
            data.putLong("at",next);
            JobInfo job=new JobInfo.Builder(target,new ComponentName(c,Recovery.class))
                .setMinimumLatency(delay+30000).setOverrideDeadline(delay+90000)
                .setExtras(data).setPersisted(true).build();
            if(scheduler.schedule(job)!=JobScheduler.RESULT_SUCCESS)log(c,"系统拒绝备用任务");
        }catch(RuntimeException e){log(c,"备用任务失败 "+e.getClass().getSimpleName());}
    }
    public static class Recovery extends JobService {
        @Override public boolean onStartJob(JobParameters params){
            new Thread(()->{
                boolean retry=false;
                try{process(this,null,null,"备用任务",params.getJobId());}
                catch(Exception e){retry=true;log(this,"备用任务执行失败 "+e.getClass().getSimpleName());}
                finally{jobFinished(params,retry);}
            }).start();
            return true;
        }
        @Override public boolean onStopJob(JobParameters params){return true;}
    }
    // Keep imminent starts independent of earlier broadcasts.
    static final int START_BASE=100, START_LIMIT=12;
    static int armStarts(Context c,SortedSet<Long> starts){
        SharedPreferences p=prefs(c);
        AlarmManager m=c.getSystemService(AlarmManager.class);
        int armed=0;
        for(long at:starts){
            if(armed==START_LIMIT)break;
            try{schedule(c,m,at,START_BASE+armed);armed++;}
            catch(RuntimeException e){log(c,"开工闹钟注册失败 "+e.getClass().getSimpleName());break;}
        }
        for(int i=armed;i<p.getInt("armed",0);i++)m.cancel(alarm(c,START_BASE+i));
        long first=starts.isEmpty()?0:starts.first();
        if(first!=p.getLong("nextStart",0)||armed!=p.getInt("armed",0)){
            String time=first==0?"无":new SimpleDateFormat("MM-dd HH:mm",Locale.US).format(new Date(first));
            log(c,"开工闹钟 "+armed+" 个 · 下次 "+time);
        }
        p.edit().putInt("armed",armed).putInt("starts",starts.size()).putLong("nextStart",first).apply();
        return armed;
    }
    static void arm(Context c,long next,boolean alreadyArmed){
        AlarmManager m=c.getSystemService(AlarmManager.class);
        if(next==0){m.cancel(alarm(c,0));m.cancel(alarm(c,1));return;}
        // Keep an inexact recovery alarm if precise access is revoked while asleep.
        m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next+900000,alarm(c,1));
        if(alreadyArmed)m.cancel(alarm(c,0));
        else schedule(c,m,next,0);
    }
    static void schedule(Context c,AlarmManager m,long next,int code){
        if(exact(m)){
            try {m.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm(c,code));return;}
            catch(SecurityException e){log(c,"精确闹钟权限已变化");}
        }
        m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm(c,code));
    }
    static PendingIntent open(Context c,int id,String nonce,String action){
        Intent i=new Intent(c,MainActivity.class).setAction(ACTION)
            .setData(android.net.Uri.parse("planflow-notice://open/"+nonce+"/"+action))
            .putExtra("id",id).putExtra("nonce",nonce).putExtra("button",action);
        return PendingIntent.getActivity(c,id,i,FLAGS);
    }
    static void show(Context c,JSONObject row)throws Exception{
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        String channel="plan-"+row.getString("kind");
        String label=row.getString("label");
        int id=row.getInt("id");
        if(Build.VERSION.SDK_INT>=26){
            nm.createNotificationChannel(new NotificationChannel(channel,label,NotificationManager.IMPORTANCE_HIGH));
            if(nm.getNotificationChannel(channel).getImportance()==0){log(c,label+" 渠道已关闭");return;}
        }
        if(!NotificationManagerCompat.from(c).areNotificationsEnabled()){log(c,"通知权限已关闭");return;}
        String nonce=UUID.randomUUID().toString();
        row.put("nonce",nonce);
        String body=row.getString("body");
        NotificationCompat.Builder b=new NotificationCompat.Builder(c,channel)
            .setSmallIcon(R.drawable.ic_stat_planflow).setContentTitle(row.getString("title"))
            .setContentText(body).setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH).setAutoCancel(true)
            .setVisibility(row.optBoolean("private")?NotificationCompat.VISIBILITY_SECRET:NotificationCompat.VISIBILITY_PRIVATE)
            .setContentIntent(open(c,id,nonce,"tap"));
        if(id>1){
            String button=row.optString("button","tap");
            b.addAction(0,button.equals("check")?"立即打卡":button.equals("focus")?"开始专注":row.getString("view"),open(c,id,nonce,button));
            b.addAction(0,row.getInt("later")+" 分钟后提醒",open(c,id,nonce,"later"));
        }
        nm.notify(TAG,id,b.build());
        log(c,label+" 已提交系统");
    }
    static void process(Context c,JSONArray incoming,String token)throws Exception{
        process(c,incoming,token,incoming!=null?"应用更新排程":"稍后提醒",0);
    }
    static synchronized void process(Context c,JSONArray incoming,String token,String source,int running)throws Exception{
        if(running!=0)log(c,"备用任务触发");
        SharedPreferences p=prefs(c);
        long previous=p.getLong("next",0);
        JSONObject old=new JSONObject(p.getString("rows","{}"));
        JSONObject rows=new JSONObject();
        NotificationManager nm=c.getSystemService(NotificationManager.class);
        boolean switched=incoming!=null&&!token.equals(p.getString("owner",""));
        if(incoming!=null)for(int i=0;i<incoming.length();i++){
            JSONObject r=incoming.getJSONObject(i);
            rows.put(r.getString("id"),r);
        }
        for(Iterator<String> it=old.keys();it.hasNext();){
            String key=it.next();
            if(key.equals("1")){nm.cancel(TAG,1);continue;} // Retire legacy probe on upgrade.
            JSONObject prev=old.getJSONObject(key),r=rows.optJSONObject(key);
            if(!switched&&(incoming==null||r!=null&&r.getString("signature").equals(prev.getString("signature")))){
                if(r==null)rows.put(key,prev);
                else for(String field:new String[]{"sent","nonce","snooze"})if(prev.has(field))r.put(field,prev.get(field));
            }else {
                nm.cancel(TAG,Integer.parseInt(key));
                if(!switched&&r!=null&&prev.optBoolean("sent"))r.put("sent",true);
            }
        }
        SimpleDateFormat fmt=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm",Locale.US);
        long now=System.currentTimeMillis(),next=Long.MAX_VALUE;
        String today=fmt.format(new Date(now)).substring(0,10);
        int count=0;
        SortedSet<Long> starts=new TreeSet<>();
        for(Iterator<String> it=rows.keys();it.hasNext();){
            String k=it.next();
            JSONObject r=rows.getJSONObject(k);
            if(r.getString("wall").substring(0,10).compareTo(today)<0){
                nm.cancel(TAG,Integer.parseInt(k));it.remove();continue;
            }
            if(r.optBoolean("sent"))continue;
            long at=r.has("snooze")?r.getLong("snooze"):fmt.parse(r.getString("wall")).getTime();
            if(at>now){
                if("slot-start".equals(r.optString("kind")))starts.add(at);
                next=Math.min(next,at);count++;continue;
            }
            r.put("sent",true);
            // A new slot may cross its minute boundary while the snapshot is being built.
            boolean justStarted="slot-start".equals(r.optString("kind"))&&now-at<30000;
            boolean newCloudAlarm="跨设备更新".equals(source)&&now-at<15*60000L;
            if((incoming==null||old.has(k)||justStarted||newCloudAlarm)&&now-at<3600000){
                log(c,source+" · 原定 "+fmt.format(new Date(at)).substring(11)+" · 延迟 "+((now-at)/1000)+" 秒");
                try{show(c,r);}catch(Exception e){log(c,"通知提交失败 "+e.getClass().getSimpleName());}
            }
        }
        if(next==Long.MAX_VALUE)next=0;
        SharedPreferences.Editor edit=p.edit().putString("rows",rows.toString()).putLong("next",next).putInt("count",count);
        if(incoming!=null)edit.putString("owner",token);
        if(!edit.commit())throw new Exception("storage");
        backup(c,next,running);
        int armed=armStarts(c,starts);
        arm(c,next,armed>0&&starts.first()==next);
        if(next!=0&&next!=previous)log(c,"注册"+(exact(c.getSystemService(AlarmManager.class))?"精确":"普通")+"闹钟 "+fmt.format(new Date(next)).substring(5).replace('T',' '));
    }
    public static class Receiver extends BroadcastReceiver {
        @Override public void onReceive(Context context,Intent i){
            PendingResult pending=goAsync();
            new Thread(()->{
                try{
                    int code=i.getIntExtra("code",0);
                    String source=ACTION.equals(i.getAction())?(code>=START_BASE?"开工闹钟":code==0?"系统闹钟":"延后闹钟"):"恢复排程 "+i.getAction();
                    log(context,source+"触发");
                    process(context,null,null,source,0);
                }
                catch(Exception e){log(context,"恢复失败 "+e.getClass().getSimpleName());}
                finally{pending.finish();}
            }).start();
        }
    }
    @Override public void load(){handleOnNewIntent(getActivity().getIntent());}
    @Override protected void handleOnNewIntent(Intent intent){
        if(intent==null||!ACTION.equals(intent.getAction()))return;
        getActivity().setIntent(new Intent(getActivity(),MainActivity.class));
        int id=intent.getIntExtra("id",0);
        String action=intent.getStringExtra("button");
        Context c=getContext();
        synchronized(PlanAlarms.class){
            try{
                SharedPreferences p=prefs(c);
                JSONObject rows=new JSONObject(p.getString("rows","{}"));
                JSONObject r=rows.optJSONObject(String.valueOf(id));
                if(r==null||!r.has("nonce")||!r.getString("nonce").equals(intent.getStringExtra("nonce")))return;
                c.getSystemService(NotificationManager.class).cancel(TAG,id);
                r.remove("nonce");
                if("later".equals(action)){
                    long at=System.currentTimeMillis()+r.getInt("later")*60000L;
                    String date=new SimpleDateFormat("yyyy-MM-dd",Locale.US).format(new Date(at));
                    if(r.getString("wall").startsWith(date))r.put("sent",false).put("snooze",at);
                    else action="expired";
                }
                p.edit().putString("rows",rows.toString()).apply();
                if("later".equals(action))process(c,null,null);
                JSObject event=new JSObject();
                event.put("id",id);event.put("action",action);event.put("token",p.getString("owner",""));
                event.put("signature",r.optString("signature"));
                notifyListeners("reminder",event,true);
            }catch(Exception e){log(c,"打开提醒失败");}
        }
    }
    @PluginMethod public void sync(PluginCall call){
        try{
            synchronized(PlanAlarms.class){
                String token=call.getString("token","");
                if(ReminderPull.local(getContext(),token,call.getString("user",""),call.getInt("version",0),
                    call.getBoolean("safe",false),call.getString("options","{}")))
                    process(getContext(),call.getArray("rows"),token);
            }
            diagnose(call);
        }
        catch(Exception e){call.reject("schedule",e);}
    }
    @PluginMethod public void pauseRemote(PluginCall call){
        synchronized(PlanAlarms.class){
            SharedPreferences state=ReminderPull.state(getContext());
            if(call.getString("token","").equals(state.getString("binding",null)))
                state.edit().putBoolean("safe",false).putLong("epoch",state.getLong("epoch",0)+1).apply();
        }
        call.resolve();
    }
    @PluginMethod public void remote(PluginCall call){
        Context c=getContext();
        String action=call.getString("action","");
        String binding=call.getString("token","");
        if(binding.isEmpty()||!binding.equals(prefs(c).getString("owner",""))){call.reject("binding");return;}
        if("off".equals(action)){
            synchronized(PlanAlarms.class){ReminderPull.clear(c);}
            diagnose(call);return;
        }
        new Thread(()->{
            try{
                if("enable".equals(action))ReminderPull.enroll(c,call.getString("access",""),call.getString("user",""),binding,call.getBoolean("widgets",false));
                ReminderPull.pull(c);
                diagnose(call);
            }catch(Exception e){call.reject("unavailable");}
        }).start();
    }
    @PluginMethod public void settings(PluginCall call){
        try{
            Intent i=new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                android.net.Uri.parse("package:"+getContext().getPackageName()));
            getActivity().startActivity(i);
            call.resolve();
        }catch(Exception e){call.reject("settings",e);}
    }
    @PluginMethod public void diagnose(PluginCall call){
        Context c=getContext();
        SharedPreferences p=prefs(c);
        JSObject result=new JSObject();
        SharedPreferences cloud=ReminderPull.state(c);
        result.put("remote",cloud.contains("sealed"));
        result.put("widgets",cloud.getBoolean("widgets",false));
        result.put("remoteVersion",cloud.getLong("version",0));
        result.put("updated",cloud.getLong("updated",0));
        result.put("scheduled",c.getSystemService(JobScheduler.class).getPendingJob(ReminderPull.JOB)!=null);
        result.put("remoteStatus",cloud.getString("status",""));
        result.put("last",cloud.getLong("last",0));
        result.put("expires",cloud.getLong("expires",0));
        result.put("starts",p.getInt("starts",0));
        result.put("armed",p.getInt("armed",0));
        result.put("nextStart",p.getLong("nextStart",0));
        result.put("count",p.getInt("count",0));result.put("next",p.getLong("next",0));result.put("log",p.getString("log",""));
        result.put("exact",exact(c.getSystemService(AlarmManager.class)));
        result.put("battery",c.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(c.getPackageName()));
        result.put("restricted",Build.VERSION.SDK_INT>=28&&c.getSystemService(ActivityManager.class).isBackgroundRestricted());
        JobScheduler scheduler=c.getSystemService(JobScheduler.class);
        result.put("backup",scheduler.getPendingJob(JOB)!=null||scheduler.getPendingJob(JOB+1)!=null);
        String blocked="";
        if(Build.VERSION.SDK_INT>=26)for(NotificationChannel ch:c.getSystemService(NotificationManager.class).getNotificationChannels())
            if(ch.getId().startsWith("plan-")&&ch.getImportance()==0)blocked+=ch.getName()+" ";
        result.put("blocked",blocked);
        call.resolve(result);
    }
}
